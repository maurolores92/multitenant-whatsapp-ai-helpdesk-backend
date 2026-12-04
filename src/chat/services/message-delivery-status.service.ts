import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import {
  StatusUpdate,
  shouldApplyStatus,
} from '../../whatsapp/message-delivery.mapper';

/**
 * Aplica los estados de entrega que informa Meta (enviado, entregado, leído, fallido) a los mensajes
 * salientes y avisa en vivo a los operadores del módulo para actualizar los tildes del chat.
 */
@Injectable()
export class MessageDeliveryStatusService {
  private readonly logger = new Logger(MessageDeliveryStatusService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly conversationEvents: ConversationEventsPublisher,
  ) {}

  async apply(tenantId: string, update: StatusUpdate): Promise<boolean> {
    const message = await this.prisma.message.findFirst({
      where: { tenantId, whatsappMessageId: update.whatsappMessageId },
      select: { id: true, conversationId: true, deliveryStatus: true },
    });
    if (!message) return false;
    if (!shouldApplyStatus(message.deliveryStatus, update.status)) return false;

    await this.prisma.message.update({
      where: { id: message.id },
      data: { deliveryStatus: update.status, deliveryError: update.error },
    });

    await this.conversationEvents.emit(
      tenantId,
      message.conversationId,
      'chat:message_status',
      {
        conversationId: message.conversationId,
        messageId: message.id,
        deliveryStatus: update.status,
        deliveryError: update.error,
      },
    );

    if (update.error) {
      this.logger.warn(
        `[WhatsApp] Mensaje ${message.id} no entregado: ${update.error}`,
      );
    }

    return true;
  }
}
