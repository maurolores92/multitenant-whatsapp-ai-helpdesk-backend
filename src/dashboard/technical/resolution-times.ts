import { median } from './response-times';

export interface ResolvedTicketRow {
  createdAt: Date;
  /** Null en tickets resueltos antes de registrar la fecha: se usa updatedAt */
  resolvedAt: Date | null;
  updatedAt: Date;
}

const DAY_HOURS = 24;

export interface ResolutionSummary {
  /** Mediana de horas desde que se creó hasta que se resolvió */
  medianHours: number | null;
  count: number;
  /** Porcentaje (0-100) resuelto dentro de las 24 h */
  withinDayRate: number | null;
}

const hoursBetween = (from: Date, to: Date) =>
  Math.max(0, (to.getTime() - from.getTime()) / 3_600_000);

/** Tiempo que tarda en resolverse un ticket, en horas corridas. */
export const summarizeResolution = (
  rows: ResolvedTicketRow[],
): ResolutionSummary => {
  const hours = rows.map((row) =>
    hoursBetween(row.createdAt, row.resolvedAt ?? row.updatedAt),
  );
  const middle = median(hours.map((h) => Math.round(h * 60)));
  return {
    medianHours: middle === null ? null : Math.round((middle / 60) * 10) / 10,
    count: hours.length,
    withinDayRate: hours.length
      ? Math.round(
          (hours.filter((h) => h <= DAY_HOURS).length / hours.length) * 100,
        )
      : null,
  };
};
