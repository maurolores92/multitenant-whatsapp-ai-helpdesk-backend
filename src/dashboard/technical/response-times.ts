import { SenderType } from '@prisma/client';
import { businessSecondsBetween, WorkHours } from '../impact/business-hours';

export interface TimelineMessage {
  senderType: SenderType;
  createdAt: Date;
}

/** Meta de atención humana: dentro de los 15 minutos (de horario laboral) desde la derivación */
export const HUMAN_RESPONSE_TARGET_SECONDS = 15 * 60;

const secondsBetween = (from: Date, to: Date) =>
  Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));

/** Mediana (null si no hay datos): no se distorsiona por un chat que quedó esperando toda la noche. */
export const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};

/** Segundos desde el primer mensaje del cliente hasta la primera respuesta de la IA. */
export const aiFirstResponseSeconds = (
  messages: TimelineMessage[],
): number | null => {
  const firstCustomer = messages.find(
    (m) => m.senderType === SenderType.CUSTOMER,
  );
  if (!firstCustomer) return null;
  const firstBot = messages.find(
    (m) =>
      m.senderType === SenderType.BOT && m.createdAt >= firstCustomer.createdAt,
  );
  return firstBot
    ? secondsBetween(firstCustomer.createdAt, firstBot.createdAt)
    : null;
};

/** Una derivación a operadores respondida por una persona (tabla conversation_handoffs). */
export interface AnsweredHandoff {
  startedAt: Date;
  respondedAt: Date;
}

export interface ResponseTimesSummary {
  ai: { medianSeconds: number | null; count: number };
  human: {
    /** Mediana de espera contando solo el horario laboral */
    medianSeconds: number | null;
    /** Derivaciones respondidas por una persona */
    count: number;
    /** Porcentaje (0-100) respondidas dentro de la meta */
    withinTargetRate: number | null;
  };
}

/**
 * Tiempos de primera respuesta: la IA desde el primer mensaje del cliente, y el equipo desde que la IA derivó
 * el chat hasta que una persona le escribió, contando solo el horario laboral. Las derivaciones que terminaron
 * sin que hiciera falta contestar no entran (no suman tiempo ni bajan el porcentaje).
 */
export const summarizeResponseTimes = (
  conversations: { messages: TimelineMessage[] }[],
  handoffs: AnsweredHandoff[],
  hours: WorkHours,
  holidays: ReadonlySet<string> = new Set(),
): ResponseTimesSummary => {
  const ai: number[] = [];
  for (const { messages } of conversations) {
    const aiSeconds = aiFirstResponseSeconds(messages);
    if (aiSeconds !== null) ai.push(aiSeconds);
  }

  const human = handoffs.map((h) =>
    businessSecondsBetween(h.startedAt, h.respondedAt, hours, holidays),
  );
  const withinTarget = human.filter(
    (s) => s <= HUMAN_RESPONSE_TARGET_SECONDS,
  ).length;
  return {
    ai: { medianSeconds: median(ai), count: ai.length },
    human: {
      medianSeconds: median(human),
      count: human.length,
      withinTargetRate: human.length
        ? Math.round((withinTarget / human.length) * 100)
        : null,
    },
  };
};
