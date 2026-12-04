import { Injectable, Logger } from '@nestjs/common';
import { AgentArea, Conversation, ConversationStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { EventsGateway } from '../../notifications/events.gateway';
import { VipContactsService } from '../vip-contacts.service';

export interface VipHandoffResult {
  conversation: Conversation;
  isVip: boolean;
}

/**
 * La IA de Soporte Técnico nunca responde a un Cliente VIP activo: si su conversación
 * está en manos del bot, pasa a esperar un operador (el aviso lo emite quien la llama).
 */
@Injectable()
export class VipConversationHandoffService {
  private readonly logger = new Logger(VipConversationHandoffService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly eventsGateway: EventsGateway,
    private readonly vipContacts: VipContactsService,
  ) {}

  async holdForAgentIfVip(params: {
    tenantId: string;
    area: AgentArea;
    phone: string;
    conversation: Conversation;
  }): Promise<VipHandoffResult> {
    const { tenantId, area, phone, conversation } = params;
    if (area !== AgentArea.TECHNICAL_SERVICE)
      return { conversation, isVip: false };

    const isVip = await this.vipContacts.isActiveVip(tenantId, phone);
    if (!isVip) return { conversation, isVip: false };
    if (conversation.status !== ConversationStatus.BOT_HANDLING)
      return { conversation, isVip: true };

    const updated = await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: { status: ConversationStatus.WAITING_AGENT },
    });

    await this.auditService.log({
      tenantId,
      action: 'CONVERSATION_VIP_HANDOFF',
      entity: 'Conversation',
      entityId: conversation.id,
      payload: { phone, reason: 'Cliente VIP: la IA no responde' },
    });

    this.eventsGateway.emitToArea(tenantId, area, 'chat:conversation_updated', {
      conversationId: conversation.id,
      status: ConversationStatus.WAITING_AGENT,
    });

    this.logger.log(
      `Conversación ${conversation.id} de Cliente VIP derivada a un operador sin respuesta de IA.`,
    );
    return { conversation: updated, isVip: true };
  }
}
