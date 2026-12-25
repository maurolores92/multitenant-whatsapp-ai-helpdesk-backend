import { BadRequestException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { MetaEmbeddedSignupService } from './meta-embedded-signup.service';

/** Respuesta de Meta para un número activo en la app WhatsApp Business del celular. */
const linkedPhone = (displayPhoneNumber: string) =>
  of({
    data: { is_on_biz_app: true, display_phone_number: displayPhoneNumber },
  });

describe('MetaEmbeddedSignupService', () => {
  const buildService = (envOverrides: Record<string, string> = {}) => {
    const env: Record<string, string> = {
      META_APP_ID: '1181650214331515',
      META_EMBEDDED_SIGNUP_CONFIG_ID: '3906608016159679',
      META_APP_SECRET: 'secret-123',
      META_GRAPH_URL: 'https://graph.facebook.com',
      META_API_VERSION: 'v21.0',
      ...envOverrides,
    };

    const configService = {
      get: jest.fn(
        (key: string, defaultVal?: string) => env[key] ?? defaultVal,
      ),
    };

    const httpService = {
      get: jest.fn(),
      post: jest.fn(),
    };

    const service = new MetaEmbeddedSignupService(
      httpService as unknown as HttpService,
      configService as unknown as ConfigService,
    );

    return { service, httpService };
  };

  it('debe exponer configuración pública sin filtrar META_APP_SECRET', () => {
    const { service } = buildService();
    expect(service.getPublicConfig()).toEqual({
      appId: '1181650214331515',
      configId: '3906608016159679',
      apiVersion: 'v21.0',
      isSecretConfigured: true,
    });
  });

  it('debe fallar claramente si falta META_APP_SECRET', async () => {
    const { service } = buildService({ META_APP_SECRET: '' });

    await expect(
      service.completeOnboarding({
        code: 'auth-code-1',
        wabaId: 'waba-1',
        phoneNumberId: 'phone-1',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('debe canjear el code vía POST sin redirect_uri, obtener número visible y suscribir webhooks', async () => {
    const { service, httpService } = buildService();

    httpService.post
      .mockReturnValueOnce(of({ data: { access_token: 'EAA-TOKEN-123' } }))
      .mockReturnValueOnce(of({ data: { success: true } }));
    httpService.get
      .mockReturnValueOnce(of({ data: { data: [{ id: 'phone-888' }] } }))
      .mockReturnValueOnce(linkedPhone('+54 9 223 555-0199'));

    const result = await service.completeOnboarding({
      code: 'oauth-code-xyz',
      wabaId: 'waba-999',
      phoneNumberId: 'phone-888',
    });

    expect(httpService.post).toHaveBeenNthCalledWith(
      1,
      'https://graph.facebook.com/v21.0/oauth/access_token',
      'client_id=1181650214331515&client_secret=secret-123&code=oauth-code-xyz',
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    );
    expect(httpService.post).toHaveBeenNthCalledWith(
      2,
      'https://graph.facebook.com/v21.0/waba-999/subscribed_apps',
      {},
      { headers: { Authorization: 'Bearer EAA-TOKEN-123' } },
    );
    expect(result).toEqual({
      accessToken: 'EAA-TOKEN-123',
      wabaId: 'waba-999',
      phoneNumberId: 'phone-888',
      displayPhoneNumber: '+54 9 223 555-0199',
      webhookSubscribed: true,
    });
  });

  it('debe resolver el phoneNumberId desde la WABA si el evento no lo incluyó', async () => {
    const { service, httpService } = buildService();

    httpService.post
      .mockReturnValueOnce(of({ data: { access_token: 'EAA-TOKEN-123' } }))
      .mockReturnValueOnce(of({ data: { success: true } }));
    httpService.get
      .mockReturnValueOnce(of({ data: { data: [{ id: 'phone-auto-1' }] } }))
      .mockReturnValueOnce(linkedPhone('+54 9 223 444-0000'));

    const result = await service.completeOnboarding({
      code: 'oauth-code-xyz',
      wabaId: 'waba-999',
    });

    expect(result.phoneNumberId).toBe('phone-auto-1');
    expect(result.displayPhoneNumber).toBe('+54 9 223 444-0000');
  });

  it('debe reintentar con redirect_uri="" o candidatos del navegador si Meta devuelve error 36008', async () => {
    const { service, httpService } = buildService();
    const redirectMismatchError = {
      response: {
        data: {
          error: {
            code: 100,
            error_subcode: 36008,
            message:
              'Error validating verification code. Please make sure your redirect_uri is identical to the one you used in the OAuth dialog request',
          },
        },
      },
    };

    httpService.post
      .mockReturnValueOnce(throwError(() => redirectMismatchError))
      .mockReturnValueOnce(throwError(() => redirectMismatchError))
      .mockReturnValueOnce(of({ data: { access_token: 'EAA-TOKEN-RETRY' } }))
      .mockReturnValueOnce(of({ data: { success: true } }));
    httpService.get
      .mockReturnValueOnce(of({ data: { data: [{ id: 'phone-888' }] } }))
      .mockReturnValueOnce(linkedPhone('+54 9 223 555-0199'));

    const result = await service.completeOnboarding({
      code: 'oauth-code-xyz',
      wabaId: 'waba-999',
      phoneNumberId: 'phone-888',
      redirectUriCandidates: ['https://helpdesk.helpcopies.com/companies'],
    });

    expect(httpService.post).toHaveBeenNthCalledWith(
      2,
      'https://graph.facebook.com/v21.0/oauth/access_token',
      'client_id=1181650214331515&client_secret=secret-123&code=oauth-code-xyz&redirect_uri=',
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    );
    expect(httpService.post).toHaveBeenNthCalledWith(
      3,
      'https://graph.facebook.com/v21.0/oauth/access_token',
      'client_id=1181650214331515&client_secret=secret-123&code=oauth-code-xyz&redirect_uri=https%3A%2F%2Fhelpdesk.helpcopies.com%2Fcompanies',
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    );
    expect(result.accessToken).toBe('EAA-TOKEN-RETRY');
  });

  it('si falla el redirect_uri del SDK (xd_arbiter), prueba sin el fragmento y después sin redirect_uri', async () => {
    const { service, httpService } = buildService();
    const redirectMismatchError = {
      response: {
        data: {
          error: {
            code: 100,
            error_subcode: 36008,
            message: 'Error validating verification code.',
          },
        },
      },
    };
    const sdkRedirectUri =
      'https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46#cb=f1&domain=helpdesk.helpcopies.com';

    httpService.post
      .mockReturnValueOnce(throwError(() => redirectMismatchError))
      .mockReturnValueOnce(throwError(() => redirectMismatchError))
      .mockReturnValueOnce(
        of({ data: { access_token: 'EAA-TOKEN-NO-REDIRECT' } }),
      )
      .mockReturnValueOnce(of({ data: { success: true } }));
    httpService.get
      .mockReturnValueOnce(of({ data: { data: [{ id: 'phone-888' }] } }))
      .mockReturnValueOnce(linkedPhone('+54 9 11 2688-2173'));

    const result = await service.completeOnboarding({
      code: 'oauth-code-xyz',
      wabaId: 'waba-999',
      phoneNumberId: 'phone-888',
      redirectUri: sdkRedirectUri,
      redirectUriCandidates: ['https://helpdesk.helpcopies.com/companies'],
    });

    const bodies = httpService.post.mock.calls
      .slice(0, 3)
      .map((call) => call[1]);
    expect(bodies[0]).toContain(
      `redirect_uri=${encodeURIComponent(sdkRedirectUri)}`,
    );
    expect(bodies[1]).toContain(
      `redirect_uri=${encodeURIComponent('https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46')}`,
    );
    expect(bodies[2]).toBe(
      'client_id=1181650214331515&client_secret=secret-123&code=oauth-code-xyz',
    );
    expect(result.accessToken).toBe('EAA-TOKEN-NO-REDIRECT');
  });

  it('debe usar redirectUri explícito de OAuth directo y resolver WABA vía debug_token', async () => {
    const { service, httpService } = buildService();

    httpService.post
      .mockReturnValueOnce(of({ data: { access_token: 'EAA-DIRECT-TOKEN' } }))
      .mockReturnValueOnce(of({ data: { success: true } }));

    httpService.get
      .mockReturnValueOnce(
        of({
          data: {
            data: {
              granular_scopes: [
                {
                  scope: 'whatsapp_business_management',
                  target_ids: ['waba-from-debug-1'],
                },
              ],
            },
          },
        }),
      )
      .mockReturnValueOnce(
        of({
          data: {
            data: [
              {
                id: 'phone-from-waba-1',
                display_phone_number: '+54 9 223 777-8888',
              },
            ],
          },
        }),
      )
      .mockReturnValueOnce(linkedPhone('+54 9 223 777-8888'));

    const result = await service.completeOnboarding({
      code: 'oauth-direct-code',
      redirectUri: 'https://helpdesk.helpcopies.com/whatsapp-oauth-callback',
    });

    expect(httpService.post).toHaveBeenNthCalledWith(
      1,
      'https://graph.facebook.com/v21.0/oauth/access_token',
      'client_id=1181650214331515&client_secret=secret-123&code=oauth-direct-code&redirect_uri=https%3A%2F%2Fhelpdesk.helpcopies.com%2Fwhatsapp-oauth-callback',
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    );
    expect(result).toEqual({
      accessToken: 'EAA-DIRECT-TOKEN',
      wabaId: 'waba-from-debug-1',
      phoneNumberId: 'phone-from-waba-1',
      displayPhoneNumber: '+54 9 223 777-8888',
      webhookSubscribed: true,
    });
  });

  it('debe resolver WABA vía /me/businesses si debug_token no trajo target_ids', async () => {
    const { service, httpService } = buildService();

    httpService.post
      .mockReturnValueOnce(of({ data: { access_token: 'EAA-BIZ-TOKEN' } }))
      .mockReturnValueOnce(of({ data: { success: true } }));

    httpService.get
      .mockReturnValueOnce(
        of({
          data: {
            data: {
              scopes: ['whatsapp_business_management'],
              granular_scopes: [{ scope: 'whatsapp_business_management' }],
            },
          },
        }),
      )
      .mockReturnValueOnce(of({ data: { data: [{ id: 'biz-1' }] } }))
      .mockReturnValueOnce(of({ data: { data: [{ id: 'waba-from-biz-1' }] } }))
      .mockReturnValueOnce(
        of({
          data: {
            data: [
              {
                id: 'phone-from-biz-1',
                display_phone_number: '+54 9 223 111-2222',
              },
            ],
          },
        }),
      )
      .mockReturnValueOnce(linkedPhone('+54 9 223 111-2222'));

    const result = await service.completeOnboarding({
      code: 'oauth-biz-code',
      redirectUri: 'https://helpdesk.helpcopies.com/whatsapp-oauth-callback',
    });

    expect(result).toEqual({
      accessToken: 'EAA-BIZ-TOKEN',
      wabaId: 'waba-from-biz-1',
      phoneNumberId: 'phone-from-biz-1',
      displayPhoneNumber: '+54 9 223 111-2222',
      webhookSubscribed: true,
    });
  });

  it('no vincula ni suscribe un número que no está en el celular (ej. el de prueba de Meta)', async () => {
    const { service, httpService } = buildService();

    httpService.post.mockReturnValueOnce(
      of({ data: { access_token: 'EAA-TOKEN-123' } }),
    );
    httpService.get
      .mockReturnValueOnce(of({ data: { data: [{ id: 'phone-test' }] } }))
      .mockReturnValueOnce(
        of({
          data: {
            is_on_biz_app: false,
            display_phone_number: '+1 555-172-2494',
          },
        }),
      );

    await expect(
      service.completeOnboarding({ code: 'code', wabaId: 'waba-999' }),
    ).rejects.toThrow('No se completó la vinculación por QR');
    expect(httpService.post).toHaveBeenCalledTimes(1);
  });
});
