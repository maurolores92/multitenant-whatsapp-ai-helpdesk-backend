import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { SenderType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  buildCustomerConversationContext,
  buildTenantAiSystemInstructions,
  extractImagePartsFromMessages,
  generateGeminiWithEquipmentTools,
  pickIdentifiedEquipment,
  prelookupEquipmentsFromTexts,
  resolveGeminiModel,
} from '../ai-prompt.helper';
import { EscalationPayloadData } from '../ai-escalation.types';
import { AUDIO_PLACEHOLDER } from '../audio-message';
import {
  buildChatReviewEscalation,
  buildReviewReplyText,
} from '../chat-review.escalation';
import { buildCustomerCoverageProfile } from '../contract-coverage.context';
import {
  EscalationOutput,
  parseEscalationOutput,
} from '../escalation-output.parser';
import { buildEscalationData } from '../escalation-payload.mapper';
import { resolveEscalationTarget } from '../escalation-target.resolver';
import { TICKET_ESCALATION_PROTOCOL } from '../ticket-escalation.protocol';
import {
  buildFollowUpContext,
  findFollowUpTickets,
} from '../ticket-follow-up.context';
import { AudioTranscriptionService } from './audio-transcription.service';
import { unansweredText } from '../unanswered-messages.context';

const MALFORMED_TICKET_CORRECTION = `CORRECCIÓN INTERNA: tu respuesta anterior a este mismo mensaje incluía un pedido de ticket con el JSON cortado o inválido, y se descartó. Volvé a escribir la respuesta completa para el cliente y, si corresponde crear o actualizar un ticket, terminá con una única línea ESCALATION_JSON: con el JSON completo y válido.`;

export interface TechnicalDiagnosis {
  replyText: string;
  escalationData?: EscalationPayloadData;
  modelUsed: string;
  /** Equipo que identificó la IA o el cliente, aunque no haya ticket. */
  matchedEquipmentId?: string;
}

/** IA de Soporte Técnico: identifica el equipo, responde con el entrenamiento de la empresa y pide el ticket. */
@Injectable()
export class TechnicalDiagnosticService {
  private readonly logger = new Logger(TechnicalDiagnosticService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly transcription: AudioTranscriptionService,
  ) {}

  /** Lanza un error si Gemini no responde: quien la llama reintenta y, si no hay caso, crea un ticket. */
  async diagnose(params: {
    tenant: any;
    customer: any;
    recentMessages: any[];
    latestMessage: string;
    /** Indicación interna que se agrega al final del contexto (ej. la evaluación pedida por un operador). */
    extraContext?: string;
    /** Se evalúa todo el chat en lugar de contestar el último mensaje. */
    wholeChat?: boolean;
  }): Promise<TechnicalDiagnosis> {
    const { tenant, customer } = params;
    const apiKey =
      tenant.geminiApiKey?.trim() ||
      this.configService.get<string>('GEMINI_API_KEY');
    if (!apiKey || apiKey === 'your-gemini-api-key') {
      throw new Error(`Sin GEMINI_API_KEY configurada para '${tenant.name}'`);
    }

    const model = resolveGeminiModel(
      tenant.geminiModel,
      this.configService.get<string>('GEMINI_MODEL'),
    );
    const client = new GoogleGenAI({ apiKey });
    const recentMessages = await this.transcription.transcribePending(
      params.recentMessages,
      { client, model },
    );
    const customerTexts: string[] = recentMessages
      .filter((message) => message.senderType === SenderType.CUSTOMER)
      .map((message) => message.content);
    const latestMessage =
      params.latestMessage === AUDIO_PLACEHOLDER
        ? (customerTexts.at(-1) ?? params.latestMessage)
        : params.latestMessage;

    const { userContext, identifiedEquipmentId } = await this.buildUserContext({
      tenant,
      customer,
      recentMessages,
      latestMessage,
      customerTexts,
      wholeChat: params.wholeChat,
    });
    const askGemini = async (context: string) => {
      const { text, modelUsed, matchedEquipmentId } =
        await generateGeminiWithEquipmentTools({
          client,
          prisma: this.prisma,
          tenantId: tenant.id,
          preferredModel: model,
          // La base de conocimientos se elige con todo lo que el cliente escribió sin respuesta, no solo el último mensaje
          systemInstruction: `${buildTenantAiSystemInstructions(tenant, { latestMessage: params.wholeChat ? customerTexts.join('\n') : unansweredText(recentMessages, latestMessage) })}\n\n${TICKET_ESCALATION_PROTOCOL}`,
          userContext: context,
          temperature: tenant.aiTemperature ?? 0.2,
          imageParts: extractImagePartsFromMessages(recentMessages),
        });
      if (modelUsed !== model) {
        this.logger.warn(
          `Gemini fallback activado para '${tenant.name}': ${model} saturado -> respondido con ${modelUsed}`,
        );
      }
      return { ...parseEscalationOutput(text), modelUsed, matchedEquipmentId };
    };

    const context = params.extraContext
      ? `${userContext}\n\n${params.extraContext}`
      : userContext;
    let output = await askGemini(context);
    if (output.isMalformed) {
      this.logger.warn(
        `La IA de '${tenant.name}' envió un pedido de ticket incompleto; se le pide de nuevo.`,
      );
      output = await askGemini(`${context}\n\n${MALFORMED_TICKET_CORRECTION}`);
    }

    const { replyText, escalationData } = await this.toDiagnosis(output, {
      tenant,
      customer,
      latestMessage,
    });
    return {
      replyText,
      escalationData,
      modelUsed: output.modelUsed,
      matchedEquipmentId:
        escalationData?.equipmentId ??
        output.matchedEquipmentId ??
        identifiedEquipmentId,
    };
  }

