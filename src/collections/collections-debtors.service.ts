import { Injectable, NotFoundException } from '@nestjs/common';
import { CollectionCompany, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AccountForListing,
  DebtorRow,
  buildDebtorRows,
  toAmount,
} from './account-statement.mapper';
import {
  CollectionDebtorDetail,
  loadCollectionStatement,
} from './collection-statement.loader';

export type { CollectionDebtorDetail } from './collection-statement.loader';

/** Estado de la última sincronización de una empresa (HC o BK). */
export interface CompanySyncStatus {
  company: CollectionCompany;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  accountsCount: number;
}

export interface CollectionDebtorsList {
  items: DebtorRow[];
  total: number;
  totals: { hc: number; bk: number; total: number };
  /** Última sincronización correcta de cada empresa (null: todavía no se sincronizó) */
  syncedAt: { hc: string | null; bk: string | null };
}

const iso = (date: Date | null): string | null => date?.toISOString() ?? null;
const amount = (value: Prisma.Decimal | number): number =>
  toAmount(Number(value));

/** Clientes con deuda del módulo Cobranzas, armados con la copia sincronizada de HC y BK. */
@Injectable()
export class CollectionsDebtorsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    tenantId: string,
    now = new Date(),
  ): Promise<CollectionDebtorsList> {
    const [accounts, states] = await Promise.all([
      this.prisma.collectionAccount.findMany({
        where: { tenantId },
        select: {
          company: true,
          clientCode: true,
          businessName: true,
          cuit: true,
          balance: true,
          oldestDueAt: true,
          // Solo las que adeuda: los saldos a favor no son facturas pendientes
          _count: {
            select: { invoices: { where: { pendingAmount: { gt: 0 } } } },
          },
        },
      }),
      this.prisma.collectionSyncState.findMany({ where: { tenantId } }),
    ]);

    const listing: AccountForListing[] = accounts.map((account) => ({
      company: account.company,
      clientCode: account.clientCode,
      businessName: account.businessName,
      cuit: account.cuit,
      balance: amount(account.balance),
      oldestDueAt: account.oldestDueAt,
      invoicesCount: account._count.invoices,
    }));
    const items = buildDebtorRows(listing, now);

    const sumOf = (company: CollectionCompany) =>
      toAmount(
        listing
          .filter((account) => account.company === company)
          .reduce((sum, account) => sum + account.balance, 0),
      );
    const hc = sumOf(CollectionCompany.HC);
    const bk = sumOf(CollectionCompany.BK);
    const successOf = (company: CollectionCompany) =>
      iso(
        states.find((state) => state.company === company)?.lastSuccessAt ??
          null,
      );

    return {
      items,
      total: items.length,
      totals: { hc, bk, total: toAmount(hc + bk) },
      syncedAt: {
        hc: successOf(CollectionCompany.HC),
        bk: successOf(CollectionCompany.BK),
      },
    };
  }

  /** Estado de cuenta de un cliente: facturas pendientes con sus ítems, por empresa. */
  async detail(
    tenantId: string,
    clientCode: string,
    now = new Date(),
  ): Promise<CollectionDebtorDetail> {
    const detail = await loadCollectionStatement(
      this.prisma,
      tenantId,
      clientCode,
      now,
    );
    if (!detail) {
      throw new NotFoundException('El cliente no tiene deuda registrada');
    }
    return detail;
  }

  /** Estado de la sincronización de HC y BK (siempre las dos, aunque nunca se hayan sincronizado). */
  async syncStatus(tenantId: string): Promise<CompanySyncStatus[]> {
    const states = await this.prisma.collectionSyncState.findMany({
      where: { tenantId },
    });
    return [CollectionCompany.HC, CollectionCompany.BK].map((company) => {
      const state = states.find((candidate) => candidate.company === company);
      return {
        company,
        lastAttemptAt: iso(state?.lastAttemptAt ?? null),
        lastSuccessAt: iso(state?.lastSuccessAt ?? null),
        lastError: state?.lastError ?? null,
        accountsCount: state?.accountsCount ?? 0,
      };
    });
  }
}
