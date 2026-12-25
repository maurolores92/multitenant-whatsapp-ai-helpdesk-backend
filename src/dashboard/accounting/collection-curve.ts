/** Argentina no usa horario de verano: siempre UTC-3. */
const ARGENTINA_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface ConfirmedReadingRow {
  clientId: string;
  cycleMonth: string;
  createdAt: Date;
}

export interface CollectionCurvePoint {
  day: number;
  /** Clientes con contador hasta ese día del mes en curso (null: día que todavía no llegó) */
  current: number | null;
  /** Lo mismo en el mes anterior, para comparar el ritmo */
  previous: number | null;
}

const daysInMonth = (monthKey: string) => {
  const [year, month] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
};

const argentinaDayOfMonth = (date: Date) =>
  new Date(date.getTime() - ARGENTINA_OFFSET_MS).getUTCDate();

/** Cuántos clientes mandaron su primer contador confirmado cada día del mes. */
const firstReadingPerDay = (rows: ConfirmedReadingRow[], monthKey: string) => {
  const firstByClient = new Map<string, Date>();
  for (const row of rows) {
    if (row.cycleMonth !== monthKey) continue;
    const known = firstByClient.get(row.clientId);
    if (!known || row.createdAt < known)
      firstByClient.set(row.clientId, row.createdAt);
  }
  const perDay = new Map<number, number>();
  for (const date of firstByClient.values()) {
    const day = argentinaDayOfMonth(date);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  return perDay;
};

/**
 * Curva acumulada de contadores recibidos día a día: el mes en curso (hasta hoy) contra el anterior.
 * Cada cliente cuenta una vez, el día de su primer contador confirmado.
 */
export const buildCollectionCurve = (params: {
  rows: ConfirmedReadingRow[];
  monthKey: string;
  previousMonthKey: string;
  today: number;
}): CollectionCurvePoint[] => {
  const { rows, monthKey, previousMonthKey, today } = params;
  const current = firstReadingPerDay(rows, monthKey);
  const previous = firstReadingPerDay(rows, previousMonthKey);
  const previousDays = daysInMonth(previousMonthKey);
  const length = Math.max(daysInMonth(monthKey), previousDays);

  let currentTotal = 0;
  let previousTotal = 0;
  return Array.from({ length }, (_, index) => {
    const day = index + 1;
    currentTotal += current.get(day) ?? 0;
    previousTotal += previous.get(day) ?? 0;
    return {
      day,
      current: day <= today ? currentTotal : null,
      previous: day <= previousDays ? previousTotal : null,
    };
  });
};
