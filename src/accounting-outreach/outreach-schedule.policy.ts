import {
  ArgentinaClock,
  argentinaInstant,
  daysInMonth,
  parseTimeOfDay,
  readArgentinaClock,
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
  /** Ya mandó el contador este mes: no se le escribe más en el ciclo */
  counterReceivedAt?: Date | null;
  /** Respondió en el ciclo. Un operador lo vuelve a No para que reciba los mensajes de nuevo (incluso hoy) */
  hasReplied?: boolean;
  /** Última respuesta: si respondió hoy sin el contador, se le vuelve a escribir recién mañana */
  lastReplyAt?: Date | null;
  lastAiMessageAt: Date | null;
  cycleMonth: string | null;
  /** Nivel del último mensaje programado del ciclo (0 = inicial, N = insistencia N); null: todavía ninguno */
  lastOutreachLevel?: number | null;
  /** Pidió la baja: no se le envía nada */
  optedOutAt?: Date | null;
}

/** Día más alto que se puede elegir para la campaña: tiene que entrar en un mes de 31 días. */
export const MAX_CAMPAIGN_DAY = 31;

/**
 * Días de la campaña en un mes dado. Si el mes es más corto que el último día configurado
 * (ej. del 29 al 31 en febrero), la campaña se adelanta para terminar el último día del mes,
 * con la misma cantidad de días.
 */
export const campaignWindow = (
  settings: Pick<OutreachScheduleSettings, 'firstSendDay' | 'sendDays'>,
  monthKey: string,
): { firstDay: number; lastDay: number } => {
  const monthDays = daysInMonth(monthKey);
  const lastDay = Math.min(
    settings.firstSendDay + settings.sendDays - 1,
    monthDays,
  );
  const firstDay = Math.max(
    1,
    Math.min(settings.firstSendDay, lastDay - settings.sendDays + 1),
  );
  return { firstDay, lastDay };
};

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
 * - Inactivos, dados de baja, quienes ya mandaron el contador este mes o de otro ciclo: nada.
 * - Si respondió hoy sin mandar el contador: nada por hoy; al día siguiente se le vuelve a escribir.
 *   Si un operador vuelve "Respondió" a No, se le escribe en el próximo horario aunque haya respondido hoy.
 * - La campaña dura `sendDays` días desde `firstSendDay` (en meses cortos se adelanta, ver campaignWindow)
 *   y se escribe en cada horario configurado
 *   (ej. 09:00, 13:00 y 17:00) mientras el cliente no responda.
 * - Cada horario manda el mensaje siguiente: 1.º inicial, 2.º insistencia nivel 1, 3.º insistencia nivel 2, etc.
 *   No hay tope de mensajes: el límite son los horarios configurados.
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
    client.counterReceivedAt ||
    client.cycleMonth !== clock.monthKey
  )
    return null;
  // La pausa del día solo vale mientras siga marcado "respondió": si un operador lo reinicia, se le escribe hoy
  if (
    client.hasReplied &&
    client.lastReplyAt &&
    readArgentinaClock(client.lastReplyAt).dayNumber === clock.dayNumber
  )
    return null;

  const { firstDay, lastDay } = campaignWindow(settings, clock.monthKey);
  if (clock.day < firstDay || clock.day > lastDay) return null;

  const slotMinutes = latestReachedSlot(settings.sendTimes, clock);
  if (slotMinutes === null) return null;

  const slotStart = argentinaInstant(clock.monthKey, clock.day, slotMinutes);
  if (client.lastAiMessageAt && client.lastAiMessageAt >= slotStart)
    return null;

  const nextLevel = (client.lastOutreachLevel ?? -1) + 1;

  return nextLevel === 0
    ? { kind: 'INITIAL' }
    : { kind: 'INSISTENCE', insistenceNumber: nextLevel };
};
