import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MessageDeliveryStatus, SenderType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { resolveTenantAgent } from '../../agents/agents.helper';
import { loadAiProfile } from '../ai-profile.loader';
import { EscalationPayloadData } from '../ai-escalation.types';
import { planEscalation } from '../escalation.planner';
import { formatTicketCode } from '../ticket-notification.formatter';
import { usesTechnicalSupportTools } from '../technical-support-tools.policy';
import { AiTicketEscalationService } from './ai-ticket-escalation.service';
import { TechnicalDiagnosticService } from './technical-diagnostic.service';

/** Mensajes del chat que lee la IA al evaluar (los más recientes). */
const EVALUATION_MESSAGES = 40;
/** Tiempo para confirmar una evaluación antes de tener que pedirla de nuevo. */
const EVALUATION_TTL_MS = 15 * 60 * 1000;

export const EVALUATION_INSTRUCTION = `EVALUACIÓN INTERNA PEDIDA POR UN OPERADOR (no es un mensaje del cliente y tu texto NO se le envía):
Revisá toda la conversación y decidí si quedó un pedido o un problema del cliente sin derivar.
- Si el cliente pidió algo que según las reglas corresponde derivar con un ticket (falla, tóner o insumos, visita, repuesto, cotización, etc.) y no hay un TICKET ABIERTO EXISTENTE para ese caso, emití ESCALATION_JSON con "ticketAction":"CREATE" y "shouldEscalate":true.
- Si ya hay un TICKET ABIERTO EXISTENTE para ese caso y el cliente aportó datos nuevos, emití APPEND_NOTES con su existingTicketId.
- Que la IA o un operador le hayan respondido, o que el cliente haya agradecido o saludado después, NO significa que el pedido se derivó: solo cuenta como derivado si hay un TICKET ABIERTO EXISTENTE o un caso en CASOS DEL CONTACTO para ese pedido.
- No apliques las reglas sobre agradecimientos, saludos o consultas de estado: acá no hay un mensaje nuevo que contestar, se evalúa todo el chat.
- No pidas datos al cliente: decidí con lo que hay en la conversación. Si falta el ID del equipo, usá reportedEquipment con lo que informó.
- Si no corresponde ningún ticket, no emitas ESCALATION_JSON y explicá en una o dos frases, para el operador, por qué.`;

export type EvaluationAction = 'CREATE' | 'APPEND_NOTES' | 'NONE';

export interface ChatEvaluationPreview {
  evaluationId: string | null;
  action: EvaluationAction;
  /** Sin ticket: por qué la IA no lo crearía. */
  explanation: string | null;
  ticket: {
    category: string;
    reason: string;
    ticketReason: string;
    priority: string;
    serviceType: string;
    equipment: string | null;
    problemType: string | null;
    diagnosticSummary: string;
  } | null;
  /** Ticket abierto que recibiría la nota. */
  existingTicket: { id: string; code: string; title: string } | null;
}

interface PendingEvaluation {
  tenantId: string;
  conversationId: string;
  userId: string;
  agentId?: string;
  customerId: string;
  data: EscalationPayloadData;
  expiresAt: number;
}

/**
 * "Evaluar chat con IA": la IA relee una conversación de Soporte Técnico y propone el ticket que faltó. No le
 * envía nada al cliente ni cambia el chat; el ticket se crea solo cuando el operador lo confirma.
 */
