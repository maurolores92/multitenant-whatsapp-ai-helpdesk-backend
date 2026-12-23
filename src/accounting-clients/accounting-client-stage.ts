import { AccountingCounterStatus, Prisma } from '@prisma/client';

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
 * - media: hay algo por revisar: una foto o archivo sin contador cargado, o un contador
 *   dudoso / leído por la IA que espera confirmación.
 * - no_data: respondieron sin el contador (ni foto, ni nada por revisar).
 * - done: ya tienen contador confirmado este mes.
 */
export const stageWhere = (
  stage: AccountingClientStage,
  monthKey: string,
): Prisma.AccountingClientWhereInput => {
  const pendingReview: Prisma.AccountingClientWhereInput = {
    counterReadings: {
      some: {
        cycleMonth: monthKey,
        status: AccountingCounterStatus.PENDING_REVIEW,
      },
    },
  };
  switch (stage) {
    case 'missing':
      return { isActive: true, optedOutAt: null, counterReceivedAt: null };
    case 'media':
      return {
        OR: [
          { counterReceivedAt: null, pendingMediaAt: { not: null } },
          pendingReview,
        ],
      };
    case 'no_data':
      return {
        counterReceivedAt: null,
        pendingMediaAt: null,
        hasReplied: true,
        NOT: pendingReview,
      };
    case 'done':
      return { counterReceivedAt: { not: null } };
  }
};

/** "2026-01" -> "2025-12" */
export const previousMonthKey = (monthKey: string): string => {
  const [year, month] = monthKey.split('-').map(Number);
  const prev = new Date(Date.UTC(year, month - 2, 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
};
