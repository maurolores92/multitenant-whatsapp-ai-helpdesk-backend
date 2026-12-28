import { SenderType } from '@prisma/client';

export interface ConversationLine {
  senderType: SenderType;
  content: string;
}

export const SENDER_LABEL: Record<SenderType, string> = {
  CUSTOMER: 'Cliente',
  BOT: 'Asistente IA',
  AGENT: 'Operador',
  SYSTEM: 'Sistema',
};

const isReply = (senderType: SenderType) =>
  senderType === SenderType.BOT || senderType === SenderType.AGENT;

/**
 * Separa lo ya respondido de los mensajes que el cliente escribió después de la última respuesta (de la IA o de un
 * operador). Varios mensajes seguidos reciben una sola respuesta, así que todos esos están pendientes.
 */
export const splitUnansweredMessages = <T extends ConversationLine>(
  messages: T[],
): { history: T[]; unanswered: T[] } => {
  const lastReply = messages.findLastIndex((m) => isReply(m.senderType));
  const pending = new Set(
    messages
      .slice(lastReply + 1)
      .filter((m) => m.senderType === SenderType.CUSTOMER),
  );
  return {
    history: messages.filter((m) => !pending.has(m)),
    unanswered: [...pending],
  };
};

/** Texto de lo que la IA tiene que responder ahora: todos los mensajes pendientes, o el último si hay uno solo. */
export const unansweredText = (
  messages: ConversationLine[],
  latestMessage: string,
): string => {
  const { unanswered } = splitUnansweredMessages(messages);
  return unanswered.length > 1
    ? unanswered.map((m) => m.content).join('\n')
    : latestMessage;
};

/**
 * Bloques de historial y de mensajes a responder del contexto. Con varios mensajes pendientes se listan todos: si
 * solo se mostrara el último, un "gracias" después de un pedido haría que la IA conteste el agradecimiento y
 * pierda el pedido.
 */
export const buildConversationBlocks = (
  messages: ConversationLine[],
  latestMessage: string,
  options: { wholeChat?: boolean } = {},
): string[] => {
  // Evaluación pedida por un operador: no hay un mensaje nuevo que contestar, se revisa todo el chat
  if (options.wholeChat) {
    return [
      `CONVERSACIÓN A EVALUAR (mensajes más recientes, en orden):\n${messages
        .map(
          (m) => `${SENDER_LABEL[m.senderType] || m.senderType}: ${m.content}`,
        )
        .join('\n')}`,
    ];
  }

  const { history, unanswered } = splitUnansweredMessages(messages.slice(-20));
  const pendingCount = unanswered.length;
  const shownHistory = pendingCount > 1 ? history : messages.slice(-20);
  const historyLines = shownHistory.map(
    (m) => `${SENDER_LABEL[m.senderType] || m.senderType}: ${m.content}`,
  );

  return [
    historyLines.length > 0
      ? `HISTORIAL RECIENTE DE LA CONVERSACIÓN:\n${historyLines.join('\n')}`
      : '',
    pendingCount > 1
      ? `MENSAJES DEL CLIENTE SIN RESPONDER (llegaron seguidos: respondelos todos juntos en una sola respuesta; un agradecimiento o un saludo no reemplaza a un pedido o problema anterior, atendé el pedido):\n${unanswered
          .map((m, index) => `${index + 1}. "${m.content}"`)
          .join('\n')}`
      : `ÚLTIMO MENSAJE DEL CLIENTE:\n"${latestMessage}"`,
  ].filter(Boolean);
};
