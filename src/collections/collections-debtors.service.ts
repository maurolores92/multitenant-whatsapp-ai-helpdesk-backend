import { Injectable, NotFoundException } from '@nestjs/common';
import { CollectionCompany, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AccountForListing,
  DebtorRow,
  StatementItem,
  buildDebtorRows,
  daysOverdue,
  toAmount,
} from './account-statement.mapper';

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

export interface DebtorInvoiceDetail {
  voucherType: string;
  voucherNumber: string;
  issuedAt: string | null;
  dueAt: string | null;
  amount: number;
  paidAmount: number;
  pendingAmount: number;
  status: string;
  items: StatementItem[];
}

export interface DebtorCompanyDetail {
  company: CollectionCompany;
  businessName: string;
  tradeName: string | null;
  phone: string | null;
  email: string | null;
  balance: number;
  pendingTotal: number;
  daysOverdue: number;
  syncedAt: string;
  invoices: DebtorInvoiceDetail[];
}

export interface CollectionDebtorDetail {
  clientCode: string;
  businessName: string;
  cuit: string | null;
  totalBalance: number;
  companies: DebtorCompanyDetail[];
}

const iso = (date: Date | null): string | null => date?.toISOString() ?? null;
const amount = (value: Prisma.Decimal | number): number =>
  toAmount(Number(value));

const asItems = (value: Prisma.JsonValue): StatementItem[] =>
  Array.isArray(value) ? (value as unknown as StatementItem[]) : [];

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
          _count: { select: { invoices: true } },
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
    const accounts = await this.prisma.collectionAccount.findMany({
      where: { tenantId, clientCode: clientCode.trim() },
      orderBy: { company: 'asc' },
      include: {
        invoices: { orderBy: [{ dueAt: 'asc' }, { issuedAt: 'asc' }] },
      },
    });
    if (accounts.length === 0) {
      throw new NotFoundException('El cliente no tiene deuda registrada');
    }

    const companies: DebtorCompanyDetail[] = accounts.map((account) => ({
      company: account.company,
      businessName: account.businessName,
      tradeName: account.tradeName,
      phone: account.phone,
      email: account.email,
      balance: amount(account.balance),
      pendingTotal: amount(account.pendingTotal),
      daysOverdue: daysOverdue(account.oldestDueAt, now),
      syncedAt: account.syncedAt.toISOString(),
      invoices: account.invoices.map((invoice) => ({
        voucherType: invoice.voucherType,
        voucherNumber: invoice.voucherNumber,
        issuedAt: iso(invoice.issuedAt),
        dueAt: iso(invoice.dueAt),
        amount: amount(invoice.amount),
        paidAmount: amount(invoice.paidAmount),
        pendingAmount: amount(invoice.pendingAmount),
        status: invoice.status,
        items: asItems(invoice.items),
      })),
    }));
    const main =
      accounts.find((account) => account.company === CollectionCompany.HC) ??
      accounts[0];

    return {
      clientCode: main.clientCode,
      businessName: main.businessName,
      cuit: main.cuit,
      totalBalance: toAmount(
        companies.reduce((sum, company) => sum + company.balance, 0),
      ),
      companies,
    };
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
