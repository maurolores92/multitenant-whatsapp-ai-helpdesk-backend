import { Injectable, Logger } from '@nestjs/common';
import { SenderType } from '@prisma/client';
import { resolveTenantAgent } from '../../agents/agents.helper';
import { resolveRecordArea } from '../../auth/area-access.helper';
import { PrismaService } from '../../prisma/prisma.service';
import { canSendAiReply } from '../ai-reply.policy';
import { CustomerReplyRequest } from '../ai-reply.types';
import {
  buildChatReviewEscalation,
  buildReviewReplyText,
} from '../chat-review.escalation';
import { ModuleHandoffService } from '../module-handoff.service';
import { usesTechnicalSupportTools } from '../technical-support-tools.policy';
import { AiTicketEscalationService } from './ai-ticket-escalation.service';
import { BotReplySenderService } from './bot-reply-sender.service';

/**
 * Último recurso cuando la IA no pudo contestar: en Soporte Técnico crea un ticket para que una persona revise
 * el chat (los módulos sin tickets lo dejan esperando a un operador) y le confirma al cliente que quedó registrado.
 */
@Injectable()
export class ChatReviewService {
  private readonly logger = new Logger(ChatReviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ticketEscalation: AiTicketEscalationService,
    private readonly moduleHandoff: ModuleHandoffService,
    private readonly botReplySender: BotReplySenderService,
  ) {}

  /**
   * WhatsApp no entregó una respuesta de la IA: crea un ticket, o agrega una nota al que ya esté abierto en el chat.
   * No hace nada si un operador tomó el chat, si está cerrado o si no es de Soporte Técnico.
   */
  async reportUndelivered(params: {
    tenantId: string;
    conversationId: string;
    text: string;
    error?: string | null;
  }): Promise<void> {
    const { tenantId, conversationId, text, error } = params;
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      select: {
        status: true,
        customerId: true,
        agent: { select: { id: true, area: true } },
        messages: {
          where: { senderType: SenderType.CUSTOMER },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { content: true },
        },
      },
    });
    if (!conversation || !canSendAiReply(conversation.status)) return;
    if (!usesTechnicalSupportTools(resolveRecordArea(conversation.agent?.area)))
      return;

    await this.ticketEscalation.escalate({
      tenantId,
      agentId: conversation.agent?.id,
      conversationId,
      customerId: conversation.customerId,
      data: buildChatReviewEscalation({
        cause: 'WhatsApp no entregó la respuesta de la IA',
        latestMessage: conversation.messages[0]?.content ?? '',
        detail: `Respuesta sin entregar: "${text}". Motivo: ${error || 'sin detalle'}`,
      }),
    });
  }

  async requestReview(
    request: CustomerReplyRequest,
    cause: string,
  ): Promise<void> {
    const { tenantId, conversationId, customerId, messageText } = request;
    const [agent, tenant, customer] = await Promise.all([
      resolveTenantAgent(this.prisma, tenantId, { agentId: request.agentId }),
      this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true },
      }),
      this.prisma.customer.findUnique({
        where: { id: customerId },
        select: { id: true, name: true, phone: true },
      }),
    ]);
    if (!tenant || !customer) return;

    if (usesTechnicalSupportTools(agent?.area)) {
      await this.ticketEscalation.escalate({
        tenantId,
        agentId: agent?.id,
        conversationId,
        customerId,
        data: buildChatReviewEscalation({ cause, latestMessage: messageText }),
      });
    } else {
      await this.moduleHandoff.handOffToHuman({
        tenantId,
        conversationId,
        customerName: customer.name,
        reason: cause,
      });
    }

    // El caso ya está registrado: si falla el mensaje al cliente no se repite todo
    await this.botReplySender
      .send({
        tenantId,
        agentId: agent?.id,
        conversationId,
        customer,
        text: buildReviewReplyText(tenant.name),
      })
      .catch((error: Error) =>
        this.logger.error(
          `Chat ${conversationId} registrado para revisión, pero no se pudo responder al cliente: ${error.message}`,
        ),
      );
  }
}
