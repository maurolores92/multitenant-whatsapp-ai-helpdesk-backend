import { AccountingCounterSource } from '@prisma/client';

export interface MonthReadingRow {
  clientId: string;
  cycleMonth: string;
  source: AccountingCounterSource;
  createdAt: Date;
}

export interface MonthReadingsSummary {
  /** Clientes con contador confirmado en el mes */
  received: number;
  /** Lo mismo en el mes anterior */
  previousReceived: number;
  /** Cómo llegó el primer contador de cada cliente en el mes */
  bySource: Record<AccountingCounterSource, number>;
  /** Clientes con contador en el mes (para saber a quiénes les falta) */
  receivedClientIds: Set<string>;
}

/** Primer contador confirmado de cada cliente en el mes. */
const firstByClient = (rows: MonthReadingRow[], month: string) => {
  const first = new Map<string, MonthReadingRow>();
  for (const row of rows) {
    if (row.cycleMonth !== month) continue;
    const known = first.get(row.clientId);
    if (!known || row.createdAt < known.createdAt) first.set(row.clientId, row);
  }
  return first;
};

/** Contadores recibidos en el mes y en el anterior, y por qué vía llegó cada uno. */
export const summarizeMonthReadings = (
  rows: MonthReadingRow[],
  month: string,
  previousMonth: string,
): MonthReadingsSummary => {
  const current = firstByClient(rows, month);
  const bySource: Record<AccountingCounterSource, number> = {
    WHATSAPP: 0,
    OPERATOR: 0,
    AI_PHOTO: 0,
  };
  for (const row of current.values()) bySource[row.source] += 1;

  return {
    received: current.size,
    previousReceived: firstByClient(rows, previousMonth).size,
    bySource,
    receivedClientIds: new Set(current.keys()),
  };
};
