import { parseArgentinaDateTime } from './argentina-date-time.parser';

describe('parseArgentinaDateTime', () => {
  it('debe interpretar "dd/mm/aaaa hh:mm" como hora de Argentina (UTC-3)', () => {
    const result = parseArgentinaDateTime('01/12/2026 13:23');

    expect(result?.toISOString()).toBe('2026-12-01T16:23:00.000Z');
  });

  it('debe aceptar horas de un dígito como en el Excel', () => {
    const result = parseArgentinaDateTime('02/12/2026 9:00');

    expect(result?.toISOString()).toBe('2026-12-02T12:00:00.000Z');
  });

  it('debe reinterpretar las fechas de celda de Excel como hora argentina', () => {
    const excelCell = new Date(Date.UTC(2026, 11, 3, 9, 43));

    const result = parseArgentinaDateTime(excelCell);

    expect(result?.toISOString()).toBe('2026-12-03T12:43:00.000Z');
  });

  it('debe devolver null para celdas vacías o fechas inexistentes', () => {
    const inputs = [' ', '', null, '31/02/2026 10:00', '01/13/2026', 'ayer'];

    const result = inputs.map(parseArgentinaDateTime);

    expect(result).toEqual([null, null, null, null, null, null]);
  });
});
