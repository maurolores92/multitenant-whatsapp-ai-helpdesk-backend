import { CollectionPaymentMethod } from '@prisma/client';
import {
  parseTimeOfDay,
  readArgentinaClock,
} from '../accounting-outreach/argentina-clock';
import { toAmount } from './account-statement.mapper';

/** Horario de cobro a domicilio: lunes a viernes de 08:00 a 18:00 (hora argentina). */
export const COLLECTION_HOURS = { from: '08:00', to: '18:00' } as const;
export const COLLECTION_WEEKDAYS = [1, 2, 3, 4, 5] as const;
export const COLLECTION_HOURS_LABEL = 'lunes a viernes de 08:00 a 18:00';
/** Hasta cuántos días hacia adelante se puede coordinar una visita. */
export const MAX_DAYS_AHEAD = 30;
/** Si la visita es hoy, la franja tiene que terminar al menos una hora después de ahora. */
const MIN_MINUTES_BEFORE_END = 60;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_NAMES = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

export const COLLECTION_VISIT_MARKER = 'COLLECTION_VISIT_JSON:';

/** Lo que la IA pide registrar, tal como lo escribe (sin validar). */
export interface CollectionVisitRequest {
  date?: unknown;
  timeFrom?: unknown;
  timeTo?: unknown;
  address?: unknown;
  contactName?: unknown;
  contactPhone?: unknown;
  paymentMethod?: unknown;
  amount?: unknown;
  notes?: unknown;
}

/** Visita lista para guardar. */
export interface CollectionVisitData {
  scheduledDate: Date;
  timeFrom: string;
  timeTo: string;
  address: string;
  contactName: string;
  contactPhone: string | null;
  paymentMethod: CollectionPaymentMethod;
  amount: number;
  notes: string | null;
}

export type CollectionVisitValidation =
  { ok: true; visit: CollectionVisitData } | { ok: false; reason: string };

/** Busca el cierre del objeto JSON que empieza en `start` (respeta llaves dentro de textos). */
const findJsonEnd = (text: string, start: number): number => {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (char === '\\') index++;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return index;
  }
  return -1;
};

/**
 * Separa la marca de visita de la respuesta de la IA. La marca nunca llega al cliente: se quita aunque
 * su JSON esté mal escrito (en ese caso `request` queda en null y `malformed` en true).
 */
export const extractCollectionVisit = (
  rawText: string,
): {
  text: string;
  request: CollectionVisitRequest | null;
  malformed: boolean;
} => {
  const markerIndex = rawText.indexOf(COLLECTION_VISIT_MARKER);
  if (markerIndex === -1) {
    return { text: rawText, request: null, malformed: false };
  }

  const jsonStart = rawText.indexOf('{', markerIndex);
  const jsonEnd = jsonStart === -1 ? -1 : findJsonEnd(rawText, jsonStart);
  const cutEnd =
    jsonEnd === -1
      ? (() => {
          const lineEnd = rawText.indexOf('\n', markerIndex);
          return lineEnd === -1 ? rawText.length : lineEnd;
        })()
      : jsonEnd + 1;
  const text = `${rawText.slice(0, markerIndex)}${rawText.slice(cutEnd)}`
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (jsonEnd === -1) return { text, request: null, malformed: true };
  try {
    const parsed: unknown = JSON.parse(rawText.slice(jsonStart, jsonEnd + 1));
    return parsed && typeof parsed === 'object'
      ? { text, request: parsed, malformed: false }
      : { text, request: null, malformed: true };
  } catch {
    return { text, request: null, malformed: true };
  }
};

const cleanText = (value: unknown, max: number): string =>
  typeof value === 'string'
    ? value.trim().replace(/\s+/g, ' ').slice(0, max)
    : '';

/** "efectivo", "cheque" o "transferencia" (en español o en inglés). */
export const parsePaymentMethod = (
  value: unknown,
): CollectionPaymentMethod | null => {
  const method = cleanText(value, 40)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (['efectivo', 'cash'].includes(method))
    return CollectionPaymentMethod.CASH;
  if (['cheque', 'check', 'cheques'].includes(method)) {
    return CollectionPaymentMethod.CHECK;
  }
  if (
    ['transferencia', 'transfer', 'transferencia bancaria'].includes(method)
  ) {
    return CollectionPaymentMethod.TRANSFER;
  }
  return null;
};

/** "2027-01-05" -> número de día absoluto (mismo criterio que el reloj argentino), o null. */
const parseDayNumber = (value: unknown): number | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanText(value, 10));
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    return null;
  return time / DAY_MS;
};

