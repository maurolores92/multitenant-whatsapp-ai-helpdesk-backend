import { describeBusinessHours } from './business-calendar';
import { GoogleGenAI } from '@google/genai';
import { SenderType } from '@prisma/client';
import { generateGeminiWithFallback } from './ai-prompt.helper';
import { buildConversationBlocks } from './unanswered-messages.context';

/**
 * Protocolo de derivación para módulos sin herramientas de Soporte Técnico:
 * la IA no busca equipos, clientes ni crea tickets; solo avisa que el chat pasa a una persona.
 */
export const HUMAN_HANDOFF_PROTOCOL = `
PROTOCOLO DE DERIVACIÓN A UNA PERSONA:
- No tenés acceso a bases de datos de clientes, equipos ni tickets: no los pidas ni los inventes.
- Respondé solo con la información de la directiva base, las reglas, la base de conocimientos y los ejemplos aprobados.
- Si la consulta requiere a una persona del equipo (no tenés la información, el cliente lo pide o las reglas lo indican), avisale al cliente que lo derivás y agregá al final una única línea exacta, sin bloques de código:
HANDOFF_JSON:{"reason":"Resumen corto del motivo de la derivación"}
- Si podés resolver la consulta, NO agregues esa línea.
`.trim();

const HANDOFF_MARKER = 'HANDOFF_JSON:';

export interface ModuleAiReply {
  replyText: string;
  handoffReason: string | null;
}

/**
 * Separa la respuesta para el cliente del pedido de derivación (si lo hubo).
 */
export const parseHandoffOutput = (rawText: string): ModuleAiReply => {
  const markerIndex = rawText.indexOf(HANDOFF_MARKER);
  if (markerIndex === -1) {
    return { replyText: rawText.trim(), handoffReason: null };
  }

  const replyText = rawText.slice(0, markerIndex).trim();
  const rawJson = rawText.slice(markerIndex + HANDOFF_MARKER.length).trim();
  try {
    const parsed = JSON.parse(rawJson) as { reason?: unknown };
    const reason =
      typeof parsed.reason === 'string' ? parsed.reason.trim() : '';
    return {
      replyText,
      handoffReason: reason || 'Derivación solicitada por la IA',
    };
  } catch {
    return { replyText, handoffReason: 'Derivación solicitada por la IA' };
  }
};

/**
 * Contexto del chat para módulos sin herramientas técnicas: fecha, contacto e historial.
 */
export const buildModuleConversationContext = (params: {
  contactName: string;
  recentMessages: Array<{ senderType: SenderType; content: string }>;
  latestMessage: string;
  /** Feriado de hoy, si la empresa lo cargó. */
  holidayName?: string | null;
  /** Datos propios del módulo (ej. el estado de cuenta en Cobranzas), antes del historial. */
  moduleContext?: string | null;
}): string => {
  const today = new Date();
  const now = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(today);

  return [
    `FECHA Y HORA ACTUAL (Argentina): ${now} hs${params.holidayName ? ` — ${describeBusinessHours(today, params.holidayName)}` : ''}`,
    `CONTACTO EN CHAT: ${params.contactName}`,
    params.moduleContext ?? '',
    ...buildConversationBlocks(params.recentMessages, params.latestMessage),
  ]
    .filter(Boolean)
    .join('\n\n');
};

/**
 * Genera la respuesta de la IA de un módulo con Gemini, sin herramientas (function calling).
 */
export const generateModuleAiReply = async (params: {
  apiKey: string;
  preferredModel: string;
  systemInstruction: string;
  userContext: string;
  temperature: number;
  /** Protocolo del módulo; por defecto, el de derivación sin acceso a datos. */
  protocol?: string;
}): Promise<ModuleAiReply & { modelUsed: string; rawText: string }> => {
  const client = new GoogleGenAI({ apiKey: params.apiKey });
  const { result, modelUsed } = await generateGeminiWithFallback(
    params.preferredModel,
    (model) =>
      client.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: params.userContext }] }],
        config: {
          systemInstruction: `${params.systemInstruction}\n\n${params.protocol ?? HUMAN_HANDOFF_PROTOCOL}`,
          temperature: params.temperature,
        },
      }),
  );

  const rawText = result.text || '';
  return { ...parseHandoffOutput(rawText), modelUsed, rawText };
};
