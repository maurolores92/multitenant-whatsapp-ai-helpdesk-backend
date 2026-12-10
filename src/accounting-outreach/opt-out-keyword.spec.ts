import { parseOptOutKeyword } from './opt-out-keyword';

describe('parseOptOutKeyword', () => {
  it.each([
    'BAJA',
    'baja',
    'Baja',
    ' baja ',
    'BAJA!!',
    '¡Baja!',
    'baja.',
    'bája',
    '*baja*',
    'baja 👍',
  ])('debe detectar la baja en "%s"', (text) => {
    const result = parseOptOutKeyword(text);

    expect(result).toBe('OPT_OUT');
  });

  it.each(['ALTA', 'alta', 'Alta!', ' ALTA. '])(
    'debe detectar el alta en "%s"',
    (text) => {
      const result = parseOptOutKeyword(text);

      expect(result).toBe('OPT_IN');
    },
  );

  it.each([
    'dennos de baja',
    'baja por favor',
    'la máquina está de baja',
    'quiero la baja',
    'alta en el sistema',
    'bajas',
    'altas',
    'stop',
    '',
    '   ',
  ])('no debe detectar nada en "%s" (detección estricta)', (text) => {
    const result = parseOptOutKeyword(text);

    expect(result).toBeNull();
  });

  it('no debe detectar nada si no hay texto', () => {
    const fromUndefined = parseOptOutKeyword(undefined);
    const fromNull = parseOptOutKeyword(null);

    expect(fromUndefined).toBeNull();
    expect(fromNull).toBeNull();
  });
});
