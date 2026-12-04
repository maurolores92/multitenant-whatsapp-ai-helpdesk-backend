import { AccountingReplyOrigin } from '@prisma/client';
import { Injectable, Logger } from '@nestjs/common';
import { toDeliveryFields } from '../whatsapp/message-delivery.mapper';
import { PrismaService } from '../prisma/prisma.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { readArgentinaClock } from './argentina-clock';
import { parseOutreachMessages } from './outreach-messages';
import {
  recordOutreachMessage,
  renderOutreachBody,
} from './outreach-conversation.recorder';

/**
 * Respuestas de clientes en la línea de Contadores. No hay conversación con IA:
 * la primera respuesta del mes marca "Respondió" y recibe el mensaje final; las siguientes solo se registran.
 */
@Injectable()
export class AccountingReplyService {
  private readonly logger = new Logger(AccountingReplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metaCloudApi: MetaCloudApiService,
  ) {}

  async handleReply(params: {
    tenantId: string;
    agentId: string;
    phone: string;
  }) {
    const { tenantId, agentId, phone } = params;
    const client = await this.prisma.accountingClient.findUnique({
      where: { tenantId_phone: { tenantId, phone } },
    });
    if (!client) return;

    const now = new Date();
    const monthKey = readArgentinaClock(now).monthKey;
    const isFirstReplyThisCycle =
      !client.hasReplied || client.cycleMonth !== monthKey;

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
    if (!isFirstReplyThisCycle) return;

    const config = await this.prisma.accountingOutreachConfig.findUnique({
      where: { agentId },
    });
    const finalBody = config?.isEnabled
      ? parseOutreachMessages(config.messages).final.body.trim()
      : '';
    if (!finalBody) return;

    const text = renderOutreachBody(finalBody, client.name);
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
    this.logger.log(
      `[Contadores] ${client.name} respondió: mensaje final enviado`,
    );
  }
}
