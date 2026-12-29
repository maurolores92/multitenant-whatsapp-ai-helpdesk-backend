import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AgentArea, CollectionCompany, Prisma } from '@prisma/client';
import { isAxiosError } from 'axios';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { readErpConnection } from '../erp-sync/erp-connection.config';
import { ErpAccountStatementsClient } from '../erp-sync/services/erp-account-statements.client';
import { MappedAccount, mapErpStatement } from './account-statement.mapper';

/** Empresas de Tango que se sincronizan, en este orden. */
export const COLLECTION_COMPANIES: CollectionCompany[] = [
  CollectionCompany.HC,
  CollectionCompany.BK,
];

export interface CompanySyncResult {
  company: CollectionCompany;
  ok: boolean;
  accounts: number;
  error?: string;
}

/** Mensaje entendible de una falla del ERP, sin URL ni clave. */
export const describeStatementsError = (error: unknown): string => {
  if (isAxiosError(error)) {
    const status = error.response?.status;
    const message = (error.response?.data as { message?: unknown } | undefined)
      ?.message;
    if (status === 401 || status === 403) {
      return 'El ERP rechazó la clave de sincronización (revisar ERP_SYNC_API_KEY y WHATSAPP_AI_SYNC_KEY).';
    }
    if (status === 404) {
      return 'El ERP todavía no tiene publicados los estados de cuenta (falta actualizar el ERP).';
    }
    if (typeof message === 'string' && message) return message;
    if (!status) return 'No se pudo conectar con el ERP.';
    return `El ERP respondió con error ${status}.`;
  }
  return error instanceof Error ? error.message : String(error);
};

const toInvoiceData = (
  accountId: string,
  invoice: MappedAccount['invoices'][number],
): Prisma.CollectionInvoiceCreateManyInput => ({
  accountId,
  voucherType: invoice.voucherType,
  voucherNumber: invoice.voucherNumber,
  issuedAt: invoice.issuedAt,
  dueAt: invoice.dueAt,
  amount: invoice.amount,
  paidAmount: invoice.paidAmount,
  pendingAmount: invoice.pendingAmount,
  status: invoice.status,
  items: invoice.items as unknown as Prisma.InputJsonValue,
});

/**
 * Sincronización de estados de cuenta (módulo Cobranzas): copia diaria, de solo lectura, de los clientes
 * con deuda de HC y de BK. Cada empresa se sincroniza por separado: si una falla, conserva lo anterior.
 */
@Injectable()
export class CollectionsSyncService {
  private readonly logger = new Logger(CollectionsSyncService.name);
  private readonly runningTenants = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly statementsClient: ErpAccountStatementsClient,
  ) {}

  isRunning(tenantId: string): boolean {
    return this.runningTenants.has(tenantId);
  }

  /** Corrida diaria (00:30, hora argentina) para las empresas que tienen el módulo Cobranzas. */
  @Cron('30 0 * * *', {
    name: 'collections-account-statements',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  async runDailySync(): Promise<void> {
    if (readErpConnection().missing.length > 0) return;

    const lines = await this.prisma.whatsAppAgent.findMany({
      where: { area: AgentArea.COLLECTIONS, isActive: true },
      select: { tenantId: true },
      distinct: ['tenantId'],
    });
    for (const { tenantId } of lines) {
      if (this.isRunning(tenantId)) continue;
      await this.syncTenant(tenantId).catch((error: unknown) =>
        this.logger.error(
          `[Cobranzas] Falló la sincronización diaria de ${tenantId}: ${describeStatementsError(error)}`,
        ),
      );
    }
  }

  /** Sincroniza HC y BK de una empresa. Rechaza si ya hay una sincronización en curso. */
  async syncTenant(
    tenantId: string,
    actorUserId?: string,
  ): Promise<CompanySyncResult[]> {
    if (this.runningTenants.has(tenantId)) {
      throw new ConflictException(
        'Ya hay una sincronización de estados de cuenta en curso.',
      );
    }
    this.runningTenants.add(tenantId);
    try {
      const results: CompanySyncResult[] = [];
      for (const company of COLLECTION_COMPANIES) {
        results.push(await this.syncCompany(tenantId, company));
      }

      await this.auditService.log({
        tenantId,
        ...(actorUserId ? { userId: actorUserId } : {}),
        action: 'COLLECTIONS_ACCOUNT_STATEMENTS_SYNCED',
        entity: 'CollectionAccount',
        payload: { results, manual: Boolean(actorUserId) },
      });
      return results;
    } finally {
      this.runningTenants.delete(tenantId);
    }
  }

  private async syncCompany(
    tenantId: string,
    company: CollectionCompany,
  ): Promise<CompanySyncResult> {
    const startedAt = new Date();
    const stateKey = { tenantId_company: { tenantId, company } };
    await this.prisma.collectionSyncState.upsert({
      where: stateKey,
      create: { tenantId, company, lastAttemptAt: startedAt },
      update: { lastAttemptAt: startedAt },
    });

    try {
      const rows = await this.statementsClient.fetchAll(company);
      const accounts = new Map<string, MappedAccount>();
      for (const row of rows) {
        const account = mapErpStatement(row);
        if (account) accounts.set(account.clientCode, account);
      }

      for (const account of accounts.values()) {
        await this.saveAccount(tenantId, company, account, startedAt);
      }
      // Quien ya no debe sale del listado (sus comprobantes se borran en cascada)
      await this.prisma.collectionAccount.deleteMany({
        where: {
          tenantId,
          company,
          clientCode: { notIn: [...accounts.keys()] },
        },
      });

      await this.prisma.collectionSyncState.update({
        where: stateKey,
        data: {
          lastSuccessAt: new Date(),
          lastError: null,
          accountsCount: accounts.size,
        },
      });
      this.logger.log(
        `[Cobranzas] ${company}: ${accounts.size} clientes con deuda sincronizados (tenant ${tenantId})`,
      );
      return { company, ok: true, accounts: accounts.size };
    } catch (error: unknown) {
      const message = describeStatementsError(error);
      await this.prisma.collectionSyncState.update({
        where: stateKey,
        data: { lastError: message },
      });
      this.logger.warn(
        `[Cobranzas] ${company}: no se sincronizó (se conservan los datos anteriores): ${message}`,
      );
      return { company, ok: false, accounts: 0, error: message };
    }
  }

  /** Reemplaza el estado de cuenta de un cliente (datos y comprobantes) en una sola transacción. */
  private async saveAccount(
    tenantId: string,
    company: CollectionCompany,
    account: MappedAccount,
    syncedAt: Date,
  ): Promise<void> {
    const data = {
      businessName: account.businessName,
      tradeName: account.tradeName,
      cuit: account.cuit,
      phone: account.phone,
      email: account.email,
      balance: account.balance,
      pendingTotal: account.pendingTotal,
      oldestDueAt: account.oldestDueAt,
      syncedAt,
    };
    await this.prisma.$transaction(async (tx) => {
      const saved = await tx.collectionAccount.upsert({
        where: {
          tenantId_company_clientCode: {
            tenantId,
            company,
            clientCode: account.clientCode,
          },
        },
        create: { tenantId, company, clientCode: account.clientCode, ...data },
        update: data,
        select: { id: true },
      });
      await tx.collectionInvoice.deleteMany({ where: { accountId: saved.id } });
      if (account.invoices.length > 0) {
        await tx.collectionInvoice.createMany({
          data: account.invoices.map((invoice) =>
            toInvoiceData(saved.id, invoice),
          ),
        });
      }
    });
  }
}
