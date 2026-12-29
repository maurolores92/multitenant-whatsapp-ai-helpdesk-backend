import { Injectable, Logger } from '@nestjs/common';
import {
  Conversation,
  ConversationStatus,
  WhatsAppAgent,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { PrismaService } from '../../prisma/prisma.service';
import { closeHandoffs } from '../conversation-handoff.recorder';
import { resolveInactivityAction } from '../inactive-conversation.policy';
import { CLOSED_TICKET_STATUSES } from '../../tickets/ticket-status.constant';

interface ConversationKey {
  tenantId: string;
  customerId: string;
  agentId?: string;
}

/** Conversación abierta de un contacto en una línea, con su reinicio por inactividad. */
@Injectable()
export class ActiveConversationService {
  private readonly logger = new Logger(ActiveConversationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly conversationEvents: ConversationEventsPublisher,
  ) {}

  findOpen({ tenantId, customerId, agentId }: ConversationKey) {
    return this.prisma.conversation.findFirst({
      where: {
        tenantId,
        customerId,
        ...(agentId ? { agentId } : {}),
        status: { not: ConversationStatus.RESOLVED },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  /** Conversación donde va el mensaje que acaba de escribir el cliente (la abierta o una nueva). */
  async resolveForInbound(params: {
    tenantId: string;
    customerId: string;
    agent: WhatsAppAgent | null;
  }): Promise<Conversation> {
    const { tenantId, customerId, agent } = params;
    const open = await this.findOpen({
      tenantId,
      customerId,
      agentId: agent?.id,
    });
    const current = open ? await this.applyInactivity(open, agent) : null;
    if (current) return current;

    return this.prisma.conversation.create({
      data: {
        tenantId,
        agentId: agent?.id ?? null,
        customerId,
        status: ConversationStatus.BOT_HANDLING, // Inicia con triaje IA
      },
    });
  }

  /** Devuelve la conversación a usar, o null si se cerró y hay que empezar otra. */
  private async applyInactivity(
    conversation: Conversation,
    agent: WhatsAppAgent | null,
  ): Promise<Conversation | null> {
    const contextHours = agent?.aiContextHours ?? 24;
    const action = resolveInactivityAction({
      status: conversation.status,
      area: agent?.area,
      elapsedMs: Date.now() - conversation.lastMessageAt.getTime(),
      contextHours,
      hasOpenTicket: await this.hasOpenTicket(conversation),
    });
    if (action === 'KEEP') return conversation;

    const { id, tenantId } = conversation;
    const change =
      action === 'RESTART'
        ? { status: ConversationStatus.RESOLVED, resolvedAt: new Date() }
        : { status: ConversationStatus.WAITING_AGENT, assignedUserId: null };
    const updated = await this.prisma.conversation.update({
      where: { id },
      data: change,
    });
    // Ya no espera a un operador por esta derivación: termina sin respuesta
    await closeHandoffs(this.prisma, id);

    await this.auditService.log({
      tenantId,
      action:
        action === 'RESTART'
          ? 'CONVERSATION_AUTO_RESOLVED_24H'
          : 'CONVERSATION_AUTO_RETURNED_TO_AI',
      entity: 'Conversation',
      entityId: id,
      payload: { contextHours, previousStatus: conversation.status },
    });
    await this.conversationEvents.emit(
      tenantId,
      id,
      'chat:conversation_updated',
      { conversationId: id, status: change.status },
    );
    this.logger.log(
      `Conversación ${id} (${conversation.status}) sin actividad: ${action}`,
    );

    return action === 'RESTART' ? null : updated;
  }

  private async hasOpenTicket(conversation: Conversation): Promise<boolean> {
    if (conversation.status !== ConversationStatus.AGENT_HANDLING) return false;

    const ticket = await this.prisma.ticket.findFirst({
      where: {
        conversationId: conversation.id,
        status: { notIn: CLOSED_TICKET_STATUSES },
      },
      select: { id: true },
    });
    return ticket !== null;
  }
}
