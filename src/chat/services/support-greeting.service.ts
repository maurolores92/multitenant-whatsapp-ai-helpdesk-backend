import {
  BadRequestException,
  Inject,
  Injectable,
  forwardRef,
} from '@nestjs/common';
import { AgentArea, ConversationStatus, SenderType } from '@prisma/client';
import { AiReplySchedulerService } from '../../ai/services/ai-reply-scheduler.service';
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { PrismaService } from '../../prisma/prisma.service';
import { toDeliveryFields } from '../../whatsapp/message-delivery.mapper';
import { MetaCloudApiService } from '../../whatsapp/providers/meta-cloud-api.service';
import { SUPPORT_GREETING_TEMPLATE } from '../support-greeting.template';
import { ConversationQueryService } from './conversation-query.service';

export interface SupportGreetingRequest {
  tenantId: string;
  conversationId: string;
  userId: string;
  areas: AgentArea[];
}

/**
 * Saluda al cliente con la plantilla aprobada cuando ya pasaron las 24 h desde su último mensaje.
 * La plantilla no habilita el texto libre: recién cuando el cliente responde se le puede escribir.
 */
@Injectable()
export class SupportGreetingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly conversationEvents: ConversationEventsPublisher,
    private readonly metaCloudApi: MetaCloudApiService,
    @Inject(forwardRef(() => AiReplySchedulerService))
    private readonly aiReplies: AiReplySchedulerService,
    private readonly conversationQuery: ConversationQueryService,
  ) {}

  async send({
    tenantId,
    conversationId,
    userId,
    areas,
  }: SupportGreetingRequest) {
    const conversation =
      await this.conversationQuery.findAccessibleConversation(
        tenantId,
        conversationId,
        areas,
      );
    if (conversation.area !== AgentArea.TECHNICAL_SERVICE) {
      throw new BadRequestException(
        'El saludo solo está disponible para Soporte Técnico',
      );
    }

    const { customer } = conversation;
    const result = await this.metaCloudApi.sendTemplateMessage({
      tenantId,
      agentId: conversation.agentId ?? undefined,
      to: customer.phone,
      templateName: SUPPORT_GREETING_TEMPLATE.name,
      languageCode: SUPPORT_GREETING_TEMPLATE.languageCode,
    });
    if (!result.ok) {
      throw new BadRequestException(
        `WhatsApp rechazó el saludo: ${result.error}`,
      );
    }

    await this.aiReplies.cancelPendingReply(conversationId);

    const message = await this.prisma.message.create({
      data: {
        tenantId,
        conversationId,
        senderType: SenderType.AGENT,
        senderUserId: userId,
        content: SUPPORT_GREETING_TEMPLATE.body,
        ...toDeliveryFields({
          status: 'SENT',
          whatsappMessageId: result.whatsappMessageId,
        }),
      },
      include: { senderUser: { select: { id: true, name: true, role: true } } },
    });

    // El chat queda en manos del operador: cuando el cliente responda, la IA no interviene
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status: ConversationStatus.AGENT_HANDLING,
        assignedUserId: conversation.assignedUserId || userId,
        lastMessageAt: new Date(),
      },
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'CHAT_GREETING_SENT',
      entity: 'Message',
      entityId: message.id,
      payload: { conversationId, template: SUPPORT_GREETING_TEMPLATE.name },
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
    await this.conversationEvents.emit(
      tenantId,
      conversationId,
      'chat:conversation_updated',
      { conversationId, status: ConversationStatus.AGENT_HANDLING },
    );

    return message;
  }
}
