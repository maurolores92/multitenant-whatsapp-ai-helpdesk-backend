import {
  extractCounterValues,
  formatCounterValues,
} from './counter-reading.parser';

describe('extractCounterValues', () => {
  it.each([
    ['45320', [45320]],
    ['El contador es 45.320', [45320]],
    ['contador: 45,320 páginas', [45320]],
    ['Equipo 1: 12.004, equipo 2: 98.551', [12004, 98551]],
    ['tengo 2 equipos: 1500 y 850', [1500, 850]],
    ['45320 45320', [45320]],
  ])('debe leer el contador de "%s"', (text, expected) => {
    expect(extractCounterValues(text)).toEqual(expected);
  });

  it.each([
    'Hola, ya te lo mando',
    'Lo mando el 23/12/2026',
    'a las 10:30',
    'son 2 equipos',
    'llamame al 1151147972',
    '',
  ])('no debe ver un contador en "%s"', (text) => {
    expect(extractCounterValues(text)).toEqual([]);
  });

  it('debe tolerar un mensaje sin texto', () => {
    expect(extractCounterValues(undefined)).toEqual([]);
  });
});

describe('formatCounterValues', () => {
  it('debe mostrar uno o varios contadores con separador de miles', () => {
    expect(formatCounterValues([45320])).toBe('45.320');
    expect(formatCounterValues([12004, 98551, 850])).toBe(
      '12.004, 98.551 y 850',
    );
  });
});
