import { businessSecondsBetween, isOutsideWorkHours } from './business-hours';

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

describe('businessSecondsBetween', () => {
  const HOURS = { startMinutes: 8 * 60, endMinutes: 18 * 60 };
  /** Fecha y hora argentina (UTC-3) */
  const ar = (value: string) => new Date(`${value}:00-03:00`);

  it('cuenta el tiempo dentro del mismo día laboral', () => {
    expect(
      businessSecondsBetween(
        ar('2026-12-15T10:00'),
        ar('2026-12-15T10:20'),
        HOURS,
      ),
    ).toBe(20 * 60);
  });

  it('pausa la noche: de 17:50 a 8:05 del día siguiente son 15 minutos', () => {
    expect(
      businessSecondsBetween(
        ar('2026-12-15T17:50'),
        ar('2026-12-16T08:05'),
        HOURS,
      ),
    ).toBe(15 * 60);
  });

  it('no cuenta el fin de semana: del viernes 17:00 al lunes 9:00 son 2 horas', () => {
    expect(
      businessSecondsBetween(
        ar('2026-12-18T17:00'),
        ar('2026-12-21T09:00'),
        HOURS,
      ),
    ).toBe(2 * 3600);
  });

  it('no cuenta los feriados de la empresa', () => {
    expect(
      businessSecondsBetween(
        ar('2026-12-15T17:00'),
        ar('2026-12-17T09:00'),
        HOURS,
        new Set(['2026-12-16']),
      ),
    ).toBe(2 * 3600);
  });

  it('fuera de horario y respondida antes de abrir suma 0', () => {
    expect(
      businessSecondsBetween(
        ar('2026-12-15T21:00'),
        ar('2026-12-15T23:00'),
        HOURS,
      ),
    ).toBe(0);
  });
});
