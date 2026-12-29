import { Injectable } from '@nestjs/common';
import { ConversationStatus, TicketStatus } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { PrismaService } from '../../prisma/prisma.service';
import { closeHandoffs } from '../../chat/conversation-handoff.recorder';
import { CLOSED_TICKET_STATUSES } from '../ticket-status.constant';

/**
 * Cierra el chat cuando se resuelve o cancela su último ticket abierto: si el cliente vuelve a escribir empieza una
 * conversación nueva con la IA. No lo cierra si hay una respuesta al cliente pendiente de enviar.
 */
@Injectable()
export class TicketConversationCloserService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly conversationEvents: ConversationEventsPublisher,
  ) {}

  async closeIfNoOpenTickets(params: {
    tenantId: string;
    conversationId: string | null;
    previousStatus: TicketStatus;
    nextStatus?: TicketStatus;
    actorUserId: string;
  }): Promise<void> {
    const { tenantId, conversationId, previousStatus, nextStatus } = params;
    const isClosingNow =
      !!nextStatus &&
      CLOSED_TICKET_STATUSES.includes(nextStatus) &&
      !CLOSED_TICKET_STATUSES.includes(previousStatus);
    if (!conversationId || !isClosingNow) return;

    const openTickets = await this.prisma.ticket.count({
      where: {
        tenantId,
        conversationId,
        status: { notIn: CLOSED_TICKET_STATUSES },
      },
    });
    if (openTickets > 0) return;

    const { count } = await this.prisma.conversation.updateMany({
      where: {
        id: conversationId,
        tenantId,
        status: { not: ConversationStatus.RESOLVED },
        aiReplyDueAt: null,
      },
      data: { status: ConversationStatus.RESOLVED, resolvedAt: new Date() },
    });
    if (count === 0) return;
    await closeHandoffs(this.prisma, conversationId);

    await this.auditService.log({
      tenantId,
      userId: params.actorUserId,
      action: 'CONVERSATION_RESOLVED_WITH_TICKET',
      entity: 'Conversation',
      entityId: conversationId,
    });
    await this.conversationEvents.emit(
      tenantId,
      conversationId,
      'chat:conversation_updated',
      { conversationId, status: ConversationStatus.RESOLVED },
    );
  }
}
