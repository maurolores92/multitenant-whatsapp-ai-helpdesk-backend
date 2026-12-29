import type {
  ErpStatementClient,
  ErpStatementInvoice,
} from '../erp-sync/services/erp-account-statements.client';

export type CollectionCompanyCode = 'HC' | 'BK';

export interface StatementItem {
  code: string;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPercent: number;
  netAmount: number;
}

export interface MappedInvoice {
  voucherType: string;
  voucherNumber: string;
  issuedAt: Date | null;
  dueAt: Date | null;
  amount: number;
  paidAmount: number;
  /** Lo que aporta al saldo: positivo es deuda y negativo, saldo a favor del cliente */
  pendingAmount: number;
  status: string;
  items: StatementItem[];
}

export interface MappedAccount {
  clientCode: string;
  businessName: string;
  tradeName: string | null;
  cuit: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  balance: number;
  pendingTotal: number;
  oldestDueAt: Date | null;
  invoices: MappedInvoice[];
}

const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const optionalText = (value: unknown): string | null => text(value) || null;

/** Importe con dos decimales; lo que no es número cuenta como 0. */
export const toAmount = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
};

const toDate = (value: unknown): Date | null => {
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const mapInvoice = (invoice: ErpStatementInvoice): MappedInvoice => ({
  voucherType: text(invoice.tipoComprobante).toUpperCase(),
  voucherNumber: text(invoice.numeroComprobante),
  issuedAt: toDate(invoice.fechaEmision),
  dueAt: toDate(invoice.fechaVencimiento),
  amount: toAmount(invoice.importeTotal),
  paidAmount: toAmount(invoice.importeCancelado),
  pendingAmount: toAmount(invoice.saldoPendiente),
  status: text(invoice.estado),
  items: (invoice.items ?? []).map((item) => ({
    code: text(item.codigoArticulo),
    description: text(item.descripcion),
    quantity: toAmount(item.cantidad),
    unitPrice: toAmount(item.precioUnitario),
    discountPercent: toAmount(item.porcentajeDescuento),
    netAmount: toAmount(item.importeNeto),
  })),
});

/** Domicilio fiscal en una línea: "JUJUY 1315, MAR DEL PLATA (CP 7600)". */
export const formatFiscalAddress = (
  client: ErpStatementClient,
): string | null => {
  const street = text(client.domicilio);
  const city = text(client.localidad);
  const postal = text(client.codigoPostal);
  const place = [street, city].filter(Boolean).join(', ');
  if (!place) return null;
  return postal ? `${place} (CP ${postal})` : place;
};

/** Fecha desde la que corre el atraso de un comprobante: su vencimiento o, sin él, su emisión. */
export const invoiceDueDate = (invoice: {
  dueAt: Date | null;
  issuedAt: Date | null;
}): Date | null => invoice.dueAt ?? invoice.issuedAt;

/**
 * Estado de cuenta de un cliente con deuda, listo para guardar. Devuelve null si el ERP lo envió
 * sin código de cliente (no se podría identificar en la próxima sincronización).
 */
export const mapErpStatement = (
  client: ErpStatementClient,
): MappedAccount | null => {
  const clientCode = text(client.codigoCliente).replace(/\s+/g, '');
  if (!clientCode) return null;

  // Se guardan también los saldos a favor (pagos de más, recibos o notas de crédito sin imputar):
  // descuentan del saldo y el cliente tiene que verlos.
  const invoices = (client.facturas ?? [])
    .map(mapInvoice)
    .filter((invoice) => invoice.voucherNumber && invoice.pendingAmount !== 0);
  const dueDates = invoices
    .filter((invoice) => invoice.pendingAmount > 0)
    .map(invoiceDueDate)
    .filter((date): date is Date => date !== null)
    .sort((a, b) => a.getTime() - b.getTime());

  return {
    clientCode,
    businessName:
      text(client.razonSocial) ||
      text(client.nombreFantasia) ||
      `Cliente ${clientCode}`,
    tradeName: optionalText(client.nombreFantasia),
    cuit: optionalText(client.cuit),
    phone: optionalText(client.telefono),
    email: optionalText(client.email),
    address: formatFiscalAddress(client),
    balance: toAmount(client.saldoCC),
    pendingTotal: toAmount(
      invoices.reduce((sum, invoice) => sum + invoice.pendingAmount, 0),
    ),
    oldestDueAt: dueDates[0] ?? null,
    invoices,
  };
};

/** Días de atraso desde una fecha (0 si todavía no venció o no hay fecha). */
export const daysOverdue = (since: Date | null, now: Date): number => {
  if (!since) return 0;
  const days = Math.floor((now.getTime() - since.getTime()) / 86_400_000);
  return Math.max(0, days);
};

/** Deuda de un cliente en una empresa, para el listado. */
export interface CompanyDebt {
  balance: number;
  invoicesCount: number;
  oldestDueAt: string | null;
}

/** Fila del listado de Clientes con deuda: un cliente con su deuda en HC y en BK por separado. */
export interface DebtorRow {
  clientCode: string;
  businessName: string;
  cuit: string | null;
  hc: CompanyDebt | null;
  bk: CompanyDebt | null;
  totalBalance: number;
  invoicesCount: number;
  daysOverdue: number;
}

export interface AccountForListing {
  company: CollectionCompanyCode;
  clientCode: string;
  businessName: string;
  cuit: string | null;
  balance: number;
  oldestDueAt: Date | null;
  invoicesCount: number;
}

/**
 * Agrupa los estados de cuenta por cliente: un mismo código puede deber en HC y en BK.
 * Ordena de mayor a menor deuda total.
 */
export const buildDebtorRows = (
  accounts: AccountForListing[],
  now: Date,
): DebtorRow[] => {
  const byClient = new Map<string, DebtorRow & { oldest: Date | null }>();

  for (const account of accounts) {
    const row = byClient.get(account.clientCode) ?? {
      clientCode: account.clientCode,
      businessName: account.businessName,
      cuit: account.cuit,
      hc: null,
      bk: null,
      totalBalance: 0,
      invoicesCount: 0,
      daysOverdue: 0,
      oldest: null,
    };
    const debt: CompanyDebt = {
      balance: account.balance,
      invoicesCount: account.invoicesCount,
      oldestDueAt: account.oldestDueAt?.toISOString() ?? null,
    };
    if (account.company === 'HC') {
      row.hc = debt;
      // HC es la base vigente: su razón social manda
      row.businessName = account.businessName;
      row.cuit = account.cuit ?? row.cuit;
    } else {
      row.bk = debt;
    }
    row.totalBalance = toAmount(row.totalBalance + account.balance);
    row.invoicesCount += account.invoicesCount;
    if (
      account.oldestDueAt &&
      (!row.oldest || account.oldestDueAt < row.oldest)
    ) {
      row.oldest = account.oldestDueAt;
    }
    byClient.set(account.clientCode, row);
  }

  return [...byClient.values()]
    .map(({ oldest, ...row }) => ({
      ...row,
      daysOverdue: daysOverdue(oldest, now),
    }))
    .sort((a, b) => b.totalBalance - a.totalBalance);
};
