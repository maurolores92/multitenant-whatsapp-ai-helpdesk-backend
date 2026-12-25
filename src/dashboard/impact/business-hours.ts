/** Argentina no usa horario de verano: siempre UTC-3. */
const ARGENTINA_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface WorkHours {
  /** Minutos desde medianoche (hora argentina) */
  startMinutes: number;
  endMinutes: number;
}

/**
 * Fuera del horario laboral: sábado, domingo, o de lunes a viernes antes del inicio o desde el fin
 * (hora argentina). No contempla feriados.
 */
export const isOutsideWorkHours = (date: Date, hours: WorkHours): boolean => {
  const local = new Date(date.getTime() - ARGENTINA_OFFSET_MS);
  const weekday = local.getUTCDay();
  if (weekday === 0 || weekday === 6) return true;
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  return minutes < hours.startMinutes || minutes >= hours.endMinutes;
};
