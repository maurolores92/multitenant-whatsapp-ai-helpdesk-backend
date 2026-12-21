import { AgentArea, ConversationStatus } from '@prisma/client';
import { usesTechnicalSupportTools } from './technical-support-tools.policy';

/** Un operador tomó el chat (o ya se cerró): la IA no puede enviar una respuesta que tenía preparada. */
export const canSendAiReply = (status?: ConversationStatus | null): boolean =>
  status === ConversationStatus.BOT_HANDLING ||
  status === ConversationStatus.WAITING_AGENT;

/**
 * Decide si la IA contesta un mensaje entrante. En Soporte Técnico sigue contestando después de generar
 * el ticket (WAITING_AGENT) para que el cliente consulte su orden; solo la silencia un operador que toma
 * el chat. Los Clientes VIP y los módulos sin tickets esperan a una persona.
 */
export const shouldAiAnswer = (params: {
  status: ConversationStatus;
  area?: AgentArea | null;
  aiEnabled: boolean;
  isVip: boolean;
}): boolean => {
  const { status, area, aiEnabled, isVip } = params;
  if (status === ConversationStatus.BOT_HANDLING) return true;

  return (
    status === ConversationStatus.WAITING_AGENT &&
    usesTechnicalSupportTools(area) &&
    aiEnabled &&
    !isVip
  );
};
