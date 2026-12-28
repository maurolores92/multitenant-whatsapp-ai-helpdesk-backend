import { argentinaDate, describeBusinessHours } from './business-calendar';

describe('business-calendar', () => {
  it('debe usar la fecha de Argentina y no la del servidor', () => {
    const newYearsEveNight = new Date('2027-01-01T02:30:00Z');

    const result = argentinaDate(newYearsEveNight);

    expect(result).toBe('2026-12-31');
  });

  it.each([
    ['lunes 8:00', '2026-12-28T11:00:00Z', true],
    ['lunes 7:59', '2026-12-28T10:59:00Z', false],
    ['lunes 17:59', '2026-12-28T20:59:00Z', true],
    ['lunes 18:00', '2026-12-28T21:00:00Z', false],
    ['martes 0:30', '2026-12-29T03:30:00Z', false],
    ['sábado 10:00', '2026-12-26T13:00:00Z', false],
  ])('debe atender de lunes a viernes de 8 a 18 (%s)', (_, date, isOpen) => {
    const result = describeBusinessHours(new Date(date));

    expect(result.startsWith('EN HORARIO LABORAL')).toBe(isOpen);
  });

  it('debe informar el feriado aunque sea un día de semana en horario', () => {
    const friday = new Date('2027-01-01T13:00:00Z');

    const result = describeBusinessHours(friday, 'Año Nuevo');

    expect(result).toContain('FUERA DE HORARIO LABORAL');
    expect(result).toContain('HOY ES FERIADO (Año Nuevo)');
  });
});
