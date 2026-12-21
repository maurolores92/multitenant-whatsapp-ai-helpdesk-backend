import { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';
import { resolveCoexistencePhone } from './coexistence-phone.resolver';

describe('resolveCoexistencePhone', () => {
  const baseUrl = 'https://graph.facebook.com/v27.0';

  /** Meta simulado: números por cuenta y si cada uno está en la app del celular. */
  const buildHttp = (
    wabas: Record<string, string[]>,
    onBizApp: Record<string, boolean>,
  ) =>
    ({
      get: jest.fn((url: string) => {
        const path = url.replace(`${baseUrl}/`, '');
        if (path.endsWith('/phone_numbers')) {
          const ids = wabas[path.split('/')[0]] ?? [];
          return of({ data: { data: ids.map((id) => ({ id })) } });
        }
        return of({
          data: {
            is_on_biz_app: onBizApp[path],
            display_phone_number: `+${path}`,
          },
        });
      }),
    }) as unknown as HttpService;
  const params = { baseUrl, accessToken: 'token', wabaIds: ['waba-1'] };

  it('elige el número del celular aunque el de prueba figure primero', async () => {
    const http = buildHttp(
      { 'waba-test': ['test'], 'waba-1': ['real'] },
      { test: false, real: true },
    );

    await expect(
      resolveCoexistencePhone(http, {
        ...params,
        wabaIds: ['waba-test', 'waba-1'],
      }),
    ).resolves.toEqual({
      wabaId: 'waba-1',
      phoneNumberId: 'real',
      displayPhoneNumber: '+real',
    });
  });

  it('descarta los números que ya usa otra línea', async () => {
    const http = buildHttp(
      { 'waba-1': ['soporte', 'contadores'] },
      { soporte: true, contadores: true },
    );

    const phone = await resolveCoexistencePhone(http, {
      ...params,
      excludedPhoneNumberIds: ['soporte'],
    });

    expect(phone.phoneNumberId).toBe('contadores');
  });

  it('no adivina si hay varios números posibles', async () => {
    const http = buildHttp({ 'waba-1': ['a', 'b'] }, { a: true, b: true });

    await expect(resolveCoexistencePhone(http, params)).rejects.toThrow(
      'varios números vinculados',
    );
  });

  it('falla si Meta no permite verificar el número', async () => {
    const http = {
      get: jest.fn(() => throwError(() => new Error('timeout'))),
    } as unknown as HttpService;

    await expect(resolveCoexistencePhone(http, params)).rejects.toThrow(
      'no se modificó la línea: timeout',
    );
  });
});
