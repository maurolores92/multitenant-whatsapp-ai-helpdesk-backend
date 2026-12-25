import { isOutsideWorkHours } from './business-hours';

const HOURS = { startMinutes: 8 * 60, endMinutes: 18 * 60 };

/** Hora argentina -> instante UTC (AR = UTC-3). 23/12/2026 es miércoles. */
const ar = (day: number, hour: number, minute = 0) =>
  new Date(Date.UTC(2026, 11, day, hour + 3, minute));

describe('isOutsideWorkHours', () => {
  it('un día hábil dentro del horario no cuenta', () => {
    expect(isOutsideWorkHours(ar(23, 8), HOURS)).toBe(false);
    expect(isOutsideWorkHours(ar(23, 17, 59), HOURS)).toBe(false);
  });

  it('antes de las 8 o desde las 18 cuenta como fuera de horario', () => {
    expect(isOutsideWorkHours(ar(23, 7, 59), HOURS)).toBe(true);
    expect(isOutsideWorkHours(ar(23, 18), HOURS)).toBe(true);
    expect(isOutsideWorkHours(ar(23, 23, 30), HOURS)).toBe(true);
  });

  it('sábado y domingo cuentan todo el día', () => {
    expect(isOutsideWorkHours(ar(26, 12), HOURS)).toBe(true);
    expect(isOutsideWorkHours(ar(27, 10), HOURS)).toBe(true);
  });
});
