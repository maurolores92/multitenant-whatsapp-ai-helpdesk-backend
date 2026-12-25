import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { resolveCoexistencePhone } from './coexistence-phone.resolver';

export interface EmbeddedSignupConfigResponse {
  appId: string;
  configId: string;
  apiVersion: string;
  isSecretConfigured: boolean;
}

export interface EmbeddedSignupOnboardingResult {
  accessToken: string;
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string | null;
  webhookSubscribed: boolean;
}

/**
 * Orquesta el flujo servidor-a-servidor de Meta Embedded Signup (Coexistencia):
 * canjea el `code` OAuth por un token de acceso, confirma qué número quedó vinculado al celular
 * y suscribe la app a los webhooks de la WABA recién vinculada.
 */
@Injectable()
export class MetaEmbeddedSignupService {
  private readonly logger = new Logger(MetaEmbeddedSignupService.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  getPublicConfig(): EmbeddedSignupConfigResponse {
    return {
      appId: this.configService.get<string>('META_APP_ID', '').trim(),
      configId: this.configService
        .get<string>('META_EMBEDDED_SIGNUP_CONFIG_ID', '')
        .trim(),
      apiVersion: this.configService.get<string>('META_API_VERSION', 'v27.0'),
      isSecretConfigured: Boolean(
        this.configService.get<string>('META_APP_SECRET', '').trim(),
      ),
    };
  }

  async completeOnboarding(params: {
    code: string;
    wabaId?: string;
    phoneNumberId?: string;
    excludedPhoneNumberIds?: string[];
    redirectUri?: string;
    redirectUriCandidates?: string[];
  }): Promise<EmbeddedSignupOnboardingResult> {
    const graphUrl = this.configService.get<string>(
      'META_GRAPH_URL',
      'https://graph.facebook.com',
    );
    const apiVersion = this.configService.get<string>(
      'META_API_VERSION',
      'v27.0',
    );
    const appId = this.configService.get<string>('META_APP_ID', '').trim();
    const appSecret = this.configService
      .get<string>('META_APP_SECRET', '')
      .trim();

    if (!appId || !appSecret) {
      throw new BadRequestException(
        'Falta configurar META_APP_ID y/o META_APP_SECRET en las variables de entorno del backend.',
      );
    }

    const accessToken = await this.exchangeCodeForToken({
      graphUrl,
      apiVersion,
      appId,
      appSecret,
      code: params.code,
      redirectUri: params.redirectUri,
      redirectUriCandidates: params.redirectUriCandidates,
    });

    const wabaIds = await this.resolveWabaIds({
      graphUrl,
      apiVersion,
      appId,
      appSecret,
      accessToken,
      wabaId: params.wabaId?.trim(),
    });
    const phone = await resolveCoexistencePhone(this.httpService, {
      baseUrl: `${graphUrl}/${apiVersion}`,
      accessToken,
      wabaIds,
      phoneNumberId: params.phoneNumberId?.trim(),
      excludedPhoneNumberIds: params.excludedPhoneNumberIds,
    });

    const webhookSubscribed = await this.subscribeWabaWebhooks(
      graphUrl,
      apiVersion,
      phone.wabaId,
      accessToken,
    );

    return { accessToken, ...phone, webhookSubscribed };
  }

  /** Cuentas de WhatsApp a revisar: la que informó la ventana de Meta o, si no, las que autoriza el token. */
  private async resolveWabaIds(params: {
    graphUrl: string;
    apiVersion: string;
    appId: string;
    appSecret: string;
    accessToken: string;
    wabaId?: string;
  }): Promise<string[]> {
    const { graphUrl, apiVersion, appId, appSecret, accessToken, wabaId } =
      params;
    if (wabaId) return [wabaId];

    const debugInfo = await this.inspectTokenWabas(
      graphUrl,
      apiVersion,
      appId,
      appSecret,
      accessToken,
    );
    if (debugInfo.wabaIds.length > 0) return debugInfo.wabaIds;

    const businessWabaId = await this.resolveWabaFromBusinesses(
      graphUrl,
      apiVersion,
      accessToken,
    );
    if (businessWabaId) return [businessWabaId];

    const scopesLabel = debugInfo.scopes.join(', ') || 'ninguno';
    throw new BadRequestException(
      `Meta autorizó el acceso, pero no devolvió ninguna cuenta de WhatsApp (WABA). Permisos otorgados: [${scopesLabel}]. Verificá que el config_id tenga Variación = "Registro insertado de WhatsApp" y hayas completado el escaneo del QR en la ventana.`,
    );
  }

  private async exchangeCodeForToken(params: {
    graphUrl: string;
    apiVersion: string;
    appId: string;
    appSecret: string;
    code: string;
    redirectUri?: string;
    redirectUriCandidates?: string[];
  }): Promise<string> {
    const {
      graphUrl,
      apiVersion,
      appId,
      appSecret,
      code,
      redirectUri: explicitRedirectUri,
      redirectUriCandidates = [],
    } = params;

    // Si vino un redirectUri explícito (el xd_arbiter del SDK o el del flujo OAuth directo) se prueba primero.
    // Después, siempre, sin redirect_uri y con "" (lo que Meta documenta para Embedded Signup) y por último
    // las URLs del navegador. Un canje rechazado por el redirect_uri no consume el code.
    const trimmedExplicit = explicitRedirectUri?.trim();
    const candidates = redirectUriCandidates
      .map((u) => u.trim())
      .filter(Boolean);
    const attempts: Array<string | undefined> = Array.from(
      new Set([
        ...(trimmedExplicit ? [trimmedExplicit] : []),
        undefined,
        '',
        ...candidates,
      ]),
    );

    let primaryMetaMessage = '';

    for (const redirectUri of attempts) {
      const bodyParams = new URLSearchParams({
        client_id: appId,
        client_secret: appSecret,
        code,
      });
      if (redirectUri !== undefined) {
        bodyParams.set('redirect_uri', redirectUri);
      }

      try {
        const response = await firstValueFrom(
          this.httpService.post(
            `${graphUrl}/${apiVersion}/oauth/access_token`,
            bodyParams.toString(),
            {
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
              },
            },
          ),
        );
        const token = response.data?.access_token;
        if (!token) {
          throw new BadRequestException(
            'Meta no devolvió access_token al canjear el código de autorización.',
          );
        }
        return token;
      } catch (error: any) {
        if (error instanceof BadRequestException) throw error;

        const metaError = error?.response?.data?.error;
        const message =
          metaError?.message ||
          error?.message ||
          'Error desconocido al validar el código en Meta';
        if (!primaryMetaMessage) primaryMetaMessage = message;

        // 36008: redirect_uri distinto al del diálogo; 191: URL fuera de los dominios de la app.
        // En los dos casos el code sigue sirviendo y se prueba la variante siguiente.
        const isRedirectMismatch =
          metaError?.error_subcode === 36008 ||
          metaError?.code === 191 ||
          /redirect_uri/i.test(message);

        this.logger.warn(
          `[Meta OAuth] Falló canje (${redirectUri === undefined ? 'sin redirect_uri' : `redirect_uri=${redirectUri || '""'}`}) subcode=${metaError?.error_subcode ?? 'N/A'}: ${message}`,
        );

        if (!isRedirectMismatch) {
          throw new BadRequestException(
            `No se pudo completar la autorización con Meta: ${message}`,
          );
        }
      }
    }

    throw new BadRequestException(
      `No se pudo completar la autorización con Meta: ${primaryMetaMessage}`,
    );
  }