@Injectable()
export class ChatAiEvaluationService {
  private readonly pending = new Map<string, PendingEvaluation>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly technicalDiagnostic: TechnicalDiagnosticService,
    private readonly ticketEscalation: AiTicketEscalationService,
  ) {}

  async evaluate(params: {
    tenantId: string;
    userId: string;
    conversation: {
      id: string;
      agentId: string | null;
      customerId: string;
    };
  }): Promise<ChatEvaluationPreview> {
    const { tenantId, userId, conversation } = params;
    const agent = await resolveTenantAgent(this.prisma, tenantId, {
      agentId: conversation.agentId ?? undefined,
    });
    if (!usesTechnicalSupportTools(agent?.area)) {
      throw new BadRequestException(
        'La evaluación con IA es solo para chats de Soporte Técnico',
      );
    }

    const [customer, profile, latestFirst] = await Promise.all([
      this.prisma.customer.findUnique({
        where: { id: conversation.customerId },
        include: { equipments: true },
      }),
      loadAiProfile(this.prisma, {
        tenantId,
        agentId: agent?.id,
        isTechnical: true,
      }),
      this.prisma.message.findMany({
        where: {
          conversationId: conversation.id,
          OR: [
            { deliveryStatus: null },
            { deliveryStatus: { not: MessageDeliveryStatus.FAILED } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: EVALUATION_MESSAGES,
      }),
    ]);
    if (!customer || !profile) {
      throw new NotFoundException('No se encontró el contacto del chat');
    }

    const messages = [...latestFirst].reverse();
    const lastCustomerMessage = latestFirst.find(
      (message) => message.senderType === SenderType.CUSTOMER,
    );
    if (!lastCustomerMessage) {
      throw new BadRequestException(
        'El chat no tiene mensajes del cliente para evaluar',
      );
    }

    const { replyText, escalationData } =
      await this.technicalDiagnostic.diagnose({
        tenant: profile.ai,
        customer,
        recentMessages: messages,
        latestMessage: lastCustomerMessage.content,
        extraContext: EVALUATION_INSTRUCTION,
        wholeChat: true,
      });

    if (!escalationData) {
      return {
        evaluationId: null,
        action: 'NONE',
        explanation: replyText.trim() || null,
        ticket: null,
        existingTicket: null,
      };
    }
    if (escalationData.isChatReview) {
      throw new BadRequestException(
        'La IA no pudo completar la evaluación. Probá de nuevo en unos segundos.',
      );
    }

    const customerId = escalationData.resolvedCustomerId || customer.id;
    const plan = await planEscalation(this.prisma, {
      tenantId,
      conversationId: conversation.id,
      customerId,
      data: escalationData,
    });
    const evaluationId = this.store({
      tenantId,
      conversationId: conversation.id,
      userId,
      agentId: agent?.id,
      customerId,
      data: escalationData,
    });

    return {
      evaluationId,
      action: plan.openTicket ? 'APPEND_NOTES' : 'CREATE',
      explanation: null,
      ticket: await this.describeTicket(
        tenantId,
        escalationData,
        plan.category,
      ),
      existingTicket: plan.openTicket
        ? {
            id: plan.openTicket.id,
            code: formatTicketCode(plan.openTicket.id),
            title: plan.openTicket.title,
          }
        : null,
    };
  }

  /** Crea el ticket (o agrega la nota) que propuso la evaluación, sin avisarle al cliente. */
  async confirm(params: {
    tenantId: string;
    userId: string;
    conversationId: string;
    evaluationId: string;
  }) {
    const { tenantId, userId, conversationId, evaluationId } = params;
    this.pruneExpired();
    const evaluation = this.pending.get(evaluationId);
    if (
      !evaluation ||
      evaluation.tenantId !== tenantId ||
      evaluation.conversationId !== conversationId ||
      evaluation.userId !== userId
    ) {
      throw new NotFoundException(
        'La evaluación venció o no existe: volvé a evaluar el chat',
      );
    }
    this.pending.delete(evaluationId);

    const ticket = await this.ticketEscalation.escalate({
      tenantId,
      agentId: evaluation.agentId,
      conversationId,
      customerId: evaluation.customerId,
      data: evaluation.data,
      requestedByUserId: userId,
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'CHAT_AI_EVALUATION_CONFIRMED',
      entity: 'Conversation',
      entityId: conversationId,
      payload: { ticketId: ticket.id },
    });

    return {
      ticketId: ticket.id,
      code: formatTicketCode(ticket.id),
      category: ticket.category,
    };
  }

  private async describeTicket(
    tenantId: string,
    data: EscalationPayloadData,
    category: string,
  ): Promise<NonNullable<ChatEvaluationPreview['ticket']>> {
    const [equipment, problemType] = await Promise.all([
      data.equipmentId
        ? this.prisma.equipment.findFirst({
            where: { id: data.equipmentId, tenantId },
            select: { name: true },
          })
        : null,
      data.problemTypeId
        ? this.prisma.problemType.findFirst({
            where: { id: data.problemTypeId, tenantId },
            select: { name: true },
          })
        : null,
    ]);

    return {
      category,
      reason: data.reason,
      ticketReason: data.ticketReason,
      priority: data.priority,
      serviceType: data.serviceType,
      equipment: equipment?.name ?? data.reportedEquipment ?? null,
      problemType: problemType?.name ?? null,
      diagnosticSummary: data.diagnosticSummary,
    };
  }

  private store(evaluation: Omit<PendingEvaluation, 'expiresAt'>): string {
    this.pruneExpired();
    const evaluationId = randomUUID();
    this.pending.set(evaluationId, {
      ...evaluation,
      expiresAt: Date.now() + EVALUATION_TTL_MS,
    });
    return evaluationId;
  }

  private pruneExpired() {
    const now = Date.now();
    for (const [id, evaluation] of this.pending) {
      if (evaluation.expiresAt <= now) this.pending.delete(id);
    }
  }
}
