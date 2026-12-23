/** Fechas ("23/12", "23-12-2026"): no son contadores, se quitan antes de buscar números. */
const DATE_PATTERN = /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g;

/** Número entero, con o sin separador de miles ("45.320", "45,320" o "45320"). */
const NUMBER_PATTERN =
  /(?<![\d.,])(?:\d{1,3}(?:[.,]\d{3})+|\d+)(?![\d]|[.,]\d)/g;

const MIN_DIGITS = 3;
const MAX_DIGITS = 9;

/**
 * Contadores de páginas que el cliente escribió en su mensaje: números enteros de 3 a 9 cifras, sin repetir.
 * Ignora fechas, horas y números cortos ("2 equipos"). Si no hay ninguno, devuelve [].
 */
export const extractCounterValues = (text?: string | null): number[] => {
  if (!text) return [];
  const withoutDates = text.replace(DATE_PATTERN, ' ');
  const matches: string[] = withoutDates.match(NUMBER_PATTERN) ?? [];
  const values = matches
    .map((raw) => raw.replace(/[.,]/g, ''))
    .filter(
      (digits) => digits.length >= MIN_DIGITS && digits.length <= MAX_DIGITS,
    )
    .map(Number);
  return [...new Set(values)];
};

/** Contadores para mostrar al cliente: "45.320 y 12.004". */
export const formatCounterValues = (values: number[]) => {
  const formatted = values.map((value) => value.toLocaleString('es-AR'));
  return formatted.length > 1
    ? `${formatted.slice(0, -1).join(', ')} y ${formatted[formatted.length - 1]}`
    : (formatted[0] ?? '');
};
