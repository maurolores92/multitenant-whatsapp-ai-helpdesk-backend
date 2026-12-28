import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import {
  AgentArea,
  Conversation,
  ConversationStatus,
  Customer,
  Message,
  SenderType,
} from '@prisma/client';
import { AccountingReplyService } from '../../accounting-outreach/accounting-reply.service';
import { resolveTenantAgent } from '../../agents/agents.helper';
import { shouldAiAnswer } from '../../ai/ai-reply.policy';
import { AiReplySchedulerService } from '../../ai/services/ai-reply-scheduler.service';
import { resolveRecordArea } from '../../auth/area-access.helper';
import { EventsGateway } from '../../notifications/events.gateway';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { VipConversationHandoffService } from '../../vip-contacts/services/vip-conversation-handoff.service';
import { ActiveConversationService } from './active-conversation.service';
import { InboundCustomerResolver } from './inbound-customer.resolver';

export interface InboundMessageParams {
  tenantId: string;
  agentId?: string;
  fromPhone: string;
  customerName?: string;
  text: string;
  whatsappMessageId: string;
  mediaUrl?: string;
  mediaType?: string;
  /** false: se guarda para el operador, pero no necesita respuesta (ej. un sticker). */
  expectsReply?: boolean;
}

interface StoredInboundMessage {
  tenantId: string;
  area: AgentArea;
  customer: Customer;
  conversation: Conversation;
  message: Message;
  isVip: boolean;
}

/** Guarda un mensaje del cliente, avisa en vivo a los operadores del módulo y programa la respuesta de la IA. */
@Injectable()
export class InboundMessageService {
  private readonly logger = new Logger(InboundMessageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventsGateway: EventsGateway,
    private readonly notificationsService: NotificationsService,
    @Inject(forwardRef(() => AiReplySchedulerService))
    private readonly aiReplies: AiReplySchedulerService,
    @Inject(forwardRef(() => AccountingReplyService))
    private readonly accountingReply: AccountingReplyService,
    private readonly inboundCustomer: InboundCustomerResolver,
    private readonly activeConversation: ActiveConversationService,
    private readonly vipHandoff: VipConversationHandoffService,
  ) {}

  async receive(params: InboundMessageParams) {
    const { tenantId, text, whatsappMessageId, mediaUrl, mediaType } = params;

    // Meta reenvía un aviso si no recibe 200: lo que ya se guardó no se procesa otra vez
    const existingMessage = await this.prisma.message.findFirst({
      where: { whatsappMessageId },
    });
    if (existingMessage) {
      this.logger.warn(`Mensaje duplicado descartado: ${whatsappMessageId}`);
      return existingMessage;
    }

    const agent =
      (await resolveTenantAgent(this.prisma, tenantId, {
        agentId: params.agentId,
      })) ?? null;
    const area = resolveRecordArea(agent?.area);
    const customer = await this.inboundCustomer.resolve(
      tenantId,
      params.fromPhone,
      params.customerName,
    );
    const { conversation, isVip } = await this.vipHandoff.holdForAgentIfVip({
      tenantId,
      area,
      phone: customer.phone,
      conversation: await this.activeConversation.resolveForInbound({
        tenantId,
        customerId: customer.id,
        agent,
      }),
    });

    const aiAnswers =
      params.expectsReply !== false &&
      area !== AgentArea.ACCOUNTING &&
      shouldAiAnswer({
        status: conversation.status,
        area,
        aiEnabled: agent?.aiEnabled ?? false,
        isVip,
      });
    const replyDueAt = aiAnswers ? this.aiReplies.dueAtFor(agent) : null;

    // El mensaje y su respuesta pendiente se guardan juntos: si el servidor se corta acá, la IA responde igual
    const [message] = await this.prisma.$transaction([
      this.prisma.message.create({
        data: {
          tenantId,
          conversationId: conversation.id,
          senderType: SenderType.CUSTOMER,
          content: text,
          whatsappMessageId,
          mediaUrl: mediaUrl || null,
          mediaType: mediaType || null,
        },
      }),
      this.prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          lastMessageAt: new Date(),
          ...(replyDueAt
            ? { aiReplyDueAt: replyDueAt, aiReplyAttempts: 0 }
            : {}),
        },
      }),
    ]);

    if (replyDueAt) {
      this.aiReplies.schedule(
        {
          tenantId,
          agentId: conversation.agentId ?? agent?.id,
          conversationId: conversation.id,
          customerId: customer.id,
          messageText: text,
        },
        replyDueAt,
      );
    }
    await this.publish({
      tenantId,
      area,
      customer,
      conversation,
      message,
      isVip,
    });

    // Contadores: la IA no conversa; solo se registra la respuesta (y la respuesta automática del mes)
    if (agent?.area === AgentArea.ACCOUNTING) {
      void this.accountingReply
        .handleReply({
          tenantId,
          agentId: agent.id,
          phone: customer.phone,
          text,
          mediaType,
          mediaUrl,
        })
        .catch((err: Error) =>
          this.logger.error(
            `Error registrando respuesta de Contadores: ${err.message}`,
            err.stack,
          ),
        );
    }

    this.logger.log(
      `Mensaje recibido en conversación ${conversation.id} de cliente ${customer.phone}`,
    );
    return { customer, conversation, message };
  }

  /** Solo a los operadores del módulo de esta línea. */
  private async publish(stored: StoredInboundMessage) {
    const { tenantId, area, customer, conversation, message, isVip } = stored;
    this.eventsGateway.emitToArea(tenantId, area, 'chat:new_message', {
      conversationId: conversation.id,
      customer: {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
      },
      message,
    });

    if (conversation.status === ConversationStatus.WAITING_AGENT) {
      await this.notificationsService.notify({
        tenantId,
        type: 'chat.waiting_agent',
        area,
        title: `${isVip ? 'Cliente VIP' : 'Mensaje de cliente'}: ${customer.name}`,
        body: message.content,
        link: `/chat/${conversation.id}`,
      });
    }

    // Un operador tomó el chat y la IA no contesta: se le avisa a él que el cliente respondió
    if (
      area === AgentArea.TECHNICAL_SERVICE &&
      conversation.status === ConversationStatus.AGENT_HANDLING
    ) {
      await this.notificationsService.notify({
        tenantId,
        type: 'chat.customer_reply',
        ...(conversation.assignedUserId
          ? { userId: conversation.assignedUserId }
          : {}),
        area,
        title: `Respondió ${customer.name}`,
        body: message.content,
        link: `/chat/${conversation.id}`,
      });
    }
  }
}
