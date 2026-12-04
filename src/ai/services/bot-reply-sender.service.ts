import { Injectable } from '@nestjs/common';
import { Message, SenderType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { MetaCloudApiService } from '../../whatsapp/providers/meta-cloud-api.service';
import { toDeliveryFields } from '../../whatsapp/message-delivery.mapper';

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
    const result = await this.metaCloudApi.sendTextMessage({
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
}
