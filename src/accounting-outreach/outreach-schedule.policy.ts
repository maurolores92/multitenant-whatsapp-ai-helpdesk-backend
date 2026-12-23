import {
  ArgentinaClock,
  argentinaInstant,
  parseTimeOfDay,
} from './argentina-clock';
import { MAX_OUTREACH_MESSAGES } from './outreach-messages';

export interface OutreachScheduleSettings {
  /** Día del mes en que empieza la campaña */
  firstSendDay: number;
  /** Días seguidos de campaña */
  sendDays: number;
  /** Horarios de envío de cada día (HH:mm, hora argentina) */
  sendTimes: string[];
}

export interface OutreachClientState {
  isActive: boolean;
  hasReplied: boolean;
  lastAiMessageAt: Date | null;
  cycleMonth: string | null;
  /** Nivel del último mensaje programado del ciclo (0 = inicial, N = insistencia N); null: todavía ninguno */
  lastOutreachLevel?: number | null;
  /** Pidió la baja: no se le envía nada */
  optedOutAt?: Date | null;
}

export type OutreachDecision =
  { kind: 'INITIAL' } | { kind: 'INSISTENCE'; insistenceNumber: number } | null;

/** Último horario de envío de hoy que ya llegó (minutos desde medianoche), o null si todavía no llegó ninguno. */
const latestReachedSlot = (
  sendTimes: string[],
  clock: ArgentinaClock,
): number | null => {
  const reached = sendTimes
    .map(parseTimeOfDay)
    .filter((minutes): minutes is number => minutes !== null)
    .filter((minutes) => minutes <= clock.minutes);
  return reached.length > 0 ? Math.max(...reached) : null;
};

/**
 * Decide qué mensaje le corresponde a un cliente en este momento (hora argentina). Solo reglas:
 * - Inactivos, dados de baja, quienes ya respondieron este mes o de otro ciclo: nada.
 * - La campaña dura `sendDays` días desde `firstSendDay` y se escribe en cada horario configurado
 *   (ej. 09:00, 13:00 y 17:00) mientras el cliente no responda.
 * - Cada horario manda el mensaje siguiente: 1.º inicial, 2.º insistencia nivel 1, 3.º insistencia nivel 2.
 *   Después del 3.º mensaje no se le escribe más en el ciclo.
 * - Un envío por horario: si ya se le escribió en el horario actual, no se repite. Los horarios
 *   que pasaron sin envío (sistema apagado) no se recuperan; en el siguiente sale el mensaje pendiente.
 */
export const decideOutreach = (
  settings: OutreachScheduleSettings,
  client: OutreachClientState,
  clock: ArgentinaClock,
): OutreachDecision => {
  if (
    !client.isActive ||
    client.optedOutAt ||
    client.hasReplied ||
    client.cycleMonth !== clock.monthKey
  )
    return null;

  const campaignDayIndex = clock.day - settings.firstSendDay;
  if (campaignDayIndex < 0 || campaignDayIndex >= settings.sendDays)
    return null;

  const slotMinutes = latestReachedSlot(settings.sendTimes, clock);
  if (slotMinutes === null) return null;

  const slotStart = argentinaInstant(clock.monthKey, clock.day, slotMinutes);
  if (client.lastAiMessageAt && client.lastAiMessageAt >= slotStart)
    return null;

  const nextLevel = (client.lastOutreachLevel ?? -1) + 1;
  if (nextLevel >= MAX_OUTREACH_MESSAGES) return null;

  return nextLevel === 0
    ? { kind: 'INITIAL' }
    : { kind: 'INSISTENCE', insistenceNumber: nextLevel };
};
