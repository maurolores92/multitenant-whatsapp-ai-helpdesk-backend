import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ConversationEventsPublisher } from '../notifications/conversation-events.publisher';
import {
  ConversationStatus,
  SenderType,
  ServiceType,
  TicketCategory,
  TicketPriority,
  TicketReason,
} from '@prisma/client';
import {
  buildCustomerConversationContext,
  buildTenantAiSystemInstructions,
  extractImagePartsFromMessages,
  findEquipmentAndClientByCode,
  generateGeminiWithEquipmentTools,
  parseEscalationOutput,
  prelookupEquipmentsFromTexts,
  resolveGeminiModel,
} from './ai-prompt.helper';
import { TICKET_ESCALATION_PROTOCOL } from './ticket-escalation.protocol';
import { resolveTenantAgent } from '../agents/agents.helper';
import { hasConversationMemory } from '../agents/conversation-memory.policy';
import { usesTechnicalSupportTools } from './technical-support-tools.policy';
import { canSendAiReply } from './ai-reply.policy';
import {
  buildFollowUpContext,
  findFollowUpTickets,
} from './ticket-follow-up.context';
import { ModuleHandoffService } from './module-handoff.service';
import {
  buildModuleConversationContext,
  generateModuleAiReply,
} from './module-ai.helper';
import { EscalationPayloadData } from './ai-escalation.types';
import {
  parseReportedEquipment,
  parseUnregisteredCustomerData,
} from './unregistered-customer.policy';
import { AiTicketEscalationService } from './services/ai-ticket-escalation.service';
import { SUPPLY_ITEMS } from './ticket-category.policy';
import { buildCustomerCoverageProfile } from './contract-coverage.context';
import { BotReplySenderService } from './services/bot-reply-sender.service';

interface PreparedCustomerReply {
  tenantId: string;
  agentId?: string;
  conversationId: string;
  customer: { id: string; name: string; phone: string };
  replyText: string;
  shouldEscalate: boolean;
  escalationData?: EscalationPayloadData;
  /** Módulos sin tickets: motivo para derivar el chat a una persona. */
  handoffReason?: string | null;
}

interface PendingReplyEntry {
  seq: number;
  timer: NodeJS.Timeout;
  readyPromise: Promise<PreparedCustomerReply | null>;
}

