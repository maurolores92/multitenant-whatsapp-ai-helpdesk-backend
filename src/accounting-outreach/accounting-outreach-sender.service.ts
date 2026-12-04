import { Injectable } from '@nestjs/common';
import { AccountingClient } from '@prisma/client';
import { toDeliveryFields } from '../whatsapp/message-delivery.mapper';
import { PrismaService } from '../prisma/prisma.service';
import { MetaCloudApiService } from '../whatsapp/providers/meta-cloud-api.service';
import { OutreachTemplateMessage } from './outreach-messages';
import {
  recordOutreachMessage,
  renderOutreachBody,
} from './outreach-conversation.recorder';

export type OutreachSendResult = { ok: true } | { ok: false; error: string };

/**
 * Envía una plantilla programada (nivel 0 = inicial, N = insistencia N) y actualiza el seguimiento del cliente.
 * Si Meta rechaza el envío, no se cuenta como enviado.
 */
@Injectable()
export class AccountingOutreachSenderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metaCloudApi: MetaCloudApiService,
  ) {}

  async sendTemplate(
    target: { tenantId: string; agentId: string },
    client: Pick<AccountingClient, 'id' | 'name' | 'phone'>,
    message: OutreachTemplateMessage,
    level: number,
  ): Promise<OutreachSendResult> {
    const result = await this.metaCloudApi.sendTemplateMessage({
      ...target,
      to: client.phone,
      templateName: message.templateName,
      languageCode: message.languageCode,
      bodyParameters: message.body.includes('{{1}}') ? [client.name] : [],
    });
    if (!result.ok) return result;

    await this.prisma.accountingClient.update({
      where: { id: client.id },
      data: {
        aiMessageCount: { increment: 1 },
        unansweredCount: { increment: 1 },
        lastAiMessageAt: new Date(),
        lastOutreachLevel: level,
      },
    });
    await recordOutreachMessage(this.prisma, {
      ...target,
      phone: client.phone,
      contactName: client.name,
      content: renderOutreachBody(
        message.body || `[Plantilla ${message.templateName}]`,
        client.name,
      ),
      delivery: toDeliveryFields({ status: 'SENT', whatsappMessageId: result.whatsappMessageId }),
    });
    return { ok: true };
  }
}
