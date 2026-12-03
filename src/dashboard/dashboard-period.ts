import {
  argentinaInstant,
  readArgentinaClock,
} from '../accounting-outreach/argentina-clock';

/** Argentina no usa horario de verano: siempre UTC-3. */
const ARGENTINA_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Día del calendario argentino de un instante: "aaaa-mm-dd". */
export const argentinaDayKey = (date: Date): string =>
  new Date(date.getTime() - ARGENTINA_OFFSET_MS).toISOString().slice(0, 10);

/** Inicio (00:00 hora argentina) del día actual. */
export const startOfArgentinaDay = (now: Date): Date => {
  const clock = readArgentinaClock(now);
  return argentinaInstant(clock.monthKey, clock.day, 0);
};

/** Inicio (día 1, 00:00 hora argentina) del mes actual. */
export const startOfArgentinaMonth = (now: Date): Date =>
  argentinaInstant(readArgentinaClock(now).monthKey, 1, 0);

/** Los últimos N días del calendario argentino, del más antiguo a hoy. */
export const lastArgentinaDayKeys = (now: Date, days: number): string[] =>
  Array.from({ length: days }, (_, index) =>
    argentinaDayKey(new Date(now.getTime() - (days - 1 - index) * DAY_MS)),
  );