@Injectable()
export class AiSupportService implements OnModuleDestroy {
  private readonly logger = new Logger(AiSupportService.name);
  private readonly pendingReplies = new Map<string, PendingReplyEntry>();
  private seqCounter = 0;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly conversationEvents: ConversationEventsPublisher,
    private readonly moduleHandoff: ModuleHandoffService,
    private readonly ticketEscalation: AiTicketEscalationService,
    private readonly botReplySender: BotReplySenderService,
  ) {}

  onModuleDestroy() {
    for (const entry of this.pendingReplies.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingReplies.clear();
  }

  /**
   * Cancela cualquier respuesta IA pendiente de envío (p. ej. si un operador humano respondió antes).
   */
  cancelPendingReply(conversationId: string) {
    const existing = this.pendingReplies.get(conversationId);
    if (existing) {
      clearTimeout(existing.timer);
      this.pendingReplies.delete(conversationId);
      this.logger.log(
        `Envío IA pendiente cancelado para conversación ${conversationId}`,
      );
    }
  }

  /**
   * Programa la respuesta de IA con retardo controlado (por defecto 60s en Servicio Técnico):
   * prepara la respuesta inmediatamente en segundo plano y la envía al cumplirse el minuto.
   */
  async scheduleCustomerMessage(params: {
    tenantId: string;
    agentId?: string;
    conversationId: string;
    customerId: string;
    messageText: string;
  }) {
    const { tenantId, agentId, conversationId } = params;
    const resolvedAgent = await resolveTenantAgent(this.prisma, tenantId, {
      agentId,
    });
    const hasMemory = hasConversationMemory(resolvedAgent?.area);
    const delaySeconds = hasMemory
      ? (resolvedAgent?.aiResponseDelaySeconds ?? 60)
      : 0;

    if (delaySeconds <= 0) {
      return this.processCustomerMessage(params);
    }

    // Cancelar envío pendiente previo (debounce si el cliente escribe en varios mensajes seguidos)
    this.cancelPendingReply(conversationId);
    const seq = ++this.seqCounter;

    // Comenzar a preparar la respuesta INMEDIATAMENTE en segundo plano
    const readyPromise = this.prepareCustomerReply(params).catch((err) => {
      this.logger.error(
        `Error preparando respuesta IA anticipada para ${conversationId}: ${err.message}`,
        err.stack,
      );
      return null;
    });

    const timer = setTimeout(async () => {
      const current = this.pendingReplies.get(conversationId);
      if (!current || current.seq !== seq) return;
      this.pendingReplies.delete(conversationId);

      try {
        // El estado se consulta al final: un operador puede tomar el chat mientras la IA prepara la respuesta
        const prepared = await readyPromise;
        if (!prepared) return;

        const conv = await this.prisma.conversation.findUnique({
          where: { id: conversationId },
          select: { status: true },
        });
        if (!canSendAiReply(conv?.status)) {
          this.logger.log(
            `Conversación ${conversationId} ya pasó a estado ${conv?.status}; se omite envío automático IA.`,
          );
          return;
        }

        await this.dispatchPreparedReply(prepared);
      } catch (err: any) {
        this.logger.error(
          `Error enviando respuesta programada para ${conversationId}: ${err.message}`,
          err.stack,
        );
      }
    }, delaySeconds * 1000);

    this.pendingReplies.set(conversationId, { seq, timer, readyPromise });
    this.logger.log(
      `Respuesta IA iniciada en paralelo para ${conversationId}; envío programado en ${delaySeconds}s.`,
    );
  }

  /**
   * Procesa y envía inmediatamente (usado cuando aiResponseDelaySeconds = 0 o llamado directo).
   */
  async processCustomerMessage(params: {
    tenantId: string;
    agentId?: string;
    conversationId: string;
    customerId: string;
    messageText: string;
  }) {
    const prepared = await this.prepareCustomerReply(params);
    if (!prepared) return;
    return this.dispatchPreparedReply(prepared);
  }

  /**
   * Prepara el diagnóstico y texto de respuesta consultando BD + Gemini sin esperar al envío.
   */
  private async prepareCustomerReply(params: {
    tenantId: string;
    agentId?: string;
    conversationId: string;
    customerId: string;
    messageText: string;
  }): Promise<PreparedCustomerReply | null> {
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

    const [customer, tenant, agentWithTraining, recentMessages] =
      await Promise.all([
        this.prisma.customer.findUnique({
          where: { id: customerId },
          include: { equipments: isTechnical },
        }),
        this.prisma.tenant.findUnique({
          where: { id: tenantId },
          include: {
            aiRules: {
              where: { isActive: true },
              orderBy: { priority: 'asc' },
            },
            aiKnowledgeItems: { where: { isActive: true } },
            aiTrainingExamples: { where: { isApproved: true }, take: 5 },
            problemTypes: isTechnical
              ? { where: { isActive: true }, orderBy: { name: 'asc' } }
              : false,
          },
        }),
        resolvedAgent
          ? this.prisma.whatsAppAgent.findUnique({
              where: { id: resolvedAgent.id },
              include: {
                aiRules: {
                  where: { isActive: true },
                  orderBy: { priority: 'asc' },
                },
                aiKnowledgeItems: { where: { isActive: true } },
                aiTrainingExamples: { where: { isApproved: true }, take: 5 },
              },
            })
          : Promise.resolve(null),
        this.prisma.message.findMany({
          where: {
            conversationId,
            ...(messageSince ? { createdAt: { gte: messageSince } } : {}),
          },
          orderBy: { createdAt: 'desc' },
          take: hasMemory ? 20 : 8,
        }),
      ]);

    if (!customer || !tenant) return null;

    const effectiveAi = agentWithTraining
      ? {
          ...tenant,
          id: tenant.id,
          name: tenant.name,
          aiEnabled: agentWithTraining.aiEnabled,
          geminiApiKey: agentWithTraining.geminiApiKey ?? tenant.geminiApiKey,
          geminiModel: agentWithTraining.geminiModel || tenant.geminiModel,
          aiTemperature:
            agentWithTraining.aiTemperature ?? tenant.aiTemperature,
          aiSystemPrompt:
            agentWithTraining.aiSystemPrompt ?? tenant.aiSystemPrompt,
          aiRules: agentWithTraining.aiRules,
          aiKnowledgeItems: agentWithTraining.aiKnowledgeItems,
          aiTrainingExamples: agentWithTraining.aiTrainingExamples,
          problemTypes: tenant.problemTypes,
        }
      : tenant;

    // Si la IA del agente está desactivada, deriva directo a cola humana de inmediato
    if (!effectiveAi.aiEnabled) {
      await this.prisma.conversation.update({
        where: { id: conversationId },
        data: { status: ConversationStatus.WAITING_AGENT },
      });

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
        shouldEscalate: false,
        handoffReason: moduleReply.handoffReason,
      };
    }

    const { replyText, shouldEscalate, escalationData } =
      await this.runAiDiagnostic({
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
      shouldEscalate,
      escalationData,
    };
  }

  private async dispatchPreparedReply(prepared: PreparedCustomerReply) {
    const {
      tenantId,
      agentId,
      conversationId,
      customer,
      replyText,
      shouldEscalate,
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

    if (
      escalationData &&
      (shouldEscalate ||
        escalationData.ticketAction === 'APPEND_NOTES' ||
        escalationData.ticketAction === 'CREATE')
    ) {
      await this.ticketEscalation.escalate({
        tenantId,
        agentId,
        conversationId,
        customerId: escalationData.resolvedCustomerId || customer.id,
        shouldEscalate,
        data: escalationData,
      });
    }

    return this.botReplySender.send({
      tenantId,
      agentId,
      conversationId,
      customer,
      text: replyText,
    });
  }

  /**
   * IA de módulos sin herramientas técnicas (ej. Contadores): responde solo con su entrenamiento,
   * sin buscar clientes ni equipos ni crear tickets. Sin Gemini disponible, deriva a una persona.
   */
  private async runModuleAiReply(params: {
    ai: any;
    contactName: string;
    recentMessages: Array<{ senderType: SenderType; content: string }>;
    latestMessage: string;
  }): Promise<{ replyText: string; handoffReason: string | null }> {
    const { ai, contactName, recentMessages, latestMessage } = params;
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
            contactName,
            recentMessages,
            latestMessage,
          }),
          temperature: ai.aiTemperature ?? 0.2,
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

  /**
   * Ejecuta Gemini usando exclusivamente el entrenamiento configurado por el SuperAdmin para la empresa.
   */
  private async runAiDiagnostic(params: {
    tenant: any;
    customer: any;
    recentMessages: any[];
    latestMessage: string;
  }): Promise<{
    replyText: string;
    shouldEscalate: boolean;
    escalationData?: EscalationPayloadData;
  }> {
    const { tenant, customer, recentMessages, latestMessage } = params;

    const apiKey =
      tenant.geminiApiKey?.trim() ||
      this.configService.get<string>('GEMINI_API_KEY');
    const geminiModel = resolveGeminiModel(
      tenant.geminiModel,
      this.configService.get<string>('GEMINI_MODEL'),
    );

    if (apiKey && apiKey !== 'your-gemini-api-key') {
      try {
        const client = new GoogleGenAI({ apiKey });
        const customerHistoryTexts = recentMessages
          .filter((m) => m.senderType === SenderType.CUSTOMER)
          .slice(-3)
          .map((m) => m.content);
        const prematched = await prelookupEquipmentsFromTexts(
          this.prisma,
          tenant.id,
          [latestMessage, ...customerHistoryTexts],
        );
        const followUpTickets = await findFollowUpTickets(
          this.prisma,
          tenant.id,
          customer.id,
        );
        const uniquePreMatch =
          prematched.length === 1 ? prematched[0] : undefined;
        const profileCustomerId =
          uniquePreMatch?.customer?.customerId ||
          (customer.externalCode ? customer.id : null);
        const customerCoverageProfile = profileCustomerId
          ? await buildCustomerCoverageProfile(
              this.prisma,
              tenant.id,
              profileCustomerId,
            )
          : null;

        const systemInstructions = `${buildTenantAiSystemInstructions(tenant, { latestMessage })}\n\n${TICKET_ESCALATION_PROTOCOL}`;
        const userContext = buildCustomerConversationContext({
          customerName: uniquePreMatch?.customer?.name || customer.name,
          customerExternalCode:
            uniquePreMatch?.codClient ||
            uniquePreMatch?.customer?.externalCode ||
            customer.externalCode,
          equipments: prematched.map((m) => ({
            id: m.equipmentId,
            name: m.name,
            brand: m.brand,
            model: m.model,
            serialNumber: m.serialNumber,
            externalCode: m.externalCode,
            internalCode: m.internalCode,
            codClient: m.codClient,
            machineType: m.machineType,
            hasContract: m.hasContract,
            includeToner: m.includeToner,
            contractSummary: m.contractSummary,
            customerCompanyName: m.customer?.companyName || null,
            customerName: m.customer?.name || null,
            activeTickets: m.activeTickets,
          })),
          followUpContext: buildFollowUpContext(followUpTickets),
          customerCoverageProfile,
          recentMessages,
          latestMessage,
        });

        const imageParts = extractImagePartsFromMessages(recentMessages);

        const {
          text: rawAiText,
          modelUsed,
          matchedEquipmentId,
          matchedCustomerId,
        } = await generateGeminiWithEquipmentTools({
          client,
          prisma: this.prisma,
          tenantId: tenant.id,
          preferredModel: geminiModel,
          systemInstruction: systemInstructions,
          userContext,
          temperature: tenant.aiTemperature ?? 0.2,
          imageParts,
          initialMatchedEquipmentId: uniquePreMatch?.equipmentId,
          initialMatchedCustomerId: uniquePreMatch?.customer?.customerId,
        });
        if (modelUsed !== geminiModel) {
          this.logger.warn(
            `Gemini fallback activado para '${tenant.name}': ${geminiModel} saturado -> respondido con ${modelUsed}`,
          );
        }

        const { replyText, escalationPayload } =
          parseEscalationOutput(rawAiText);

        const isCreateRequest =
          Boolean(escalationPayload?.shouldEscalate) &&
          escalationPayload?.ticketAction !== 'APPEND_NOTES';
        const isAppendRequest =
          escalationPayload?.ticketAction === 'APPEND_NOTES' &&
          Boolean(escalationPayload?.existingTicketId);

        if (escalationPayload && (isCreateRequest || isAppendRequest)) {
          const validProblem = tenant.problemTypes?.find(
            (pt: any) => pt.id === escalationPayload.problemTypeId,
          );
          const candidateEquipmentId =
            escalationPayload.equipmentId || matchedEquipmentId;
          let resolvedEquipmentId: string | undefined;
          let resolvedCustomerId: string | undefined = matchedCustomerId;

          if (candidateEquipmentId) {
            const directEquipment = await this.prisma.equipment.findFirst({
              where: { id: candidateEquipmentId, tenantId: tenant.id },
              select: { id: true, customerId: true },
            });
            if (directEquipment) {
              resolvedEquipmentId = directEquipment.id;
              resolvedCustomerId = directEquipment.customerId;
            } else {
              const byCode = await findEquipmentAndClientByCode(
                this.prisma,
                tenant.id,
                String(candidateEquipmentId),
              );
              if (byCode.matches[0]) {
                resolvedEquipmentId = byCode.matches[0].equipmentId;
                resolvedCustomerId =
                  byCode.matches[0].customer?.customerId || resolvedCustomerId;
              }
            }
          }

          const requestedAction: 'CREATE' | 'APPEND_NOTES' = isAppendRequest
            ? 'APPEND_NOTES'
            : 'CREATE';
          const shouldEscalateFlag =
            requestedAction === 'CREATE'
              ? true
              : Boolean(escalationPayload.shouldEscalate);

          return {
            replyText:
              replyText ||
              `Hemos registrado tu solicitud y derivado el caso a nuestro equipo de ${tenant.name}.`,
            shouldEscalate: shouldEscalateFlag,
            escalationData: {
              ticketAction: requestedAction,
              existingTicketId: escalationPayload.existingTicketId || null,
              reason:
                escalationPayload.reason ||
                validProblem?.name ||
                'Derivación solicitada por IA',
              ticketReason: Object.values(TicketReason).includes(
                escalationPayload.ticketReason,
              )
                ? escalationPayload.ticketReason
                : validProblem?.defaultReason || TicketReason.OTHER,
              ticketCategory: Object.values(TicketCategory).includes(
                escalationPayload.ticketCategory,
              )
                ? escalationPayload.ticketCategory
                : undefined,
              requestedSupply: SUPPLY_ITEMS.includes(
                escalationPayload.requestedSupply,
              )
                ? escalationPayload.requestedSupply
                : null,
              problemTypeId: validProblem?.id,
              serviceType:
                escalationPayload.serviceType === 'ONSITE_PHYSICAL'
                  ? ServiceType.ONSITE_PHYSICAL
                  : ServiceType.REMOTE_WHATSAPP,
              priority: Object.values(TicketPriority).includes(
                escalationPayload.priority,
              )
                ? escalationPayload.priority
                : TicketPriority.HIGH,
              diagnosticSummary:
                escalationPayload.diagnosticSummary ||
                escalationPayload.additionalNotes ||
                latestMessage,
              additionalNotes: escalationPayload.additionalNotes || undefined,
              equipmentId: resolvedEquipmentId,
              resolvedCustomerId: resolvedCustomerId || customer.id,
              unregisteredCustomer: parseUnregisteredCustomerData(
                escalationPayload.unregisteredCustomer,
              ),
              reportedEquipment: parseReportedEquipment(
                escalationPayload.reportedEquipment,
              ),
            },
          };
        }

        if (replyText) {
          return { replyText, shouldEscalate: false };
        }
      } catch (err: any) {
        this.logger.error(
          `Error en Gemini API para tenant '${tenant.name}': ${err.message}`,
        );
      }
    } else {
      this.logger.warn(
        `Sin GEMINI_API_KEY configurada para tenant '${tenant.name}'. Derivando mensaje a atención humana.`,
      );
    }

    // Fallback neutro sin reglas de dominio hardcodeadas: deriva a cola humana si Gemini no está disponible
    return {
      // Sin nombre ni plazos: las reglas de la empresa no permiten usar el nombre de WhatsApp ni prometer tiempos
      replyText: `Gracias por escribir a ${tenant.name}. Ya dejamos registrada tu consulta para que el equipo se comunique con vos.`,
      shouldEscalate: true,
      escalationData: {
        reason: 'Sin motor IA disponible (derivación directa)',
        ticketReason: TicketReason.OTHER,
        serviceType: ServiceType.REMOTE_WHATSAPP,
        priority: TicketPriority.MEDIUM,
        diagnosticSummary: `Mensaje del cliente sin respuesta automática de Gemini: "${latestMessage}"`,
        equipmentId: customer.equipments?.[0]?.id,
      },
    };
  }
}
