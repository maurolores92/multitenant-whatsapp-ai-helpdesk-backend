import { SenderType } from '@prisma/client';
import { TimelineMessage } from './response-times';

/** Argentina no usa horario de verano: siempre UTC-3. */
const ARGENTINA_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface DemandHeatmap {
  /** counts[día][hora]: día 0 = lunes … 6 = domingo; hora 0-23 (hora argentina) */
  counts: number[][];
  total: number;
  peak: { weekday: number; hour: number; count: number } | null;
}

/**
 * Cuándo escriben los clientes. Cuenta consultas, no mensajes: el primer mensaje del cliente de cada
 * conversación en cada día (hora argentina), dentro del rango.
 */
export const buildDemandHeatmap = (
  conversations: { id: string; messages: TimelineMessage[] }[],
  range: { from: Date; to: Date },
): DemandHeatmap => {
  const counts = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  let total = 0;

  for (const conversation of conversations) {
    const seenDays = new Set<string>();
    for (const message of conversation.messages) {
      if (message.senderType !== SenderType.CUSTOMER) continue;
      if (message.createdAt < range.from || message.createdAt >= range.to)
        continue;
      const local = new Date(message.createdAt.getTime() - ARGENTINA_OFFSET_MS);
      const dayKey = local.toISOString().slice(0, 10);
      if (seenDays.has(dayKey)) continue;
      seenDays.add(dayKey);
      counts[(local.getUTCDay() + 6) % 7][local.getUTCHours()] += 1;
      total += 1;
    }
  }

  let peak: DemandHeatmap['peak'] = null;
  counts.forEach((hours, weekday) =>
    hours.forEach((count, hour) => {
      if (count > 0 && (!peak || count > peak.count))
        peak = { weekday, hour, count };
    }),
  );
  return { counts, total, peak };
};
