import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AgentArea,
  ConversationStatus,
  MessageDeliveryStatus,
  SenderType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { openHandoff } from '../chat/conversation-handoff.recorder';
import { isAiLockedArea } from './ai-locked-areas.policy';
import { ConversationEventsPublisher } from '../notifications/conversation-events.publisher';
import {
  buildTenantAiSystemInstructions,
  resolveGeminiModel,
} from './ai-prompt.helper';
import { loadAiProfile } from './ai-profile.loader';
import { resolveTenantAgent } from '../agents/agents.helper';
import { hasConversationMemory } from '../agents/conversation-memory.policy';
import { usesTechnicalSupportTools } from './technical-support-tools.policy';
import { ModuleHandoffService } from './module-handoff.service';
import {
  buildModuleConversationContext,
  generateModuleAiReply,
} from './module-ai.helper';
import { buildCollectionsAiInputs } from '../collections/collections-ai.context';
import { resolveCollectionsContact } from '../collections/collections-contact.resolver';
import { CustomerReplyRequest, PreparedCustomerReply } from './ai-reply.types';
import { AiTicketEscalationService } from './services/ai-ticket-escalation.service';
import { BotReplySenderService } from './services/bot-reply-sender.service';
import { ChatReviewService } from './services/chat-review.service';
import { TechnicalDiagnosticService } from './services/technical-diagnostic.service';

/** Prepara la respuesta de la IA a un mensaje y la envía. Cuándo se envía lo decide AiReplySchedulerService. */
@Injectable()
export class AiSupportService {
  private readonly logger = new Logger(AiSupportService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly conversationEvents: ConversationEventsPublisher,
    private readonly moduleHandoff: ModuleHandoffService,
    private readonly ticketEscalation: AiTicketEscalationService,
    private readonly botReplySender: BotReplySenderService,
    private readonly technicalDiagnostic: TechnicalDiagnosticService,
    private readonly chatReview: ChatReviewService,
  ) {}

