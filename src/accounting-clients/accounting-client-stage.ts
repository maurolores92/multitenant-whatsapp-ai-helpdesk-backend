import { Prisma } from '@prisma/client';

/** Etapas del mes en el listado: a quién le falta el contador y qué hizo. */
export const ACCOUNTING_CLIENT_STAGES = [
  'missing',
  'media',
  'no_data',
  'done',
] as const;
export type AccountingClientStage = (typeof ACCOUNTING_CLIENT_STAGES)[number];

/**
 * - missing: activos (sin baja) que todavía no mandaron el contador del mes.
 * - media: mandaron foto o archivo y falta cargar el contador a mano.
 * - no_data: respondieron sin el contador (ni foto).
 * - done: ya tienen contador este mes.
 */
export const STAGE_WHERE: Record<
  AccountingClientStage,
  Prisma.AccountingClientWhereInput
> = {
  missing: { isActive: true, optedOutAt: null, counterReceivedAt: null },
  media: { counterReceivedAt: null, pendingMediaAt: { not: null } },
  no_data: { counterReceivedAt: null, pendingMediaAt: null, hasReplied: true },
  done: { counterReceivedAt: { not: null } },
};

/** "2026-01" -> "2025-12" */
export const previousMonthKey = (monthKey: string): string => {
  const [year, month] = monthKey.split('-').map(Number);
  const prev = new Date(Date.UTC(year, month - 2, 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
};
