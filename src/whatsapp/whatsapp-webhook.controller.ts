import {
  Controller,
  Get,
  Post,
  Query,
  Body,
  Res,
  HttpStatus,
  Logger,
  ForbiddenException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AgentArea } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { ChatService } from '../chat/chat.service';
import { MetaCloudApiService } from './providers/meta-cloud-api.service';
import {
  MappedInboundMessage,
  mapEchoMessage,
  mapInboundMessage,
} from './inbound-message.mapper';
import { parseStatusUpdate } from './message-delivery.mapper';
import { MessageDeliveryStatusService } from '../chat/services/message-delivery-status.service';
import { MetaWebhookSignatureGuard } from './guards/meta-webhook-signature.guard';
import { matchesVerifyToken } from './meta-webhook-security';
import { WebhookLineResolver } from './services/webhook-line.resolver';
import type {
  MetaWebhookChangeValue,
  MetaWebhookPayload,
} from './interfaces/meta-webhook-payload.interface';

const MISSING_FILE_NOTE =
  '(archivo no disponible: supera los 5 MB o no se pudo descargar)';

@Controller('whatsapp/webhook')
export class WhatsAppWebhookController {
  private readonly logger = new Logger(WhatsAppWebhookController.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly lineResolver: WebhookLineResolver,
    private readonly chatService: ChatService,
    private readonly metaCloudApiService: MetaCloudApiService,
    private readonly deliveryStatus: MessageDeliveryStatusService,
  ) {}

  /**
   * Endpoint de Verificación oficial requerido por Meta Graph API
   * GET /api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=xxx&hub.challenge=yyy
   */
  @Get()
  verifyWebhook(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() res: Response,
  ) {
    const expectedToken = this.configService
      .get<string>('META_WEBHOOK_VERIFY_TOKEN', '')
      .trim();

    if (!expectedToken) {
      this.logger.error(
        'META_WEBHOOK_VERIFY_TOKEN no está configurado: no se puede verificar el webhook de Meta.',
      );
      throw new ForbiddenException('Verificación de webhook no configurada');
    }

    if (matchesVerifyToken(mode, token, expectedToken)) {
      this.logger.log('✔ Handshake de verificación de Meta Webhook exitoso.');
      return res.status(HttpStatus.OK).send(challenge);
    }

    this.logger.warn(
      'Intento de verificación de webhook rechazado: token incorrecto.',
    );
    throw new ForbiddenException(
      'Verificación de webhook fallida: token no coincide',
    );
  }

  /**
   * Endpoint receptor de mensajes y eventos de Meta WhatsApp Business Cloud API.
   * Solo acepta avisos firmados por Meta (X-Hub-Signature-256).
   * POST /api/whatsapp/webhook
   */
  @Post()
  @UseGuards(MetaWebhookSignatureGuard)
  async handleWebhookEvent(
    @Body() body: MetaWebhookPayload,
    @Res() res: Response,
  ) {
    try {
      if (body?.object !== 'whatsapp_business_account') {
        return res.status(HttpStatus.OK).send('EVENT_RECEIVED');
      }

      let failedMessages = 0;
      for (const entry of body.entry ?? []) {
        for (const change of entry.changes ?? []) {
          failedMessages += await this.processChange(change.value);
        }
      }
      if (failedMessages > 0) return this.askMetaToRetry(res);

      return res.status(HttpStatus.OK).send('EVENT_RECEIVED');
    } catch (error) {
      const err = error as Error;
      this.logger.error(
        `Error procesando webhook de Meta: ${err.message}`,
        err.stack,
      );
      return this.askMetaToRetry(res);
    }
  }