  /**
   * Prepara el diagnóstico y texto de respuesta consultando BD + Gemini sin esperar al envío.
   */
  async prepareCustomerReply(
    params: CustomerReplyRequest,
  ): Promise<PreparedCustomerReply | null> {
    const { tenantId, agentId, conversationId, customerId, messageText } =
      params;

    const resolvedAgent = await resolveTenantAgent(this.prisma, tenantId, {
      agentId,
    });
    const hasMemory = hasConversationMemory(resolvedAgent?.area);
    const isTechnical = usesTechnicalSupportTools(resolvedAgent?.area);
    const contextHours = resolvedAgent?.aiContextHours ?? 24;
    const messageSince = hasMemory
      ? new Date(Date.now() - contextHours * 60 * 60 * 1000)
      : undefined;

    const [customer, profile, recentMessages] = await Promise.all([
      this.prisma.customer.findUnique({
        where: { id: customerId },
        include: { equipments: isTechnical },
      }),
      loadAiProfile(this.prisma, {
        tenantId,
        agentId: resolvedAgent?.id,
        isTechnical,
      }),
      this.prisma.message.findMany({
        where: {
          conversationId,
          ...(messageSince ? { createdAt: { gte: messageSince } } : {}),
          // Lo que WhatsApp no entregó el cliente no lo leyó: la IA no lo da por dicho
          OR: [
            { deliveryStatus: null },
            { deliveryStatus: { not: MessageDeliveryStatus.FAILED } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: hasMemory ? 20 : 8,
      }),
    ]);

    if (!customer || !profile) return null;
    const { ai: effectiveAi, agent: agentWithTraining } = profile;

    // Si la IA del agente está desactivada (o su módulo aún no la habilita), deriva directo a cola humana
    if (!effectiveAi.aiEnabled || isAiLockedArea(resolvedAgent?.area)) {
      await this.prisma.conversation.update({
        where: { id: conversationId },
        data: { status: ConversationStatus.WAITING_AGENT },
      });
      await openHandoff(this.prisma, tenantId, conversationId);

      await this.conversationEvents.notify(conversationId, {
        tenantId,
        type: 'chat.waiting_agent',
        title: `Mensaje de ${customer.name} (IA desactivada)`,
        body: messageText,
        link: `/chat/${conversationId}`,
      });

      await this.conversationEvents.emit(
        tenantId,
        conversationId,
        'chat:conversation_updated',
        {
          conversationId,
          status: ConversationStatus.WAITING_AGENT,
        },
      );
      return null;
    }

    const orderedHistory = [...recentMessages].reverse();

    if (!isTechnical) {
      const moduleReply = await this.runModuleAiReply({
        ai: effectiveAi,
        collections:
          resolvedAgent?.area === AgentArea.COLLECTIONS
            ? {
                agentDirective: agentWithTraining?.aiSystemPrompt,
                contact: await resolveCollectionsContact(
                  this.prisma,
                  tenantId,
                  {
                    clientCode: customer.externalCode,
                    name: customer.companyName || customer.name,
                  },
                ),
              }
            : null,
        contactName: customer.name,
        recentMessages: orderedHistory,
        latestMessage: messageText,
      });
      return {
        tenantId,
        agentId: agentWithTraining?.id,
        conversationId,
        customer: {
          id: customer.id,
          name: customer.name,
          phone: customer.phone,
        },
        replyText: moduleReply.replyText,
        handoffReason: moduleReply.handoffReason,
      };
    }

    const { replyText, escalationData } =
      await this.technicalDiagnostic.diagnose({
        tenant: effectiveAi,
        customer,
        recentMessages: orderedHistory,
        latestMessage: messageText,
      });

    return {
      tenantId,
      agentId: agentWithTraining?.id,
      conversationId,
      customer: {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
      },
      replyText,
      escalationData,
    };
  }

  async dispatchPreparedReply(prepared: PreparedCustomerReply) {
    const {
      tenantId,
      agentId,
      conversationId,
      customer,
      replyText,
      escalationData,
    } = prepared;

    if (prepared.handoffReason) {
      await this.moduleHandoff.handOffToHuman({
        tenantId,
        conversationId,
        customerName: customer.name,
        reason: prepared.handoffReason,
      });
    }

    if (escalationData) {
      await this.ticketEscalation.escalate({
        tenantId,
        agentId,
        conversationId,
        customerId: escalationData.resolvedCustomerId || customer.id,
        shouldEscalate: escalationData.shouldNotifyAgents ?? true,
        data: escalationData,
      });
    }

    const message = await this.botReplySender.send({
      tenantId,
      agentId,
      conversationId,
      customer,
      text: replyText,
    });
    if (message.deliveryStatus === MessageDeliveryStatus.FAILED) {
      await this.chatReview.reportUndelivered({
        tenantId,
        conversationId,
        text: replyText,
        error: message.deliveryError,
      });
    }
    return message;
  }

  /**
   * IA de módulos sin herramientas técnicas (ej. General): responde solo con su entrenamiento,
   * sin buscar clientes ni equipos ni crear tickets. Cobranzas suma su protocolo y el estado de cuenta
   * del contacto. Sin Gemini disponible, deriva a una persona.
   */
  private async runModuleAiReply(params: {
    ai: any;
    collections: {
      agentDirective: string | null | undefined;
      contact: Parameters<typeof buildCollectionsAiInputs>[2];
    } | null;
    contactName: string;
    recentMessages: Array<{ senderType: SenderType; content: string }>;
    latestMessage: string;
  }): Promise<{ replyText: string; handoffReason: string | null }> {
    const { contactName, recentMessages, latestMessage } = params;
    const collections = params.collections
      ? buildCollectionsAiInputs(
          params.ai,
          params.collections.agentDirective,
          params.collections.contact,
        )
      : null;
    const ai = collections?.ai ?? params.ai;
    const apiKey =
      ai.geminiApiKey?.trim() ||
      this.configService.get<string>('GEMINI_API_KEY');

    if (apiKey && apiKey !== 'your-gemini-api-key') {
      try {
        const reply = await generateModuleAiReply({
          apiKey,
          preferredModel: resolveGeminiModel(
            ai.geminiModel,
            this.configService.get<string>('GEMINI_MODEL'),
          ),
          systemInstruction: buildTenantAiSystemInstructions(ai, {
            latestMessage,
          }),
          userContext: buildModuleConversationContext({
            holidayName: ai.companyHolidays?.[0]?.name,
            contactName,
            recentMessages,
            latestMessage,
            moduleContext: collections?.moduleContext,
          }),
          temperature: ai.aiTemperature ?? 0.2,
          protocol: collections?.protocol,
        });
        if (reply.replyText) return reply;
      } catch (err: any) {
        this.logger.error(
          `Error en Gemini API (módulo) para '${ai.name}': ${err.message}`,
        );
      }
    }

    return {
      replyText: `Hola ${contactName}, gracias por escribir a ${ai.name}. En este momento derivamos tu consulta a una persona de nuestro equipo para asistirte a la brevedad.`,
      handoffReason: 'Sin respuesta automática de la IA (derivación directa)',
    };
  }
}
