import {
  AccountingClient,
  AccountingOptOutOrigin,
  AccountingReplyOrigin,
} from '@prisma/client';
import { Injectable, Logger } from '@nestjs/common';
import { toDeliveryFields } from '../whatsapp/message-delivery.mapper';
import { PrismaService } from '../prisma/prisma.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { AccountingClientOptOutService } from '../accounting-clients/services/accounting-client-opt-out.service';
import { readArgentinaClock } from './argentina-clock';
import { parseOutreachMessages } from './outreach-messages';
import {
  recordOutreachMessage,
  renderOutreachBody,
} from './outreach-conversation.recorder';
import {
  OPT_IN_CONFIRMATION,
  OPT_OUT_CONFIRMATION,
  parseOptOutKeyword,
} from './opt-out-keyword';

interface ReplyParams {
  tenantId: string;
  agentId: string;
  phone: string;
  /** Texto del mensaje del cliente: BAJA / ALTA cambian su suscripción */
  text?: string;
}

/**
 * Respuestas de clientes en la línea de Contadores. No hay conversación con IA:
 * - BAJA / ALTA (solo esa palabra) dan de baja o de alta al cliente y se le confirma.
 * - La primera respuesta del mes marca "Respondió" y corta los envíos programados. Recibe la respuesta
 *   automática (ej. "Muchas gracias por responder.") solo si este mes ya se le envió algún mensaje
 *   programado y no está dado de baja: si escribe sin que le hayamos escrito, no se le contesta.
 *   Las respuestas siguientes solo se registran.
 */
@Injectable()
export class AccountingReplyService {
  private readonly logger = new Logger(AccountingReplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metaCloudApi: MetaCloudApiService,
    private readonly optOutService: AccountingClientOptOutService,
  ) {}

  async handleReply(params: ReplyParams) {
    const { tenantId, agentId, phone } = params;
    const client = await this.prisma.accountingClient.findUnique({
      where: { tenantId_phone: { tenantId, phone } },
    });
    if (!client) return;

    const keyword = parseOptOutKeyword(params.text);
    if (keyword === 'OPT_OUT')
      return this.changeSubscription(params, client, true);
    if (keyword === 'OPT_IN' && client.optedOutAt)
      return this.changeSubscription(params, client, false);

    const now = new Date();
    const monthKey = readArgentinaClock(now).monthKey;
    const isFirstReplyThisCycle =
      !client.hasReplied || client.cycleMonth !== monthKey;
    // Solo se agradece una respuesta a un mensaje programado de este mes
    const receivedOutreachThisCycle =
      client.cycleMonth === monthKey && client.lastOutreachLevel !== null;

    await this.prisma.accountingClient.update({
      where: { id: client.id },
      data: {
        hasReplied: true,
        lastReplyAt: now,
        unansweredCount: 0,
        cycleMonth: monthKey,
        // En qué nivel de la campaña respondió (solo la primera respuesta del ciclo)
        ...(isFirstReplyThisCycle && {
          replyOrigin: AccountingReplyOrigin.WHATSAPP,
          repliedAtLevel:
            client.cycleMonth === monthKey ? client.lastOutreachLevel : null,
        }),
      },
    });
    if (
      !isFirstReplyThisCycle ||
      client.optedOutAt ||
      !receivedOutreachThisCycle
    )
      return;

    const config = await this.prisma.accountingOutreachConfig.findUnique({
      where: { agentId },
    });
    const autoReply = config?.isEnabled
      ? parseOutreachMessages(config.messages).final.body.trim()
      : '';
    if (!autoReply) return;

    await this.sendText(
      params,
      client,
      renderOutreachBody(autoReply, client.name),
    );
    this.logger.log(
      `[Contadores] ${client.name} respondió: respuesta automática enviada`,
    );
  }

  /** Registra la baja o el alta pedida por WhatsApp y se la confirma al cliente (ventana de 24 h abierta). */
  private async changeSubscription(
    params: ReplyParams,
    client: AccountingClient,
    optedOut: boolean,
  ) {
    await this.optOutService.setOptOut({
      tenantId: params.tenantId,
      clientId: client.id,
      optedOut,
      origin: AccountingOptOutOrigin.WHATSAPP,
    });
    await this.sendText(
      params,
      client,
      optedOut ? OPT_OUT_CONFIRMATION : OPT_IN_CONFIRMATION,
    );
    this.logger.log(
      `[Contadores] ${client.name} respondió ${optedOut ? 'BAJA' : 'ALTA'}`,
    );
  }

  /** Envía texto libre al cliente, lo cuenta como mensaje del sistema y lo deja en su chat. */
  private async sendText(
    params: ReplyParams,
    client: AccountingClient,
    text: string,
  ) {
    const { tenantId, agentId, phone } = params;
    const sent = await this.metaCloudApi.sendTextMessage({
      tenantId,
      agentId,
      to: phone,
      text,
    });
    await this.prisma.accountingClient.update({
      where: { id: client.id },
      data: { aiMessageCount: { increment: 1 }, lastAiMessageAt: new Date() },
    });
    await recordOutreachMessage(this.prisma, {
      tenantId,
      agentId,
      phone,
      contactName: client.name,
      content: text,
      delivery: toDeliveryFields(sent),
    });
  }
}
