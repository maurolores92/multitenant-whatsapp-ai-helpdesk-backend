import { ConversationStatus } from '@prisma/client';
import { argentinaDayKey } from '../dashboard-period';

export interface ConversationSeriesRow {
  createdAt: Date;
  status: ConversationStatus;
  agentMessages: number;
}

export interface ConversationSeriesPoint {
  day: string;
  aiOnly: number;
  withHuman: number;
}

const HUMAN_STATUSES: ConversationStatus[] = [
  ConversationStatus.WAITING_AGENT,
  ConversationStatus.AGENT_HANDLING,
];

/** Una conversación necesitó a una persona si un operador escribió o está derivada/tomada. */
export const needsHuman = (row: ConversationSeriesRow): boolean =>
  row.agentMessages > 0 || HUMAN_STATUSES.includes(row.status);

/** Conversaciones por día (hora argentina): atendidas solo por la IA vs con intervención humana. */
export const buildConversationSeries = (
  dayKeys: string[],
  rows: ConversationSeriesRow[],
): ConversationSeriesPoint[] => {
  const byDay = new Map(
    dayKeys.map((day) => [day, { day, aiOnly: 0, withHuman: 0 }]),
  );
  rows.forEach((row) => {
    const point = byDay.get(argentinaDayKey(row.createdAt));
    if (!point) return;
    if (needsHuman(row)) point.withHuman += 1;
    else point.aiOnly += 1;
  });
  return Array.from(byDay.values());
};
