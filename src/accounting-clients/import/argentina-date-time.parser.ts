/** Argentina no usa horario de verano: siempre UTC-3. */
const ARGENTINA_UTC_OFFSET_HOURS = 3;

const DATE_TIME_PATTERN =
  /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

interface WallClock {
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
  seconds: number;
}

const isValidWallClock = ({
  year,
  month,
  day,
  hours,
  minutes,
  seconds,
}: WallClock): boolean => {
  const calendarDay = new Date(Date.UTC(year, month - 1, day));
  return (
    calendarDay.getUTCFullYear() === year &&
    calendarDay.getUTCMonth() === month - 1 &&
    calendarDay.getUTCDate() === day &&
    hours <= 23 &&
    minutes <= 59 &&
    seconds <= 59
  );
};

/** Convierte una hora "de pared" argentina al instante UTC correspondiente. */
const fromArgentinaWallClock = (wall: WallClock): Date | null => {
  if (!isValidWallClock(wall)) return null;
  const { year, month, day, hours, minutes, seconds } = wall;
  return new Date(
    Date.UTC(
      year,
      month - 1,
      day,
      hours + ARGENTINA_UTC_OFFSET_HOURS,
      minutes,
      seconds,
    ),
  );
};

/**
 * Interpreta una fecha y hora de planilla como hora de Argentina.
 * - Texto "dd/mm/aaaa hh:mm" (formato del listado de Contadores).
 * - Date de Excel: exceljs entrega la hora "de pared" en UTC; se reinterpreta como hora argentina.
 * Vacío o inválido: null.
 */
export const parseArgentinaDateTime = (value: unknown): Date | null => {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return fromArgentinaWallClock({
      year: value.getUTCFullYear(),
      month: value.getUTCMonth() + 1,
      day: value.getUTCDate(),
      hours: value.getUTCHours(),
      minutes: value.getUTCMinutes(),
      seconds: value.getUTCSeconds(),
    });
  }

  const match = DATE_TIME_PATTERN.exec(
    typeof value === 'string' ? value.trim() : '',
  );
  if (!match) return null;

  const [day, month, year, hours, minutes, seconds] = match
    .slice(1)
    .map((part) => Number(part ?? 0));
  return fromArgentinaWallClock({ year, month, day, hours, minutes, seconds });
};
