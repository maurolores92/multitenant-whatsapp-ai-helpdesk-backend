import {
  ArgentinaClock,
  argentinaInstant,
  parseTimeOfDay,
} from './argentina-clock';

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
 * - La campaña dura `sendDays` días desde `firstSendDay`; cada día se escribe en cada horario configurado
 *   (ej. 09:00 y 17:00) mientras el cliente no responda.
 * - Día 1 de campaña: mensaje inicial. Día 2: insistencia nivel 1. Día 3: nivel 2. Y así.
 * - Un envío por horario: si ya se le escribió en el horario actual, no se repite. Los horarios
 *   que pasaron sin envío (sistema apagado) no se recuperan; se envía solo el más reciente.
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

  return campaignDayIndex === 0
    ? { kind: 'INITIAL' }
    : { kind: 'INSISTENCE', insistenceNumber: campaignDayIndex };
};