  /**
   * Algún mensaje no se pudo guardar: con un error, Meta reenvía el aviso (con esperas cada vez mayores). Los
   * mensajes que sí se guardaron se descartan por su id, así que no se duplican.
   */
  private askMetaToRetry(res: Response) {
    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).send('RETRY');
  }

  /** Ejecuta el guardado de un mensaje sin frenar a los demás. Devuelve 1 si falló. */
  private async countFailure(
    messageId: string | undefined,
    save: () => Promise<unknown>,
  ): Promise<0 | 1> {
    try {
      await save();
      return 0;
    } catch (error) {
      const err = error as Error;
      this.logger.error(
        `No se pudo guardar el mensaje ${messageId}: ${err.message}`,
        err.stack,
      );
      return 1;
    }
  }

  /** Devuelve cuántos mensajes no se pudieron guardar. */
  private async processChange(
    value: MetaWebhookChangeValue | undefined,
  ): Promise<number> {
    if (!value || value.messaging_product !== 'whatsapp') return 0;

    const phoneNumberId = value.metadata?.phone_number_id;
    if (!phoneNumberId) return 0;

    // 1. Identificar la línea (agente) y su empresa; un número no registrado se descarta
    const line = await this.lineResolver.resolve(phoneNumberId);
    if (!line) return 0;

    let failedMessages = 0;

    const tenantId = line.tenant.id;
    const agentId = line.agent?.id;
    const contacts = value.contacts ?? [];
    const contactName = (phone: string) =>
      contacts.find((contact) => contact.wa_id === phone)?.profile?.name;

    // 2. Estados de entrega de nuestros mensajes (enviado / entregado / leído / fallido)
    for (const rawStatus of value.statuses ?? []) {
      const update = parseStatusUpdate(rawStatus);
      if (!update) continue;
      await this.deliveryStatus
        .apply(tenantId, update)
        .catch((err: Error) =>
          this.logger.error(
            `No se pudo aplicar el estado de entrega: ${err.message}`,
          ),
        );
    }

    // 3. Mensajes entrantes (qué tipos se aceptan depende del módulo, ver inbound-message.mapper)
    for (const msg of value.messages ?? []) {
      const fromPhone = msg.from;
      if (!fromPhone || !msg.id) continue;

      const mapped = mapInboundMessage(msg, line.agent?.area);
      if (!mapped) {
        this.logger.log(
          `Mensaje de tipo no soportado por ahora (${msg.type}) de ${fromPhone}`,
        );
        continue;
      }

      const whatsappMessageId = msg.id;
      failedMessages += await this.countFailure(whatsappMessageId, async () =>
        this.chatService.handleIncomingCustomerMessage({
          tenantId,
          agentId,
          fromPhone,
          customerName: contactName(fromPhone),
          text: mapped.text,
          whatsappMessageId,
          ...(mapped.expectsReply === false ? { expectsReply: false } : {}),
          ...(await this.resolveMediaFields(
            tenantId,
            agentId,
            mapped,
            line.agent?.area,
          )),
        }),
      );
    }

    // 4. Coexistencia (`smb_message_echoes`): mensajes enviados manualmente desde WhatsApp Business App
    for (const echo of value.message_echoes ?? []) {
      const toPhone = echo.to;
      if (!toPhone) continue;

      if (echo.type === 'unsupported') {
        this.logger.debug(
          `Eco unsupported ignorado (${echo.id || 'sin-id'}) hacia ${toPhone}`,
        );
        continue;
      }

      const mapped = mapEchoMessage(echo);
      if (!mapped) {
        this.logger.log(
          `Eco de tipo no soportado (${echo.type}) hacia ${toPhone}`,
        );
        continue;
      }

      failedMessages += await this.countFailure(echo.id, async () =>
        this.chatService.handleOutgoingEchoMessage({
          tenantId,
          agentId,
          toPhone,
          customerName: contactName(toPhone),
          text: mapped.text,
          whatsappMessageId: echo.id,
          ...(await this.resolveMediaFields(
            tenantId,
            agentId,
            mapped,
            line.agent?.area,
          )),
        }),
      );
    }

    return failedMessages;
  }

  private async resolveMediaFields(
    tenantId: string,
    agentId: string | undefined,
    mapped: MappedInboundMessage,
    area?: AgentArea | null,
  ): Promise<{ text?: string; mediaUrl?: string; mediaType?: string }> {
    if (!mapped.media) return {};

    const downloaded = await this.metaCloudApiService.downloadMedia({
      tenantId,
      agentId,
      mediaId: mapped.media.id,
      fallbackMimeType: mapped.media.fallbackMimeType,
    });

    // Contadores interpreta el texto del mensaje: ahí no se le agrega la aclaración
    const isMissing = !downloaded && area !== AgentArea.ACCOUNTING;

    return {
      ...(isMissing ? { text: `${mapped.text} ${MISSING_FILE_NOTE}` } : {}),
      mediaUrl: downloaded?.dataUrl,
      mediaType: downloaded?.mimeType || mapped.media.fallbackMimeType,
    };
  }
}
