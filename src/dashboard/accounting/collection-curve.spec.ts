import { buildCollectionCurve } from './collection-curve';

/** Hora argentina -> instante UTC (AR = UTC-3) */
const ar = (month: number, day: number, hour = 12) =>
  new Date(Date.UTC(2026, month - 1, day, hour + 3));

describe('buildCollectionCurve', () => {
  const rows = [
    { clientId: 'a', cycleMonth: '2026-12', createdAt: ar(12, 2) },
    { clientId: 'a', cycleMonth: '2026-12', createdAt: ar(12, 5) },
    { clientId: 'b', cycleMonth: '2026-12', createdAt: ar(12, 3, 23) },
    { clientId: 'a', cycleMonth: '2026-11', createdAt: ar(11, 1) },
    { clientId: 'c', cycleMonth: '2026-11', createdAt: ar(11, 4) },
  ];
  const curve = buildCollectionCurve({
    rows,
    monthKey: '2026-12',
    previousMonthKey: '2026-11',
    today: 4,
  });

  it('acumula un cliente por su primer contador del mes', () => {
    expect(curve.slice(0, 4).map((point) => point.current)).toEqual([
      0, 1, 2, 2,
    ]);
  });

  it('usa el día argentino aunque en UTC ya sea el día siguiente', () => {
    expect(curve[2].current).toBe(2);
  });

  it('no muestra los días del mes en curso que todavía no llegaron', () => {
    expect(curve[4].current).toBeNull();
  });

  it('compara con el mes anterior, que termina en su último día', () => {
    expect(curve.slice(0, 4).map((point) => point.previous)).toEqual([
      1, 1, 1, 2,
    ]);
    expect(curve[30].previous).toBeNull();
    expect(curve).toHaveLength(31);
  });
});
