/** Argentina no usa horario de verano: siempre UTC-3. */
const ARGENTINA_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface ArgentinaClock {
  /** Mes del ciclo "aaaa-mm" */
  monthKey: string;
  /** Día del mes (1-31) */
  day: number;
  /** Minutos desde la medianoche */
  minutes: number;
  /** Número de día absoluto (para contar días entre fechas) */
  dayNumber: number;
  /** Instante actual, para medir horas transcurridas */
  now: Date;
}

const toArgentinaShifted = (date: Date) =>
  new Date(date.getTime() - ARGENTINA_OFFSET_MS);

/** Día absoluto en calendario argentino: dos fechas del mismo día local dan el mismo número. */
export const argentinaDayNumber = (date: Date): number =>
  Math.floor(toArgentinaShifted(date).getTime() / (24 * 60 * 60 * 1000));

export const readArgentinaClock = (now: Date): ArgentinaClock => {
  const local = toArgentinaShifted(now);
  const month = String(local.getUTCMonth() + 1).padStart(2, '0');
  return {
    monthKey: `${local.getUTCFullYear()}-${month}`,
    day: local.getUTCDate(),
    minutes: local.getUTCHours() * 60 + local.getUTCMinutes(),
    dayNumber: argentinaDayNumber(now),
    now,
  };
};

/** Instante UTC de un día y hora del calendario argentino ("aaaa-mm", día, minutos desde medianoche). */
export const argentinaInstant = (
  monthKey: string,
  day: number,
  minutes: number,
): Date => {
  const [year, month] = monthKey.split('-').map(Number);
  return new Date(
    Date.UTC(year, month - 1, day, 0, minutes) + ARGENTINA_OFFSET_MS,
  );
};

/** Cantidad de días de un mes "aaaa-mm" (28 a 31). */
export const daysInMonth = (monthKey: string): number => {
  const [year, month] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
};

/** "09:30" -> 570. Devuelve null si el formato no es HH:mm válido. */
export const parseTimeOfDay = (value: string): number | null => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
