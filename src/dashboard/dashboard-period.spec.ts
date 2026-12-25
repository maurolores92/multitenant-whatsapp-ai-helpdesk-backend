import { resolveDashboardRange } from './dashboard-period';

/** Hora argentina -> instante UTC (AR = UTC-3) */
const ar = (month: number, day: number, hour = 0) =>
  new Date(Date.UTC(2026, month - 1, day, hour + 3));

const NOW = ar(12, 24, 15);

describe('resolveDashboardRange', () => {
  it('"Este mes" va del 1 a ahora y se compara con los mismos días del mes anterior', () => {
    const range = resolveDashboardRange({ period: 'month' }, NOW);

    expect(range?.from).toEqual(ar(12, 1));
    expect(range?.to).toEqual(NOW);
    expect(range?.previousFrom).toEqual(ar(11, 1));
    expect(range?.previousTo).toEqual(ar(11, 24, 15));
  });

  it('"Mes anterior" es noviembre completo, comparado con octubre', () => {
    const range = resolveDashboardRange({ period: 'last_month' }, NOW);

    expect(range?.from).toEqual(ar(11, 1));
    expect(range?.to).toEqual(ar(12, 1));
    expect(range?.previousFrom).toEqual(ar(10, 1));
    expect(range?.previousTo).toEqual(ar(11, 1));
  });

  it('un rango personalizado incluye el último día y se compara con el mismo largo justo antes', () => {
    const range = resolveDashboardRange(
      { period: 'custom', from: '2026-12-01', to: '2026-12-10' },
      NOW,
    );

    expect(range?.from).toEqual(ar(12, 1));
    expect(range?.to).toEqual(ar(12, 11));
    expect(range?.previousFrom).toEqual(ar(11, 21));
    expect(range?.previousTo).toEqual(ar(12, 1));
  });

  it('rechaza un rango personalizado invertido o de más de un año', () => {
    expect(
      resolveDashboardRange(
        { period: 'custom', from: '2026-12-10', to: '2026-12-01' },
        NOW,
      ),
    ).toBeNull();
    expect(
      resolveDashboardRange(
        { period: 'custom', from: '2024-01-01', to: '2026-12-01' },
        NOW,
      ),
    ).toBeNull();
    expect(resolveDashboardRange({ period: 'custom' }, NOW)).toBeNull();
  });
});
