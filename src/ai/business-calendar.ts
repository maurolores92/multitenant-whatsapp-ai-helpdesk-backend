const TIME_ZONE = 'America/Argentina/Buenos_Aires';
const OPENING_HOUR = 8;
const CLOSING_HOUR = 18;

/** Fecha del calendario argentino, "aaaa-mm-dd". */
export const argentinaDate = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

/** Si la empresa atiende en este momento: lunes a viernes de 8 a 18, salvo los feriados que haya cargado. */
export const describeBusinessHours = (
  now: Date,
  holidayName?: string | null,
): string => {
  if (holidayName) {
    return `FUERA DE HORARIO LABORAL: HOY ES FERIADO (${holidayName}) y no se atiende. Al informar el horario, aclarale al cliente que hoy es feriado`;
  }

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    weekday: 'short',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const read = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const hour = Number(read('hour'));
  const isOpen =
    !['Sat', 'Sun'].includes(read('weekday')) &&
    hour >= OPENING_HOUR &&
    hour < CLOSING_HOUR;

  return isOpen
    ? 'EN HORARIO LABORAL (L-V 08:00 a 18:00 hs)'
    : 'FUERA DE HORARIO LABORAL';
};
