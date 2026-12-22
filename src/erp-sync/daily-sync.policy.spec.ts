import { isDailySyncDue } from './daily-sync.policy';

describe('isDailySyncDue', () => {
  // Argentina es UTC-3: 03:00 UTC = 00:00 en Argentina
  it('corre si nunca se sincronizó', () => {
    expect(isDailySyncDue(null, new Date('2026-12-22T15:00:00Z'))).toBe(true);
  });

  it('no corre de nuevo el mismo día argentino', () => {
    expect(
      isDailySyncDue(
        new Date('2026-12-22T03:05:00Z'), // 00:05 del 22 en Argentina
        new Date('2026-12-23T02:50:00Z'), // 23:50 del 22 en Argentina
      ),
    ).toBe(false);
  });

  it('corre apenas pasa la medianoche argentina', () => {
    expect(
      isDailySyncDue(
        new Date('2026-12-22T03:05:00Z'),
        new Date('2026-12-23T03:01:00Z'), // 00:01 del 23 en Argentina
      ),
    ).toBe(true);
  });

  it('usa el día argentino y no el UTC', () => {
    // 22:00 del 21 en Argentina = 01:00 UTC del 22: sigue siendo el 21
    expect(
      isDailySyncDue(
        new Date('2026-12-21T12:00:00Z'),
        new Date('2026-12-22T01:00:00Z'),
      ),
    ).toBe(false);
  });
});
