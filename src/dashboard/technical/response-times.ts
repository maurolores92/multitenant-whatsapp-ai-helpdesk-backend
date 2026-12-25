import { SenderType } from '@prisma/client';
import { isOutsideWorkHours, WorkHours } from '../impact/business-hours';

export interface TimelineMessage {
  senderType: SenderType;
  createdAt: Date;
}

/** Meta de atención humana: dentro de los 15 minutos desde la derivación */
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

/**
 * Espera hasta la primera respuesta de un operador. Se mide desde la derivación (el último mensaje de
 * la IA antes del operador) o, si la IA no intervino, desde el primer mensaje del cliente.
 */
export const humanFirstResponse = (
  messages: TimelineMessage[],
): { seconds: number; startedAt: Date } | null => {
  const firstAgentIndex = messages.findIndex(
    (m) => m.senderType === SenderType.AGENT,
  );
  if (firstAgentIndex < 0) return null;
  const before = messages.slice(0, firstAgentIndex);
  const lastBot = [...before]
    .reverse()
    .find((m) => m.senderType === SenderType.BOT);
  const start =
    lastBot ?? before.find((m) => m.senderType === SenderType.CUSTOMER);
  if (!start) return null;
  return {
    seconds: secondsBetween(
      start.createdAt,
      messages[firstAgentIndex].createdAt,
    ),
    startedAt: start.createdAt,
  };
};

export interface ResponseTimesSummary {
  ai: { medianSeconds: number | null; count: number };
  human: {
    /** Solo derivaciones en horario laboral: lo que depende del equipo */
    medianSeconds: number | null;
    count: number;
    /** Porcentaje (0-100) atendidas dentro de la meta, en horario laboral */
    withinTargetRate: number | null;
    /** Derivaciones fuera de horario: se informan aparte */
    offHoursCount: number;
    offHoursMedianSeconds: number | null;
  };
}

/** Tiempos de primera respuesta de la IA y de los operadores en un conjunto de conversaciones. */
export const summarizeResponseTimes = (
  conversations: { messages: TimelineMessage[] }[],
  hours: WorkHours,
): ResponseTimesSummary => {
  const ai: number[] = [];
  const humanInHours: number[] = [];
  const humanOffHours: number[] = [];

  for (const { messages } of conversations) {
    const aiSeconds = aiFirstResponseSeconds(messages);
    if (aiSeconds !== null) ai.push(aiSeconds);
    const human = humanFirstResponse(messages);
    if (!human) continue;
    (isOutsideWorkHours(human.startedAt, hours)
      ? humanOffHours
      : humanInHours
    ).push(human.seconds);
  }

  const withinTarget = humanInHours.filter(
    (s) => s <= HUMAN_RESPONSE_TARGET_SECONDS,
  ).length;
  return {
    ai: { medianSeconds: median(ai), count: ai.length },
    human: {
      medianSeconds: median(humanInHours),
      count: humanInHours.length,
      withinTargetRate: humanInHours.length
        ? Math.round((withinTarget / humanInHours.length) * 100)
        : null,
      offHoursCount: humanOffHours.length,
      offHoursMedianSeconds: median(humanOffHours),
    },
  };
};
