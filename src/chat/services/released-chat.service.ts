import { Injectable } from '@nestjs/common';
import { AgentArea, SenderType } from '@prisma/client';
import { CustomerReplyRequest } from '../../ai/ai-reply.types';
import { usesTechnicalSupportTools } from '../../ai/technical-support-tools.policy';
import { PrismaService } from '../../prisma/prisma.service';
import { VipContactsService } from '../../vip-contacts/vip-contacts.service';

/** Pasadas 24 h del último mensaje del cliente, WhatsApp no permite responderle con texto libre. */
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Qué le queda por contestar a la IA cuando un operador le devuelve el chat (Soporte Técnico). */
@Injectable()
export class ReleasedChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vipContacts: VipContactsService,
  ) {}

  /** Mensaje del cliente que nadie respondió, o null si lo último que se escribió es del operador o de la IA. */
  async findUnansweredMessage(conversation: {
    id: string;
    tenantId: string;
    agentId: string | null;
    customerId: string;
    area: AgentArea;
    customer: { phone: string };
  }): Promise<CustomerReplyRequest | null> {
    if (!usesTechnicalSupportTools(conversation.area)) return null;

    const last = await this.prisma.message.findFirst({
      where: {
        conversationId: conversation.id,
        senderType: { not: SenderType.SYSTEM },
      },
      orderBy: { createdAt: 'desc' },
      select: { senderType: true, content: true, createdAt: true },
    });
    if (last?.senderType !== SenderType.CUSTOMER) return null;
    if (Date.now() - last.createdAt.getTime() > REPLY_WINDOW_MS) return null;

    const isVip = await this.vipContacts.isActiveVip(
      conversation.tenantId,
      conversation.customer.phone,
    );
    if (isVip) return null; // A los Clientes VIP siempre les responde una persona

    return {
      tenantId: conversation.tenantId,
      agentId: conversation.agentId ?? undefined,
      conversationId: conversation.id,
      customerId: conversation.customerId,
      messageText: last.content,
    };
  }
}
