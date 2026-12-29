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

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Segundos de horario laboral entre dos instantes (hora argentina, lunes a viernes, sin los feriados que
 * cargó la empresa). Una derivación de las 17:50 respondida a las 8:05 del día siguiente suma 15 minutos.
 */
export const businessSecondsBetween = (
  from: Date,
  to: Date,
  hours: WorkHours,
  holidays: ReadonlySet<string> = new Set(),
): number => {
  const end = to.getTime() - ARGENTINA_OFFSET_MS;
  let cursor = from.getTime() - ARGENTINA_OFFSET_MS;
  let total = 0;
  while (cursor < end) {
    const dayStart = Math.floor(cursor / DAY_MS) * DAY_MS;
    const day = new Date(dayStart);
    const weekday = day.getUTCDay();
    const isWorkday =
      weekday !== 0 &&
      weekday !== 6 &&
      !holidays.has(day.toISOString().slice(0, 10));
    if (isWorkday) {
      const open = dayStart + hours.startMinutes * 60_000;
      const close = dayStart + hours.endMinutes * 60_000;
      const span = Math.min(end, close) - Math.max(cursor, open);
      if (span > 0) total += span;
    }
    cursor = dayStart + DAY_MS;
  }
  return Math.round(total / 1000);
};
