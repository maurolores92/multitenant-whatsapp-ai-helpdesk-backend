import { buildPrintedPages, PagesReadingRow } from './printed-pages';

const reading = (
  clientId: string,
  cycleMonth: string,
  value: number,
  day = 20,
): PagesReadingRow => ({
  clientId,
  cycleMonth,
  value,
  createdAt: new Date(`${cycleMonth}-${day}T12:00:00Z`),
});

const MONTHS = ['2026-10', '2026-11', '2026-12'];

describe('buildPrintedPages', () => {
  it('resta el último contador de cada mes al del mes anterior y suma por cliente', () => {
    const summary = buildPrintedPages(
      [
        reading('a', '2026-10', 1000),
        reading('a', '2026-11', 1500),
        reading('a', '2026-12', 1900, 10),
        reading('a', '2026-12', 2100, 22), // corrección: vale el último
        reading('b', '2026-11', 300),
        reading('b', '2026-12', 350),
        reading('c', '2026-12', 9999), // sin mes anterior: no se calcula
      ],
      MONTHS,
    );

    expect(summary.months).toEqual([
      { month: '2026-11', pages: 500, clients: 1 },
      { month: '2026-12', pages: 650, clients: 2 },
    ]);
    expect(summary.top).toEqual([
      { clientId: 'a', pages: 600, previousPages: 500 },
      { clientId: 'b', pages: 50, previousPages: null },
    ]);
    expect(summary.decreased).toBe(0);
  });

  it('no suma los contadores que bajaron y los informa aparte', () => {
    const summary = buildPrintedPages(
      [reading('a', '2026-11', 5000), reading('a', '2026-12', 100)],
      MONTHS,
    );

    expect(summary.months.at(-1)).toEqual({
      month: '2026-12',
      pages: 0,
      clients: 0,
    });
    expect(summary.top).toEqual([]);
    expect(summary.decreased).toBe(1);
  });
});
