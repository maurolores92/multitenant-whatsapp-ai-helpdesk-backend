import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AgentArea } from '@prisma/client';
import { hasConversationMemory } from '../../agents/conversation-memory.policy';
import { resolveTrainingAgent } from '../../agents/training-agent.resolver';
import { loadAiProfile } from '../../ai/ai-profile.loader';
import {
  buildTenantAiSystemInstructions,
  resolveGeminiModel,
} from '../../ai/ai-prompt.helper';
import {
  buildModuleConversationContext,
  generateModuleAiReply,
} from '../../ai/module-ai.helper';
import { TechnicalDiagnosticService } from '../../ai/services/technical-diagnostic.service';
import { usesTechnicalSupportTools } from '../../ai/technical-support-tools.policy';
import { PrismaService } from '../../prisma/prisma.service';
import { SimulateAiDto } from '../dto/ai-example.dto';
import { buildSimulatedMessages } from '../simulated-conversation';
import { SimulatorPreviewService } from './simulator-preview.service';
import {
  CollectionsContactStatement,
  buildCollectionsAiInputs,
  resolveCollectionsTurn,
} from '../../collections/collections-ai.context';
import { resolveCollectionsContact } from '../../collections/collections-contact.resolver';
import { searchCollectionDebtors } from '../../collections/collection-statement.loader';

const SIMULATED_CUSTOMER = {
  id: 'simulador',
  name: 'Cliente Simulador',
  externalCode: null as string | null,
};

type AiProfile = NonNullable<Awaited<ReturnType<typeof loadAiProfile>>>['ai'];

/**
 * Simulador del entrenamiento. En Soporte Técnico responde con el mismo código que WhatsApp y muestra qué ticket
 * se crearía, sin crear ni modificar nada.
 */
@Injectable()
export class AiSimulatorService {
  private readonly logger = new Logger(AiSimulatorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly technicalDiagnostic: TechnicalDiagnosticService,
    private readonly preview: SimulatorPreviewService,
  ) {}

  async simulate(
    tenantId: string,
    scope: { agentId?: string; area?: AgentArea },
    dto: SimulateAiDto,
  ) {
    const startTime = Date.now();
    const line = await resolveTrainingAgent(this.prisma, tenantId, scope);
    const isTechnical = usesTechnicalSupportTools(line.area);
    const profile = await loadAiProfile(this.prisma, {
      tenantId,
      agentId: line.id,
      isTechnical,
    });
    if (!profile) throw new NotFoundException('Compañía no encontrada');

    const { ai } = profile;
    const contextHours = hasConversationMemory(line.area)
      ? line.aiContextHours
      : null;
    const messages = buildSimulatedMessages(dto, contextHours);
    const contact =
      isTechnical && dto.contactPhone?.trim()
        ? await this.preview.findContact(tenantId, dto.contactPhone)
        : null;

    const collections =
      line.area === AgentArea.COLLECTIONS
        ? await this.resolveSimulatedDebtor(tenantId, dto.collectionClientCode)
        : null;

    const reply = await this.reply({
      ai,
      isTechnical,
      messages,
      contact,
      collections: collections && {
        agentDirective: profile.agent?.aiSystemPrompt,
        contact: collections,
      },
    });

    return {
      ...reply,
      simulatedDebtor:
        collections?.kind === 'identified'
          ? {
              clientCode: collections.statement.clientCode,
              businessName: collections.statement.businessName,
              totalBalance: collections.statement.totalBalance,
            }
          : null,
      aiEnabled: ai.aiEnabled,
      contextHours,
      historyMessagesUsed: messages.length - 1,
      contactName: contact?.name ?? null,
      rulesCount: ai.aiRules.length,
      knowledgeCount: ai.aiKnowledgeItems.length,
      examplesCount: ai.aiTrainingExamples.length,
      problemsCount: isTechnical ? ai.problemTypes.length : 0,
      executionTimeMs: Date.now() - startTime,
    };
  }

  /** Clientes con deuda para elegir en el simulador de Cobranzas. */
  searchDebtors(tenantId: string, search: string) {
    return searchCollectionDebtors(this.prisma, tenantId, search.slice(0, 80));
  }

  /** En Cobranzas, el simulador responde como el cliente elegido (o como un contacto no identificado). */
  private async resolveSimulatedDebtor(
    tenantId: string,
    clientCode?: string,
  ): Promise<CollectionsContactStatement> {
    const contact = await resolveCollectionsContact(this.prisma, tenantId, {
      clientCode,
      name: SIMULATED_CUSTOMER.name,
    });
    // Un código sin deuda en la copia lo trata como no identificado: el simulador elige entre deudores
    return contact.kind === 'no-debt' ? { kind: 'unidentified' } : contact;
  }

