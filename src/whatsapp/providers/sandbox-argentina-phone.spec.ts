import { toSandboxAllowedListPhone } from './sandbox-argentina-phone';

describe('toSandboxAllowedListPhone', () => {
  it('debe convertir un celular de Buenos Aires al formato de la lista permitida', () => {
    const phone = '5491126882173';

    const result = toSandboxAllowedListPhone(phone);

    expect(result).toBe('54111526882173');
  });

  it('debe devolver null para celulares de otras áreas de Argentina', () => {
    const phone = '5493514567890';

    const result = toSandboxAllowedListPhone(phone);

    expect(result).toBeNull();
  });

  it('debe devolver null para números de otros países', () => {
    const phone = '15551722494';

    const result = toSandboxAllowedListPhone(phone);

    expect(result).toBeNull();
  });
});
