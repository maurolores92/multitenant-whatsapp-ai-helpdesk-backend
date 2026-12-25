import {
  argentinaInstant,
  readArgentinaClock,
} from '../accounting-outreach/argentina-clock';

/** Argentina no usa horario de verano: siempre UTC-3. */
const ARGENTINA_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Día del calendario argentino de un instante: "aaaa-mm-dd". */
export const argentinaDayKey = (date: Date): string =>
  new Date(date.getTime() - ARGENTINA_OFFSET_MS).toISOString().slice(0, 10);

/** Inicio (00:00 hora argentina) del día actual. */
export const startOfArgentinaDay = (now: Date): Date => {
  const clock = readArgentinaClock(now);
  return argentinaInstant(clock.monthKey, clock.day, 0);
};

/** Inicio (día 1, 00:00 hora argentina) del mes actual. */
export const startOfArgentinaMonth = (now: Date): Date =>
  argentinaInstant(readArgentinaClock(now).monthKey, 1, 0);

/** Los últimos N días del calendario argentino, del más antiguo a hoy. */
export const lastArgentinaDayKeys = (now: Date, days: number): string[] =>
  Array.from({ length: days }, (_, index) =>
    argentinaDayKey(new Date(now.getTime() - (days - 1 - index) * DAY_MS)),
  );

export const DASHBOARD_PERIODS = [
  'month',
  'last_month',
  'last_30_days',
  'custom',
  'calendar_month',
] as const;
export type DashboardPeriodKey = (typeof DASHBOARD_PERIODS)[number];

export interface DashboardRange {
  period: DashboardPeriodKey;
  /** Desde (incluido) */
  from: Date;
  /** Hasta (excluido) */
  to: Date;
  /** Período con el que se compara, de la misma duración y justo antes */
  previousFrom: Date;
  previousTo: Date;
}

/** Rango personalizado máximo: un año. */
export const MAX_CUSTOM_RANGE_DAYS = 366;

export const shiftMonthKey = (monthKey: string, delta: number): string => {
  const [year, month] = monthKey.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** "2026-12-24" -> 00:00 de ese día en Argentina. */
const argentinaDayStart = (dayKey: string): Date => {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day) + ARGENTINA_OFFSET_MS);
};

/** Mismo largo, justo antes. */
const withPreviousOfSameLength = (
  period: DashboardPeriodKey,
  from: Date,
  to: Date,
): DashboardRange => {
  const length = to.getTime() - from.getTime();
  return {
    period,
    from,
    to,
    previousFrom: new Date(from.getTime() - length),
    previousTo: from,
  };
};

/**
 * Rango del dashboard en hora argentina. "Este mes" se compara con los mismos días del mes anterior
 * (1 al 24 contra 1 al 24), para que la comparación sea justa a mitad de mes.
 * "calendar_month" (con month = aaaa-mm) es un mes completo contra el anterior, para el informe mensual.
 * Devuelve null si el rango personalizado o el mes no son válidos (ej. un mes futuro).
 */
export const resolveDashboardRange = (
  query: {
    period?: DashboardPeriodKey;
    from?: string;
    to?: string;
    month?: string;
  },
  now: Date,
): DashboardRange | null => {
  const period = query.period ?? 'month';
  const monthKey = readArgentinaClock(now).monthKey;
  const monthStart = argentinaInstant(monthKey, 1, 0);
  const previousMonthStart = argentinaInstant(
    shiftMonthKey(monthKey, -1),
    1,
    0,
  );

  switch (period) {
    case 'month': {
      const elapsed = now.getTime() - monthStart.getTime();
      return {
        period,
        from: monthStart,
        to: now,
        previousFrom: previousMonthStart,
        previousTo: new Date(
          Math.min(
            previousMonthStart.getTime() + elapsed,
            monthStart.getTime(),
          ),
        ),
      };
    }
    case 'last_month':
      return {
        period,
        from: previousMonthStart,
        to: monthStart,
        previousFrom: argentinaInstant(shiftMonthKey(monthKey, -2), 1, 0),
        previousTo: previousMonthStart,
      };
    case 'last_30_days':
      return withPreviousOfSameLength(
        period,
        new Date(now.getTime() - 30 * DAY_MS),
        now,
      );
    case 'calendar_month': {
      // Un mes completo contra el anterior completo (informe mensual). El mes en curso se trata como "Este mes".
      if (!query.month || query.month > monthKey) return null;
      if (query.month === monthKey)
        return {
          ...(resolveDashboardRange(
            { period: 'month' },
            now,
          ) as DashboardRange),
          period,
        };
      const from = argentinaInstant(query.month, 1, 0);
      return {
        period,
        from,
        to: argentinaInstant(shiftMonthKey(query.month, 1), 1, 0),
        previousFrom: argentinaInstant(shiftMonthKey(query.month, -1), 1, 0),
        previousTo: from,
      };
    }
    case 'custom': {
      if (!query.from || !query.to) return null;
      const from = argentinaDayStart(query.from);
      const to = new Date(argentinaDayStart(query.to).getTime() + DAY_MS);
      const days = (to.getTime() - from.getTime()) / DAY_MS;
      if (!(days >= 1 && days <= MAX_CUSTOM_RANGE_DAYS)) return null;
      return withPreviousOfSameLength(period, from, to);
    }
  }
};