  private async reply(params: {
    ai: AiProfile;
    isTechnical: boolean;
    messages: ReturnType<typeof buildSimulatedMessages>;
    contact: typeof SIMULATED_CUSTOMER | null;
    collections: {
      agentDirective: string | null | undefined;
      contact: CollectionsContactStatement;
    } | null;
  }) {
    const { ai, isTechnical, messages } = params;
    const apiKey =
      ai.geminiApiKey?.trim() ||
      this.configService.get<string>('GEMINI_API_KEY');
    const model = resolveGeminiModel(
      ai.geminiModel,
      this.configService.get<string>('GEMINI_MODEL'),
    );
    const notLive = (response: string) => ({
      response,
      modelUsed: model,
      isLiveAi: false,
      matchedEquipment: null,
      ticketPreview: null,
    });
    if (!apiKey || apiKey === 'your-gemini-api-key') {
      return notLive(
        `[Modo Simulación Sin API Key]: ${ai.name} tiene ${ai.aiRules.length} reglas y ${ai.aiKnowledgeItems.length} conocimientos activos. Configura GEMINI_API_KEY para probar la respuesta en vivo.`,
      );
    }

    try {
      return isTechnical
        ? await this.replyAsTechnicalSupport(
            ai,
            messages,
            params.contact ?? SIMULATED_CUSTOMER,
          )
        : await this.replyAsModule(
            ai,
            messages,
            { apiKey, model },
            params.collections,
          );
    } catch (error) {
      const { message } = error as Error;
      this.logger.error(`Error en simulación Gemini: ${message}`);
      return notLive(
        `[Modo Simulación Fallback]: Error API Gemini (${message}). Por WhatsApp se reintenta y, tras 3 fallos, se crea un ticket para revisar el chat.`,
      );
    }
  }

  private async replyAsTechnicalSupport(
    ai: AiProfile,
    messages: ReturnType<typeof buildSimulatedMessages>,
    customer: typeof SIMULATED_CUSTOMER,
  ) {
    const diagnosis = await this.technicalDiagnostic.diagnose({
      tenant: ai,
      customer,
      recentMessages: messages,
      latestMessage: messages[messages.length - 1].content,
    });
    const [matchedEquipment, ticketPreview] = await Promise.all([
      this.preview.describeEquipment(ai.id, diagnosis.matchedEquipmentId),
      diagnosis.escalationData
        ? this.preview.describeTicket(
            ai.id,
            customer.id,
            diagnosis.escalationData,
          )
        : Promise.resolve(null),
    ]);

    return {
      response: diagnosis.replyText,
      modelUsed: diagnosis.modelUsed,
      isLiveAi: true,
      matchedEquipment,
      ticketPreview,
    };
  }

  private async replyAsModule(
    profileAi: AiProfile,
    messages: ReturnType<typeof buildSimulatedMessages>,
    gemini: { apiKey: string; model: string },
    collectionsParams: {
      agentDirective: string | null | undefined;
      contact: CollectionsContactStatement;
    } | null,
  ) {
    const latestMessage = messages[messages.length - 1].content;
    const collections = collectionsParams
      ? buildCollectionsAiInputs(
          profileAi,
          collectionsParams.agentDirective,
          collectionsParams.contact,
        )
      : null;
    const ai = collections?.ai ?? profileAi;
    const reply = await generateModuleAiReply({
      apiKey: gemini.apiKey,
      preferredModel: gemini.model,
      systemInstruction: buildTenantAiSystemInstructions(ai, { latestMessage }),
      userContext: buildModuleConversationContext({
        holidayName: ai.companyHolidays[0]?.name,
        contactName: SIMULATED_CUSTOMER.name,
        recentMessages: messages,
        latestMessage,
        moduleContext: collections?.moduleContext,
      }),
      temperature: ai.aiTemperature ?? 0.2,
      protocol: collections?.protocol,
    });

    // Cobranzas: igual que por WhatsApp, pero la visita no se registra (solo se muestra)
    const turn = collectionsParams
      ? resolveCollectionsTurn(reply.rawText, collectionsParams.contact)
      : { ...reply, visit: null };

    return {
      response: turn.handoffReason
        ? `${turn.replyText}\n\n[Simulación de Derivación]: ${turn.handoffReason}`
        : turn.replyText || 'No se recibió respuesta del modelo',
      modelUsed: reply.modelUsed,
      isLiveAi: true,
      matchedEquipment: null,
      ticketPreview: null,
      visitPreview: turn.visit
        ? {
            ...turn.visit,
            scheduledDate: turn.visit.scheduledDate.toISOString().slice(0, 10),
          }
        : null,
    };
  }
}
