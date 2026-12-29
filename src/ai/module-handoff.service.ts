import { Injectable, Logger } from '@nestjs/common';
import { ConversationStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { openHandoff } from '../chat/conversation-handoff.recorder';
import { AuditService } from '../audit/audit.service';
import { ConversationEventsPublisher } from '../notifications/conversation-events.publisher';

/**
 * Deriva un chat a una persona en módulos sin tickets (ej. General):
 * pasa la conversación a "espera de operador" y avisa a los usuarios del módulo.
 */
@Injectable()
export class ModuleHandoffService {
  private readonly logger = new Logger(ModuleHandoffService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly conversationEvents: ConversationEventsPublisher,
  ) {}

  async handOffToHuman(params: {
    tenantId: string;
    conversationId: string;
    customerName: string;
    reason: string;
  }) {
    const { tenantId, conversationId, customerName, reason } = params;

    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { status: ConversationStatus.WAITING_AGENT, aiDiagnostic: reason },
    });
    await openHandoff(this.prisma, tenantId, conversationId);

    await this.conversationEvents.notify(conversationId, {
      tenantId,
      type: 'chat.waiting_agent',
      title: `${customerName} necesita atención de una persona`,
      body: reason,
      link: `/chat/${conversationId}`,
    });

    await this.conversationEvents.emit(
      tenantId,
      conversationId,
      'chat:conversation_updated',
      {
        conversationId,
        status: ConversationStatus.WAITING_AGENT,
        aiDiagnostic: reason,
      },
    );

    await this.auditService.log({
      tenantId,
      action: 'CONVERSATION_HANDED_OFF_BY_AI',
      entity: 'Conversation',
      entityId: conversationId,
      payload: { reason },
    });

    this.logger.log(
      `[AI Handoff] Conversación ${conversationId} derivada a operador (sin ticket)`,
    );
  }
}
