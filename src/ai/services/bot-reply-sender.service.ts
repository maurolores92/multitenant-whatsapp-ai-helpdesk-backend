import { Injectable } from '@nestjs/common';
import { Message, SenderType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { MetaCloudApiService } from '../../whatsapp/providers/meta-cloud-api.service';
import type { SendMessageResult } from '../../whatsapp/interfaces/whatsapp-provider.interface';
import { canSendAiReply } from '../ai-reply.policy';
import { toDeliveryFields } from '../../whatsapp/message-delivery.mapper';

/** Tres intentos en total. */
const RETRY_DELAYS_MS = [2_000, 4_000];

export interface BotReplyRequest {
  tenantId: string;
  agentId?: string;
  conversationId: string;
  customer: { id: string; name: string; phone: string };
  text: string;
}

/**
 * Envía por WhatsApp la respuesta de la IA, la guarda con su id y estado de entrega de Meta
 * (para los tildes de lectura) y la publica en vivo a los operadores del módulo.
 */
@Injectable()
export class BotReplySenderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metaCloudApi: MetaCloudApiService,
    private readonly conversationEvents: ConversationEventsPublisher,
  ) {}

  async send({
    tenantId,
    agentId,
    conversationId,
    customer,
    text,
  }: BotReplyRequest): Promise<Message> {
    const result = await this.sendWithRetries(conversationId, {
      tenantId,
      agentId,
      to: customer.phone,
      text,
    });

    const botMessage = await this.prisma.message.create({
      data: {
        tenantId,
        conversationId,
        senderType: SenderType.BOT,
        content: text,
        ...toDeliveryFields(result),
      },
    });

    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: new Date() },
    });

    await this.conversationEvents.emit(
      tenantId,
      conversationId,
      'chat:new_message',
      {
        conversationId,
        customer,
        message: botMessage,
      },
    );

    return botMessage;
  }

  /** Reintenta solo las fallas pasajeras, y mientras un operador no tome el chat. */
  private async sendWithRetries(
    conversationId: string,
    message: { tenantId: string; agentId?: string; to: string; text: string },
  ): Promise<SendMessageResult> {
    let result = await this.metaCloudApi.sendTextMessage(message);
    for (const delayMs of RETRY_DELAYS_MS) {
      if (result.failureKind !== 'TRANSIENT') break;

      await new Promise((resolve) => setTimeout(resolve, delayMs));
      const conversation = await this.prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { status: true },
      });
      if (!canSendAiReply(conversation?.status)) break;

      result = await this.metaCloudApi.sendTextMessage(message);
    }
    return result;
  }
}
