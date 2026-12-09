import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

export interface EmbeddedSignupConfigResponse {
  appId: string;
  configId: string;
  apiVersion: string;
  isSecretConfigured: boolean;
}

export interface EmbeddedSignupOnboardingResult {
  accessToken: string;
  wabaId: string | null;
  phoneNumberId: string | null;
  displayPhoneNumber: string | null;
  webhookSubscribed: boolean;
}

/**
 * Orquesta el flujo servidor-a-servidor de Meta Embedded Signup (Coexistencia):
 * canjea el `code` OAuth por un token de acceso, resuelve el Phone Number ID / número visible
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
      apiVersion: this.configService.get<string>('META_API_VERSION', 'v21.0'),
      isSecretConfigured: Boolean(
        this.configService.get<string>('META_APP_SECRET', '').trim(),
      ),
    };
  }

  async completeOnboarding(params: {
    code: string;
    wabaId?: string;
    phoneNumberId?: string;
    redirectUriCandidates?: string[];
  }): Promise<EmbeddedSignupOnboardingResult> {
    const graphUrl = this.configService.get<string>(
      'META_GRAPH_URL',
      'https://graph.facebook.com',
    );
    const apiVersion = this.configService.get<string>(
      'META_API_VERSION',
      'v21.0',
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
      redirectUriCandidates: params.redirectUriCandidates,
    });

    const wabaId = params.wabaId?.trim() || null;
    let phoneNumberId = params.phoneNumberId?.trim() || null;
    let displayPhoneNumber: string | null = null;

    if (wabaId && !phoneNumberId) {
      const firstPhone = await this.fetchFirstWabaPhone(
        graphUrl,
        apiVersion,
        wabaId,
        accessToken,
      );
      phoneNumberId = firstPhone?.id ?? null;
      displayPhoneNumber = firstPhone?.displayPhoneNumber ?? null;
    } else if (phoneNumberId) {
      displayPhoneNumber = await this.fetchDisplayPhoneNumber(
        graphUrl,
        apiVersion,
        phoneNumberId,
        accessToken,
      );
    }

    if (!phoneNumberId) {
      throw new BadRequestException(
        'Meta no devolvió un Phone Number ID para esta vinculación. Verificá haber seleccionado el número en la ventana de WhatsApp.',
      );
    }

    const webhookSubscribed = wabaId
      ? await this.subscribeWabaWebhooks(graphUrl, apiVersion, wabaId, accessToken)
      : false;

    return {
      accessToken,
      wabaId,
      phoneNumberId,
      displayPhoneNumber,
      webhookSubscribed,
    };
  }

  private async exchangeCodeForToken(params: {
    graphUrl: string;
    apiVersion: string;
    appId: string;
    appSecret: string;
    code: string;
    redirectUriCandidates?: string[];
  }): Promise<string> {
    const {
      graphUrl,
      apiVersion,
      appId,
      appSecret,
      code,
      redirectUriCandidates = [],
    } = params;

    // Primero sin redirect_uri (estándar oficial de FB.login), luego "" y las URLs de origen si Meta exige coincidencia
    const attempts: Array<string | undefined> = [
      undefined,
      '',
      ...Array.from(
        new Set(redirectUriCandidates.map((u) => u.trim()).filter(Boolean)),
      ),
    ];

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

        const isRedirectMismatch =
          metaError?.error_subcode === 36008 || /redirect_uri/i.test(message);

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

  private async fetchFirstWabaPhone(
    graphUrl: string,
    apiVersion: string,
    wabaId: string,
    accessToken: string,
  ): Promise<{ id: string; displayPhoneNumber: string | null } | null> {
    try {
      const response = await firstValueFrom(
        this.httpService.get(`${graphUrl}/${apiVersion}/${wabaId}/phone_numbers`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      const first = Array.isArray(response.data?.data)
        ? response.data.data[0]
        : null;
      if (!first?.id) return null;
      return {
        id: String(first.id),
        displayPhoneNumber: first.display_phone_number
          ? String(first.display_phone_number)
          : null,
      };
    } catch (error: any) {
      this.logger.warn(
        `No se pudieron consultar los números de la WABA ${wabaId}: ${error?.response?.data?.error?.message || error?.message}`,
      );
      return null;
    }
  }

  private async fetchDisplayPhoneNumber(
    graphUrl: string,
    apiVersion: string,
    phoneNumberId: string,
    accessToken: string,
  ): Promise<string | null> {
    try {
      const response = await firstValueFrom(
        this.httpService.get(`${graphUrl}/${apiVersion}/${phoneNumberId}`, {
          params: { fields: 'display_phone_number,verified_name' },
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      return response.data?.display_phone_number
        ? String(response.data.display_phone_number)
        : null;
    } catch (error: any) {
      this.logger.warn(
        `No se pudo leer display_phone_number de ${phoneNumberId}: ${error?.response?.data?.error?.message || error?.message}`,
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
