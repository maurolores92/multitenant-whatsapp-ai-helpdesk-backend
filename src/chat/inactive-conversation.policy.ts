import { AgentArea, ConversationStatus } from '@prisma/client';
import { hasConversationMemory } from '../agents/conversation-memory.policy';
import { usesTechnicalSupportTools } from '../ai/technical-support-tools.policy';

/** Sin mensajes durante este tiempo, un chat que atendía un operador vuelve a la IA. */
export const AGENT_INACTIVITY_HOURS = 24;

/** KEEP: sigue igual. RESTART: se cierra y empieza otra. RETURN_TO_AI: sigue abierta y la IA vuelve a contestar. */
export type InactivityAction = 'KEEP' | 'RESTART' | 'RETURN_TO_AI';

/**
 * Qué hacer con la conversación abierta cuando el cliente vuelve a escribir después de un tiempo:
 * - Atendida por la IA: pasada su ventana de memoria se cierra y empieza una nueva.
 * - Tomada por un operador (Soporte Técnico): a las 24 h vuelve la IA. Si queda un ticket abierto se conserva la
 *   conversación, para no separar el caso de su chat.
 */
export const resolveInactivityAction = (params: {
  status: ConversationStatus;
  area?: AgentArea | null;
  elapsedMs: number;
  contextHours: number;
  hasOpenTicket: boolean;
}): InactivityAction => {
  const elapsedHours = params.elapsedMs / (60 * 60 * 1000);

  if (params.status === ConversationStatus.BOT_HANDLING) {
    return hasConversationMemory(params.area) &&
      elapsedHours > params.contextHours
      ? 'RESTART'
      : 'KEEP';
  }

  const isIdleWithAgent =
    params.status === ConversationStatus.AGENT_HANDLING &&
    usesTechnicalSupportTools(params.area) &&
    elapsedHours > AGENT_INACTIVITY_HOURS;
  if (!isIdleWithAgent) return 'KEEP';

  return params.hasOpenTicket ? 'RETURN_TO_AI' : 'RESTART';
};