const isCollectionWeekday = (dayNumber: number): boolean =>
  (COLLECTION_WEEKDAYS as readonly number[]).includes(
    new Date(dayNumber * DAY_MS).getUTCDay(),
  );

const formatDay = (dayNumber: number): string => {
  const date = new Date(dayNumber * DAY_MS);
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${WEEKDAY_NAMES[date.getUTCDay()]} ${dd}/${mm}/${date.getUTCFullYear()}`;
};

const isoDay = (dayNumber: number): string =>
  new Date(dayNumber * DAY_MS).toISOString().slice(0, 10);

/**
 * Próximos días en los que se puede cobrar, para que la IA ofrezca fechas reales. Hoy cuenta solo si
 * todavía queda al menos una hora del horario de cobro.
 */
export const nextCollectionDays = (
  now: Date,
  count = 6,
): Array<{ date: string; label: string }> => {
  const clock = readArgentinaClock(now);
  const closing = parseTimeOfDay(COLLECTION_HOURS.to) as number;
  const days: Array<{ date: string; label: string }> = [];
  let day =
    clock.minutes <= closing - MIN_MINUTES_BEFORE_END
      ? clock.dayNumber
      : clock.dayNumber + 1;
  while (days.length < count) {
    if (isCollectionWeekday(day)) {
      days.push({ date: isoDay(day), label: formatDay(day) });
    }
    day++;
  }
  return days;
};

/**
 * Valida la visita que pidió registrar la IA contra el horario de cobro y el saldo del cliente. Si algo
 * no cumple, devuelve el motivo (para derivar a una persona en vez de registrar algo incorrecto).
 */
export const validateCollectionVisit = (
  request: CollectionVisitRequest,
  context: { now: Date; balance: number; fiscalAddress: string | null },
): CollectionVisitValidation => {
  const fail = (reason: string): CollectionVisitValidation => ({
    ok: false,
    reason,
  });

  const day = parseDayNumber(request.date);
  if (day === null)
    return fail('La IA no indicó una fecha válida para la visita de cobro');
  const clock = readArgentinaClock(context.now);
  if (day < clock.dayNumber)
    return fail('La fecha de la visita de cobro ya pasó');
  if (day > clock.dayNumber + MAX_DAYS_AHEAD) {
    return fail(`La visita de cobro supera los ${MAX_DAYS_AHEAD} días`);
  }
  if (!isCollectionWeekday(day)) {
    return fail(
      'La visita de cobro cae fuera de los días de cobro (lunes a viernes)',
    );
  }

  const timeFrom = cleanText(request.timeFrom, 5);
  const timeTo = cleanText(request.timeTo, 5);
  const from = parseTimeOfDay(timeFrom);
  const to = parseTimeOfDay(timeTo);
  const opening = parseTimeOfDay(COLLECTION_HOURS.from) as number;
  const closing = parseTimeOfDay(COLLECTION_HOURS.to) as number;
  if (from === null || to === null || from >= to) {
    return fail('La franja horaria de la visita de cobro no es válida');
  }
  if (from < opening || to > closing) {
    return fail(
      `La franja de la visita de cobro está fuera del horario (${COLLECTION_HOURS_LABEL})`,
    );
  }
  if (day === clock.dayNumber && to - clock.minutes < MIN_MINUTES_BEFORE_END) {
    return fail(
      'La franja de la visita de cobro de hoy ya terminó o está por terminar',
    );
  }

  const paymentMethod = parsePaymentMethod(request.paymentMethod);
  if (!paymentMethod)
    return fail('La IA no indicó la forma de pago de la visita');

  const contactName = cleanText(request.contactName, 120);
  if (!contactName)
    return fail('Falta la persona que atiende la visita de cobro');

  const address =
    cleanText(request.address, 300) || context.fiscalAddress || '';
  if (!address) return fail('Falta la dirección de la visita de cobro');

  const balance = toAmount(context.balance);
  if (balance <= 0)
    return fail('El cliente no registra saldo pendiente para cobrar');
  const requested =
    request.amount === undefined ||
    request.amount === null ||
    request.amount === ''
      ? balance
      : toAmount(request.amount);
  if (requested <= 0)
    return fail('El monto a cobrar de la visita no es válido');
  if (requested > balance + 0.01) {
    return fail('El monto a cobrar supera el saldo pendiente del cliente');
  }

  return {
    ok: true,
    visit: {
      scheduledDate: new Date(day * DAY_MS),
      timeFrom,
      timeTo,
      address,
      contactName,
      contactPhone: cleanText(request.contactPhone, 40) || null,
      paymentMethod,
      amount: requested,
      notes: cleanText(request.notes, 500) || null,
    },
  };
};
