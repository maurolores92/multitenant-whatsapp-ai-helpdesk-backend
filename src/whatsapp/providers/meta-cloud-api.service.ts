import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';
import {
  IWhatsAppProvider,
  SendMessageResult,
} from '../interfaces/whatsapp-provider.interface';
import { classifySendFailure } from '../send-failure.policy';
import {
  SANDBOX_NOT_ALLOWED_ERROR_CODE,
  toSandboxAllowedListPhone,
} from './sandbox-argentina-phone';

/** Plantilla tal como la devuelve Meta en GET /{waba-id}/message_templates. */
export interface MetaMessageTemplate {
  name: string;
  language: string;
  status: string;
  category?: string;
  parameter_format?: 'POSITIONAL' | 'NAMED';
  components?: Array<{
    type: string;
    format?: string;
    text?: string;
    buttons?: Array<{ type: string; text?: string; url?: string }>;
  }>;
}

interface MetaTemplatesPage {
  data?: MetaMessageTemplate[];
  paging?: { next?: string };
}

@Injectable()
export class MetaCloudApiService implements IWhatsAppProvider {
  private readonly logger = new Logger(MetaCloudApiService.name);
  private readonly graphUrl: string;
  private readonly apiVersion: string;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.graphUrl = this.configService.get<string>(
      'META_GRAPH_URL',
      'https://graph.facebook.com',
    );
    this.apiVersion = this.configService.get<string>(
      'META_API_VERSION',
      'v27.0',
    );
  }

  /**
   * Resuelve credenciales Meta Cloud API priorizando el WhatsAppAgent específico.
   */
  private async resolveCredentials(tenantId: string, agentId?: string) {
    const [agent, tenant] = await Promise.all([
      agentId
        ? this.prisma.whatsAppAgent.findFirst({
            where: { id: agentId, tenantId },
            select: {
              whatsappPhoneNumberId: true,
              whatsappWabaId: true,
              whatsappAccessToken: true,
            },
          })
        : Promise.resolve(null),
      this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: {
          whatsappPhoneNumberId: true,
          whatsappWabaId: true,
          whatsappAccessToken: true,
        },
      }),
    ]);

    return {
      phoneNumberId:
        agent?.whatsappPhoneNumberId ||
        tenant?.whatsappPhoneNumberId ||
        this.configService.get<string>('META_DEFAULT_PHONE_NUMBER_ID'),
      wabaId:
        agent?.whatsappWabaId ||
        tenant?.whatsappWabaId ||
        this.configService.get<string>('META_DEFAULT_WABA_ID'),
      accessToken:
        agent?.whatsappAccessToken ||
        tenant?.whatsappAccessToken ||
        this.configService.get<string>('META_DEFAULT_ACCESS_TOKEN'),
    };
  }

  /**
   * Descarga un archivo multimedia (ej. foto enviada por el cliente) desde Meta Graph API.
   */
  async downloadMedia(params: {
    tenantId: string;
    agentId?: string;
    mediaId: string;
    fallbackMimeType?: string;
  }): Promise<{ base64: string; mimeType: string; dataUrl: string } | null> {
    const {
      tenantId,
      agentId,
      mediaId,
      fallbackMimeType = 'image/jpeg',
    } = params;
    const { accessToken } = await this.resolveCredentials(tenantId, agentId);

    if (!accessToken || !mediaId) {
      return null;
    }

    try {
      const metaUrl = `${this.graphUrl}/${this.apiVersion}/${mediaId}`;
      const infoRes = await firstValueFrom(
        this.httpService.get(metaUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );

      const downloadUrl = infoRes.data?.url;
      const mimeType = infoRes.data?.mime_type || fallbackMimeType;
      if (!downloadUrl) {
        return null;
      }

      const fileRes = await firstValueFrom(
        this.httpService.get(downloadUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
          responseType: 'arraybuffer',
        }),
      );

      const buffer = Buffer.from(fileRes.data);
      const maxBytes = 5 * 1024 * 1024;
      if (buffer.length > maxBytes) {
        this.logger.warn(
          `[Meta Media] Imagen ${mediaId} excede 5MB (${buffer.length} bytes); omitida para almacenamiento.`,
        );
        return null;
      }

      const base64 = buffer.toString('base64');
      return {
        base64,
        mimeType,
        dataUrl: `data:${mimeType};base64,${base64}`,
      };
    } catch (error: any) {
      const metaError = error.response?.data?.error?.message || error.message;
      this.logger.warn(
        `[Meta Media] No se pudo descargar mediaId=${mediaId}: ${metaError}`,
      );
      return null;
    }
  }

  /**
   * Envía un mensaje de texto oficial vía Meta Cloud API usando las credenciales del agente o empresa
   */
  async sendTextMessage(params: {
    tenantId: string;
    agentId?: string;
    to: string;
    text: string;
  }): Promise<SendMessageResult> {
    const { tenantId, agentId, to, text } = params;
    const { phoneNumberId, accessToken } = await this.resolveCredentials(
      tenantId,
      agentId,
    );

    if (!phoneNumberId || !accessToken) {
      this.logger.warn(
        `[Meta Cloud API] WhatsApp no configurado aún para tenant ${tenantId}. Operando en modo interno/simulado (mensaje persistido en CRM).`,
      );
      return {
        whatsappMessageId: `sim_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        status: 'SIMULATED',
      };
    }

    // Normalizar número telefónico (quitar signos +, espacios y guiones)
    const normalizedPhone = to.replace(/\D/g, '');

    const endpoint = `${this.graphUrl}/${this.apiVersion}/${phoneNumberId}/messages`;

    try {
      this.logger.log(
        `[Meta Cloud API] Enviando mensaje a ${normalizedPhone}...`,
      );

      const messageId = await this.postTextWithSandboxFallback(
        endpoint,
        accessToken,
        normalizedPhone,
        text,
      );

      this.logger.log(
        `[Meta Cloud API] Mensaje enviado con éxito. WAMID: ${messageId}`,
      );

      return {
        whatsappMessageId: messageId,
        status: 'SENT',
      };
    } catch (error) {
      const metaError = error.response?.data?.error?.message || error.message;
      this.logger.warn(
        `[Meta Cloud API] Mensaje a ${normalizedPhone} no enviado: ${metaError}`,
      );

      const failureKind = classifySendFailure(error);
      return {
        status: 'FAILED',
        failureKind,
        error:
          failureKind === 'UNCERTAIN'
            ? `WhatsApp no confirmó el envío, puede que el cliente lo haya recibido (${metaError})`
            : String(metaError),
      };
    }
  }

  private async postText(
    endpoint: string,
    accessToken: string,
    to: string,
    text: string,
  ): Promise<string> {
    const body = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { preview_url: false, body: text },
    };
    const response = await firstValueFrom(
      this.httpService.post(endpoint, body, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      }),
    );
    return response.data?.messages?.[0]?.id || `meta_${Date.now()}`;
  }

  // PARCHE TEMPORAL (videos de App Review): reintenta con el formato de la lista permitida del
  // número de prueba de Meta. Quitar junto con sandbox-argentina-phone.ts después de grabar.
  private async postTextWithSandboxFallback(
    endpoint: string,
    accessToken: string,
    to: string,
    text: string,
  ): Promise<string> {
    try {
      return await this.postText(endpoint, accessToken, to, text);
    } catch (error) {
      const sandboxPhone = toSandboxAllowedListPhone(to);
      const notAllowed =
        error.response?.data?.error?.code === SANDBOX_NOT_ALLOWED_ERROR_CODE;
      if (!notAllowed || !sandboxPhone) throw error;

      this.logger.warn(
        `[Meta Cloud API] ${to} fuera de la lista permitida; reintentando como ${sandboxPhone}.`,
      );
      return this.postText(endpoint, accessToken, sandboxPhone, text);
    }
  }

  /**
   * Envía una plantilla aprobada por Meta (obligatoria para iniciar conversaciones o escribir fuera de la
   * ventana de 24 h). A diferencia de sendTextMessage, informa el fallo real para no contarlo como enviado.
   */
  async sendTemplateMessage(params: {
    tenantId: string;
    agentId?: string;
    to: string;
    templateName: string;
    languageCode: string;
    bodyParameters?: string[];
  }): Promise<
    { ok: true; whatsappMessageId: string } | { ok: false; error: string }
  > {
    const {
      tenantId,
      agentId,
      to,
      templateName,
      languageCode,
      bodyParameters = [],
    } = params;
    const { phoneNumberId, accessToken } = await this.resolveCredentials(
      tenantId,
      agentId,
    );
    if (!phoneNumberId || !accessToken) {
      return {
        ok: false,
        error: 'La línea de WhatsApp del módulo no está configurada',
      };
    }

    const body = {
      messaging_product: 'whatsapp',
      to: to.replace(/\D/g, ''),
      type: 'template',
      template: {
        name: templateName,
        language: { code: languageCode },
        ...(bodyParameters.length > 0
          ? {
              components: [
                {
                  type: 'body',
                  parameters: bodyParameters.map((text) => ({
                    type: 'text',
                    text,
                  })),
                },
              ],
            }
          : {}),
      },
    };

    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.graphUrl}/${this.apiVersion}/${phoneNumberId}/messages`,
          body,
          {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
          },
        ),
      );
      return {
        ok: true,
        whatsappMessageId:
          response.data?.messages?.[0]?.id || `meta_${Date.now()}`,
      };
    } catch (error) {
      const metaError = error.response?.data?.error?.message || error.message;
      this.logger.warn(
        `[Meta Cloud API] Plantilla '${templateName}' no enviada a ${to}: ${metaError}`,
      );
      return { ok: false, error: String(metaError) };
    }
  }

  /**
   * Lista las plantillas de mensaje de la cuenta de WhatsApp Business (WABA) de la línea, tal como están en
   * WhatsApp Manager (todas las páginas). Lanza BadRequestException con un mensaje legible si no se puede.
   */
  async listMessageTemplates(params: {
    tenantId: string;
    agentId?: string;
  }): Promise<MetaMessageTemplate[]> {
    const { wabaId, accessToken } = await this.resolveCredentials(
      params.tenantId,
      params.agentId,
    );
    if (!wabaId || !accessToken) {
      throw new BadRequestException(
        'La línea de WhatsApp no tiene cargado el ID de la cuenta de WhatsApp Business (WABA) o el token de Meta',
      );
    }

    const fields = 'name,language,status,category,parameter_format,components';
    let url: string | undefined =
      `${this.graphUrl}/${this.apiVersion}/${wabaId}/message_templates?fields=${fields}&limit=100`;
    const templates: MetaMessageTemplate[] = [];
    try {
      // Tope de páginas por seguridad: 20 × 100 plantillas
      for (let page = 0; url && page < 20; page += 1) {
        const response = await firstValueFrom(
          this.httpService.get<MetaTemplatesPage>(url, {
            headers: { Authorization: `Bearer ${accessToken}` },
          }),
        );
        templates.push(...(response.data?.data ?? []));
        url = response.data?.paging?.next;
      }
      return templates;
    } catch (error) {
      const metaError = error.response?.data?.error?.message || error.message;
      this.logger.warn(
        `[Meta Cloud API] No se pudieron leer las plantillas de la WABA ${wabaId}: ${metaError}`,
      );
      throw new BadRequestException(
        `Meta no devolvió las plantillas: ${metaError}`,
      );
    }
  }
}
