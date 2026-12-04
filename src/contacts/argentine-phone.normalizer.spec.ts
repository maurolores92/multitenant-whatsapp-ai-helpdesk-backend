import { normalizeArgentinePhone } from './argentine-phone.normalizer';

describe('normalizeArgentinePhone', () => {
  it('debe normalizar los formatos habituales de una planilla al formato de WhatsApp', () => {
    const inputs = [
      '+54 9 11 1234-5678',
      '5491112345678',
      '+54 11 1234-5678',
      '011 15 1234-5678',
      '11 1234 5678',
      '(0351) 15-123-4567',
      '0054 9 11 1234 5678',
    ];

    const result = inputs.map(normalizeArgentinePhone);

    expect(result).toEqual([
      '+5491112345678',
      '+5491112345678',
      '+5491112345678',
      '+5491112345678',
      '+5491112345678',
      '+5493511234567',
      '+5491112345678',
    ]);
  });

  it('debe aceptar el número cuando el Excel lo guarda como número', () => {
    const result = normalizeArgentinePhone(5491112345678);

    expect(result).toBe('+5491112345678');
  });

  it('debe rechazar números incompletos o vacíos', () => {
    const inputs = ['1234', '', null, undefined, 'sin teléfono'];

    const result = inputs.map(normalizeArgentinePhone);

    expect(result).toEqual([null, null, null, null, null]);
  });
});