  private async toDiagnosis(
    { replyText, escalationPayload, isMalformed }: EscalationOutput,
    context: { tenant: any; customer: any; latestMessage: string },
  ): Promise<Pick<TechnicalDiagnosis, 'replyText' | 'escalationData'>> {
    const { tenant, customer, latestMessage } = context;
    if (isMalformed) {
      return {
        replyText: replyText || buildReviewReplyText(tenant.name),
        escalationData: buildChatReviewEscalation({
          cause: 'la IA no pudo completar el pedido de ticket',
          latestMessage,
        }),
      };
    }

    const wantsTicket =
      escalationPayload?.shouldEscalate ||
      escalationPayload?.ticketAction === 'APPEND_NOTES';
    if (escalationPayload && wantsTicket) {
      const target = await resolveEscalationTarget(
        this.prisma,
        tenant.id,
        escalationPayload.equipmentId,
      );
      return {
        replyText: replyText || buildReviewReplyText(tenant.name),
        escalationData: buildEscalationData({
          payload: escalationPayload,
          problemTypes: tenant.problemTypes ?? [],
          target,
          contactId: customer.id,
          latestMessage,
        }),
      };
    }

    if (!replyText) throw new Error('Gemini devolvió una respuesta vacía');
    return { replyText };
  }

  private async buildUserContext(params: {
    tenant: any;
    customer: any;
    recentMessages: any[];
    latestMessage: string;
    customerTexts: string[];
    wholeChat?: boolean;
  }): Promise<{ userContext: string; identifiedEquipmentId?: string }> {
    const { tenant, customer, recentMessages, latestMessage } = params;
    const [candidates, followUpTickets] = await Promise.all([
      prelookupEquipmentsFromTexts(this.prisma, tenant.id, [
        latestMessage,
        // Al evaluar todo el chat, el equipo pudo nombrarse varios mensajes atrás
        ...params.customerTexts.slice(params.wholeChat ? -10 : -3),
      ]),
      findFollowUpTickets(this.prisma, tenant.id, customer.id),
    ]);
    const identified = pickIdentifiedEquipment(candidates);
    const profileCustomerId =
      identified?.customer?.customerId ||
      (customer.externalCode ? customer.id : null);

    const userContext = buildCustomerConversationContext({
      holidayName: tenant.companyHolidays?.[0]?.name,
      customerName: identified?.customer?.name || customer.name,
      customerExternalCode:
        identified?.codClient ||
        identified?.customer?.externalCode ||
        customer.externalCode,
      equipments: candidates.map((match) => ({
        id: match.equipmentId,
        name: match.name,
        brand: match.brand,
        model: match.model,
        serialNumber: match.serialNumber,
        externalCode: match.externalCode,
        internalCode: match.internalCode,
        codClient: match.codClient,
        machineType: match.machineType,
        hasContract: match.hasContract,
        includeToner: match.includeToner,
        contractSummary: match.contractSummary,
        overrideSummary: match.overrideSummary,
        customerCompanyName: match.customer?.companyName || null,
        customerName: match.customer?.name || null,
        isExplicit: match.isExplicit,
        activeTickets: match.activeTickets,
      })),
      followUpContext: buildFollowUpContext(followUpTickets),
      customerCoverageProfile: profileCustomerId
        ? await buildCustomerCoverageProfile(
            this.prisma,
            tenant.id,
            profileCustomerId,
          )
        : null,
      recentMessages,
      latestMessage,
      wholeChat: params.wholeChat,
    });
    return { userContext, identifiedEquipmentId: identified?.equipmentId };
  }
}
