import { CollectionCompany, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import {
  StatementItem,
  daysOverdue,
  toAmount,
} from './account-statement.mapper';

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
  address: string | null;
  balance: number;
  pendingTotal: number;
  daysOverdue: number;
  syncedAt: string;
  invoices: DebtorInvoiceDetail[];
}

/** Estado de cuenta de un cliente: su deuda en HC y BK, con facturas pendientes e ítems. */
export interface CollectionDebtorDetail {
  clientCode: string;
  businessName: string;
  cuit: string | null;
  /** Domicilio fiscal (el de HC o, si no tiene, el de BK) */
  address: string | null;
  totalBalance: number;
  companies: DebtorCompanyDetail[];
}

const iso = (date: Date | null): string | null => date?.toISOString() ?? null;
const amount = (value: Prisma.Decimal | number): number =>
  toAmount(Number(value));
const asItems = (value: Prisma.JsonValue): StatementItem[] =>
  Array.isArray(value) ? (value as unknown as StatementItem[]) : [];

/** Código de cliente como se guarda al sincronizar (sin espacios). */
export const normalizeClientCode = (code: string): string =>
  code.replace(/\s+/g, '');

/**
 * Estado de cuenta sincronizado de un cliente de la empresa (null si no tiene deuda registrada).
 * Lo usan el listado de Cobranzas, la IA por WhatsApp y el simulador, para que vean lo mismo.
 */
export const loadCollectionStatement = async (
  prisma: PrismaService,
  tenantId: string,
  clientCode: string,
  now = new Date(),
): Promise<CollectionDebtorDetail | null> => {
  const code = normalizeClientCode(clientCode);
  if (!code) return null;

  const accounts = await prisma.collectionAccount.findMany({
    where: { tenantId, clientCode: code },
    orderBy: { company: 'asc' },
    include: {
      invoices: { orderBy: [{ dueAt: 'asc' }, { issuedAt: 'asc' }] },
    },
  });
  if (accounts.length === 0) return null;

  const companies: DebtorCompanyDetail[] = accounts.map((account) => ({
    company: account.company,
    businessName: account.businessName,
    tradeName: account.tradeName,
    phone: account.phone,
    email: account.email,
    address: account.address,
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
    address:
      main.address ??
      accounts.find((account) => account.address)?.address ??
      null,
    totalBalance: toAmount(
      companies.reduce((sum, company) => sum + company.balance, 0),
    ),
    companies,
  };
};

export interface DebtorOption {
  clientCode: string;
  businessName: string;
}

/** Clientes con deuda que coinciden con la búsqueda (para elegir a quién simular). */
export const searchCollectionDebtors = async (
  prisma: PrismaService,
  tenantId: string,
  search: string,
  limit = 20,
): Promise<DebtorOption[]> => {
  const term = search.trim();
  const rows = await prisma.collectionAccount.findMany({
    where: {
      tenantId,
      ...(term
        ? {
            OR: [
              { businessName: { contains: term, mode: 'insensitive' } },
              { clientCode: { contains: normalizeClientCode(term) } },
              { cuit: { contains: term } },
            ],
          }
        : {}),
    },
    distinct: ['clientCode'],
    orderBy: { balance: 'desc' },
    take: limit,
    select: { clientCode: true, businessName: true },
  });
  return rows;
};
