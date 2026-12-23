import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { MessageDeliveryStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { OutreachDeliveryFailureService } from '../../accounting-outreach/outreach-delivery-failure.service';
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
    @Inject(forwardRef(() => OutreachDeliveryFailureService))
    private readonly outreachFailures: OutreachDeliveryFailureService,
  ) {}

  async apply(tenantId: string, update: StatusUpdate): Promise<boolean> {
    const message = await this.prisma.message.findFirst({
      where: { tenantId, whatsappMessageId: update.whatsappMessageId },
      select: { id: true, conversationId: true, deliveryStatus: true },
    });
    if (!message) return false;
    if (!shouldApplyStatus(message.deliveryStatus, update.status)) return false;

    // Mensaje de Contadores que Meta no entregó: el motivo queda en "Última ejecución" de Envíos programados
    if (update.status === MessageDeliveryStatus.FAILED) {
      await this.outreachFailures
        .reportFailedDelivery(tenantId, update.whatsappMessageId, update.error)
        .catch((err: Error) =>
          this.logger.error(
            `No se pudo registrar la falla de entrega ${update.whatsappMessageId} en Contadores: ${err.message}`,
          ),
        );
    }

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
