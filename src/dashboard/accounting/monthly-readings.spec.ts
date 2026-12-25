import { AccountingCounterSource } from '@prisma/client';
import { MonthReadingRow, summarizeMonthReadings } from './monthly-readings';

const row = (
  clientId: string,
  cycleMonth: string,
  source: AccountingCounterSource,
  day: number,
): MonthReadingRow => ({
  clientId,
  cycleMonth,
  source,
  createdAt: new Date(
    `${cycleMonth}-${String(day).padStart(2, '0')}T12:00:00Z`,
  ),
});

describe('summarizeMonthReadings', () => {
  it('cuenta cada cliente una vez y clasifica por la vía de su primer contador', () => {
    const summary = summarizeMonthReadings(
      [
        row('a', '2026-11', 'WHATSAPP', 3),
        row('a', '2026-11', 'OPERATOR', 9), // corrección posterior: no cambia la vía
        row('b', '2026-11', 'AI_PHOTO', 5),
        row('c', '2026-10', 'WHATSAPP', 4),
        row('a', '2026-10', 'OPERATOR', 6),
      ],
      '2026-11',
      '2026-10',
    );

    expect(summary.received).toBe(2);
    expect(summary.previousReceived).toBe(2);
    expect(summary.bySource).toEqual({ WHATSAPP: 1, OPERATOR: 0, AI_PHOTO: 1 });
    expect([...summary.receivedClientIds].sort()).toEqual(['a', 'b']);
  });
});