  private async inspectTokenWabas(
    graphUrl: string,
    apiVersion: string,
    appId: string,
    appSecret: string,
    accessToken: string,
  ): Promise<{ wabaIds: string[]; scopes: string[] }> {
    try {
      const response = await firstValueFrom(
        this.httpService.get(`${graphUrl}/${apiVersion}/debug_token`, {
          params: {
            input_token: accessToken,
            access_token: `${appId}|${appSecret}`,
          },
        }),
      );
      const tokenData = response.data?.data ?? {};
      const granularScopes = Array.isArray(tokenData.granular_scopes)
        ? tokenData.granular_scopes
        : [];
      const allScopes: string[] = Array.isArray(tokenData.scopes)
        ? tokenData.scopes.map(String)
        : granularScopes.map((s: any) => String(s?.scope)).filter(Boolean);

      const wabaIds: string[] = Array.from(
        new Set(
          granularScopes
            .filter(
              (s: any) =>
                s?.scope === 'whatsapp_business_management' ||
                s?.scope === 'whatsapp_business_messaging',
            )
            .flatMap((s: any) =>
              Array.isArray(s.target_ids) ? s.target_ids : [],
            )
            .map(String),
        ),
      );

      this.logger.log(
        `[Meta Onboarding] debug_token scopes=[${allScopes.join(',')}] wabaIds=[${wabaIds.join(',')}]`,
      );
      return {
        wabaIds,
        scopes: allScopes,
      };
    } catch (error: any) {
      this.logger.warn(
        `No se pudo resolver WABA ID desde debug_token: ${error?.response?.data?.error?.message || error?.message}`,
      );
      return { wabaIds: [], scopes: [] };
    }
  }

  private async resolveWabaFromBusinesses(
    graphUrl: string,
    apiVersion: string,
    accessToken: string,
  ): Promise<string | null> {
    try {
      const bizRes = await firstValueFrom(
        this.httpService.get(`${graphUrl}/${apiVersion}/me/businesses`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      const businesses = Array.isArray(bizRes.data?.data)
        ? bizRes.data.data
        : [];

      for (const biz of businesses) {
        if (!biz?.id) continue;
        for (const edge of [
          'owned_whatsapp_business_accounts',
          'client_whatsapp_business_accounts',
        ]) {
          try {
            const wabaRes = await firstValueFrom(
              this.httpService.get(
                `${graphUrl}/${apiVersion}/${biz.id}/${edge}`,
                {
                  headers: { Authorization: `Bearer ${accessToken}` },
                },
              ),
            );
            const firstWaba = Array.isArray(wabaRes.data?.data)
              ? wabaRes.data.data[0]
              : null;
            if (firstWaba?.id) {
              this.logger.log(
                `[Meta Onboarding] WABA resuelta vía /${biz.id}/${edge}: ${firstWaba.id}`,
              );
              return String(firstWaba.id);
            }
          } catch {
            // Probar el siguiente edge/empresa
          }
        }
      }
      return null;
    } catch (error: any) {
      this.logger.warn(
        `No se pudieron consultar negocios en /me/businesses: ${error?.response?.data?.error?.message || error?.message}`,
      );
      return null;
    }
  }

  private async subscribeWabaWebhooks(
    graphUrl: string,
    apiVersion: string,
    wabaId: string,
    accessToken: string,
  ): Promise<boolean> {
    try {
      await firstValueFrom(
        this.httpService.post(
          `${graphUrl}/${apiVersion}/${wabaId}/subscribed_apps`,
          {},
          { headers: { Authorization: `Bearer ${accessToken}` } },
        ),
      );
      this.logger.log(`✔ App suscripta a webhooks de WABA ${wabaId}`);
      return true;
    } catch (error: any) {
      this.logger.warn(
        `No se pudo suscribir automáticamente la WABA ${wabaId}: ${error?.response?.data?.error?.message || error?.message}`,
      );
      return false;
    }
  }
}
