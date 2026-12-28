import { extractEquipmentCodes } from './equipment-code.extractor';

describe('extractEquipmentCodes', () => {
  it.each([
    ['me da error SC 302'],
    ['sale SC302 en pantalla'],
    ['error 0x00000709 al imprimir'],
    ['estamos en calle San Martín 2450'],
    ['AnyDesk 123 456 789'],
  ])('no debe tomar como equipo ningún número de "%s"', (text) => {
    const result = extractEquipmentCodes([text]);

    expect(result).toEqual([]);
  });

  it.each([
    ['4471', '4471'],
    ['el ID es 4471', '4471'],
    ['equipo n° 302', '302'],
    ['serie: W3029500123', 'W3029500123'],
  ])('debe dar por informado el equipo en "%s"', (text, code) => {
    const result = extractEquipmentCodes([text]);

    expect(result).toEqual([{ code, isExplicit: true }]);
  });

  it('debe tratar un número suelto solo como posible equipo', () => {
    const result = extractEquipmentCodes(['hicimos 4471 copias y se trabó']);

    expect(result).toEqual([{ code: '4471', isExplicit: false }]);
  });

  it('debe priorizar los equipos informados y no repetir códigos', () => {
    const result = extractEquipmentCodes(['hay 1234 hojas', 'ID 4471', '4471']);

    expect(result).toEqual([
      { code: '4471', isExplicit: true },
      { code: '1234', isExplicit: false },
    ]);
  });
});
