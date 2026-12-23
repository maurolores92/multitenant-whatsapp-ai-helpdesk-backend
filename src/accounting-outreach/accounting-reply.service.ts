import {
  AccountingClient,
  AccountingCounterSource,
  AccountingOptOutOrigin,
  AccountingReplyOrigin,
} from '@prisma/client';
import { Injectable, Logger } from '@nestjs/common';
import { toDeliveryFields } from '../whatsapp/message-delivery.mapper';
import { PrismaService } from '../prisma/prisma.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { AccountingClientOptOutService } from '../accounting-clients/services/accounting-client-opt-out.service';
import { AccountingCounterService } from '../accounting-clients/services/accounting-counter.service';
import { formatCounterValues } from './counter-reading.parser';
import { classifyAccountingReply } from './reply-kind.classifier';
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
  /** Tipo del adjunto (image/jpeg, application/pdf...): una foto o un archivo queda para revisar */
  mediaType?: string;
}

/**
 * Respuestas de clientes en la línea de Contadores. No hay conversación con IA:
 * - BAJA / ALTA (solo esa palabra) dan de baja o de alta al cliente y se le confirma.
 * - Si el mensaje trae el contador (números de 3 a 9 cifras, puede mandar varios: uno por máquina),
 *   se guarda, no se le escribe más en el mes y se le confirma el número (salvo que esté dado de baja).
 * - Si manda una foto o un archivo, queda "Foto por revisar" hasta que un operador cargue el contador.
 * - Si responde sin el contador (o con foto), se marca "Respondió" y no se le contesta: ese día no
 *   recibe más mensajes programados y al día siguiente se le vuelve a escribir.
 */
@Injectable()
export class AccountingReplyService {
  private readonly logger = new Logger(AccountingReplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metaCloudApi: MetaCloudApiService,
    private readonly optOutService: AccountingClientOptOutService,
    private readonly counterService: AccountingCounterService,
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
    const reply = classifyAccountingReply(params.text, params.mediaType);

    await this.prisma.accountingClient.update({
      where: { id: client.id },
      data: {
        hasReplied: true,
        lastReplyAt: now,
        unansweredCount: 0,
        cycleMonth: monthKey,
        ...(reply.kind === 'MEDIA' && { pendingMediaAt: now }),
        // En qué nivel de la campaña respondió (solo la primera respuesta del ciclo)
        ...(isFirstReplyThisCycle && {
          replyOrigin: AccountingReplyOrigin.WHATSAPP,
          repliedAtLevel:
            client.cycleMonth === monthKey ? client.lastOutreachLevel : null,
        }),
      },
    });

    if (reply.kind !== 'COUNTER') return;
    const { counters } = reply;

    await this.counterService.addCounters({
      tenantId,
      clientId: client.id,
      values: counters,
      source: AccountingCounterSource.WHATSAPP,
    });
    this.logger.log(
      `[Contadores] ${client.name} mandó el contador: ${counters.join(', ')}`,
    );
    if (client.optedOutAt) return;

    const config = await this.prisma.accountingOutreachConfig.findUnique({
      where: { agentId },
    });
    const confirmation = config?.isEnabled
      ? parseOutreachMessages(config.messages).final.body.trim()
      : '';
    if (!confirmation) return;

    await this.sendText(
      params,
      client,
      renderOutreachBody(confirmation, client.name).replace(
        /\{\{contador\}\}/g,
        formatCounterValues(counters),
      ),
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
