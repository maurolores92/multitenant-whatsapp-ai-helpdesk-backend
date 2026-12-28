import { Injectable, NotFoundException } from '@nestjs/common';
import { MessageDeliveryStatus, SenderType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { MetaCloudApiService } from '../../whatsapp/providers/meta-cloud-api.service';
import { toDeliveryFields } from '../../whatsapp/message-delivery.mapper';
import { TECHNICAL_TICKETS_FILTER } from '../technical-tickets.filter';
import {
  resolvedAtChange,
  statusWithServiceOrder,
} from '../ticket-status.constant';
import { TicketConversationCloserService } from './ticket-conversation-closer.service';

export interface ServiceOrderNoticeRequest {
  tenantId: string;
  ticketId: string;
  serviceOrderNumber: string;
  customMessage?: string;
  actorUserId: string;
}

/** Aviso predeterminado al cliente: corto, solo el número de orden. */
export const buildDefaultNotice = (orderNumber: string) =>
  `Se generó la orden N° ${orderNumber} para la atención técnica de su equipo.`;

/**
 * Vincula el N° de Orden de Servicio del ERP al ticket y se lo envía al cliente por WhatsApp,
 * desde la línea que atendió la conversación, firmado por el operador.
 * El destinatario es el contacto que escribió en el chat, no el cliente del ticket: la IA vincula el
 * ticket al cliente del ERP, cuyo teléfono puede ser otro (sin ventana de 24 h abierta).
 */
@Injectable()
export class ServiceOrderNoticeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly conversationEvents: ConversationEventsPublisher,
    private readonly metaCloudApi: MetaCloudApiService,
    private readonly conversationCloser: TicketConversationCloserService,
  ) {}

  async notify({
    tenantId,
    ticketId,
    serviceOrderNumber,
    customMessage,
    actorUserId,
  }: ServiceOrderNoticeRequest) {
    const ticket = await this.prisma.ticket.findFirst({
      where: { id: ticketId, tenantId, ...TECHNICAL_TICKETS_FILTER },
      include: {
        customer: true,
        equipment: true,
        conversation: {
          select: {
            id: true,
            agentId: true,
            customer: { select: { id: true, name: true, phone: true } },
          },
        },
      },
    });
    if (!ticket) throw new NotFoundException('Ticket de soporte no encontrado');

    const orderNumber = serviceOrderNumber.trim();
    const messageToSend =
      customMessage?.trim() || buildDefaultNotice(orderNumber);

    const nextStatus = statusWithServiceOrder(ticket, orderNumber);
    const updatedTicket = await this.prisma.ticket.update({
      where: { id: ticketId },
      data: {
        serviceOrderNumber: orderNumber,
        // Su primera orden del ERP lo deja Atendida (lo sigue el área física de soporte)
        ...(nextStatus ? { status: nextStatus } : {}),
        ...resolvedAtChange(ticket.status, nextStatus),
      },
      include: {
        customer: true,
        equipment: true,
        assignedTechnician: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
    });

    const deliveryStatus = ticket.conversation
      ? await this.sendToConversation({
          tenantId,
          conversationId: ticket.conversation.id,
          agentId: ticket.conversation.agentId ?? ticket.agentId ?? undefined,
          customer: ticket.conversation.customer,
          actorUserId,
          text: messageToSend,
        })
      : null;

    await this.auditService.log({
      tenantId,
      userId: actorUserId,
      action: 'TICKET_SERVICE_ORDER_NOTIFIED',
      entity: 'Ticket',
      entityId: ticketId,
      payload: {
        serviceOrderNumber: orderNumber,
        conversationId: ticket.conversationId,
        message: messageToSend,
        deliveryStatus,
      },
    });

    // Se cierra después de enviar el aviso, para que el mensaje quede en el chat abierto
    await this.conversationCloser.closeIfNoOpenTickets({
      tenantId,
      conversationId: ticket.conversationId,
      previousStatus: ticket.status,
      nextStatus,
      actorUserId,
    });

    return {
      success: true,
      ticket: updatedTicket,
      messageSent: messageToSend,
      deliveryStatus,
    };
  }

  private async sendToConversation(params: {
    tenantId: string;
    conversationId: string;
    agentId?: string;
    customer: { id: string; name: string; phone: string };
    actorUserId: string;
    text: string;
  }): Promise<MessageDeliveryStatus | null> {
    const { tenantId, conversationId, agentId, customer, actorUserId, text } =
      params;
    const result = await this.metaCloudApi.sendTextMessage({
      tenantId,
      agentId,
      to: customer.phone,
      text,
    });
    const delivery = toDeliveryFields(result);

    const message = await this.prisma.message.create({
      data: {
        tenantId,
        conversationId,
        senderType: SenderType.AGENT,
        senderUserId: actorUserId,
        content: text,
        ...delivery,
      },
      include: { senderUser: { select: { id: true, name: true, role: true } } },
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
        customer: {
          id: customer.id,
          name: customer.name,
          phone: customer.phone,
        },
        message,
      },
    );

    return delivery.deliveryStatus;
  }
}
