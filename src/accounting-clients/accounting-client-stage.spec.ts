import { previousMonthKey } from './accounting-client-stage';

describe('previousMonthKey', () => {
  it('debe devolver el mes anterior, también al cambiar de año', () => {
    expect(previousMonthKey('2026-12')).toBe('2026-11');
    expect(previousMonthKey('2027-01')).toBe('2026-12');
  });
});
