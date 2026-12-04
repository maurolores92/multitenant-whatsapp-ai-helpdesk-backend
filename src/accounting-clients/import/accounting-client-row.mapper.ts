import { AccountingReplyOrigin } from '@prisma/client';
import { normalizeArgentinePhone } from '../../contacts/argentine-phone.normalizer';
import { parseArgentinaDateTime } from './argentina-date-time.parser';

/** Columnas del listado de Contadores (los encabezados se comparan sin acentos ni mayúsculas). */
export const ACCOUNTING_SHEET_COLUMNS = {
  phone: 'telefono',
  name: 'nombre',
  replied: 'respondio',
  replyDate: 'fecha_respuesta',
  lastSentAt: 'ultimo_envio',
  sentCount: 'envios_count',
} as const;

export type AccountingSheetColumn = keyof typeof ACCOUNTING_SHEET_COLUMNS;
export type AccountingSheetRow = Partial<
  Record<AccountingSheetColumn, unknown>
>;

export interface ImportedAccountingClient {
  phone: string;
  name: string;
  hasReplied: boolean;
  replyOrigin: AccountingReplyOrigin | null;
  lastReplyAt: Date | null;
  lastAiMessageAt: Date | null;
  aiMessageCount: number;
  unansweredCount: number;
}

export type RowMappingResult =
  { client: ImportedAccountingClient } | { error: string };

/** Normaliza un encabezado: "Fecha_Respuesta", "Teléfono " -> "fecha_respuesta", "telefono". */
export const normalizeHeader = (header: unknown): string =>
  (typeof header === 'string' || typeof header === 'number'
    ? String(header)
    : ''
  )
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');

const toText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return value.toFixed(0);
  if (typeof value === 'string') return value.trim();
  return '';
};

const parseYesNo = (value: unknown): boolean | null => {
  const text = normalizeHeader(value);
  if (!text) return false;
  if (['si', 's', 'yes', 'true', '1'].includes(text)) return true;
  if (['no', 'n', 'false', '0'].includes(text)) return false;
  return null;
};

const parseCount = (value: unknown): number | null => {
  const text = toText(value);
  if (!text) return 0;
  const count = Number(text);
  return Number.isInteger(count) && count >= 0 ? count : null;
};

/**
 * Convierte una fila del Excel en un cliente válido o en un error legible para el reporte de importación.
 */
export const mapAccountingSheetRow = (
  row: AccountingSheetRow,
): RowMappingResult => {
  const phone = normalizeArgentinePhone(toText(row.phone));
  if (!phone)
    return { error: `Teléfono inválido: "${toText(row.phone) || 'vacío'}"` };

  const name = toText(row.name);
  if (!name) return { error: 'Falta el nombre' };

  const hasReplied = parseYesNo(row.replied);
  if (hasReplied === null)
    return {
      error: `"Respondio" debe ser SI o NO (vino "${toText(row.replied)}")`,
    };

  const aiMessageCount = parseCount(row.sentCount);
  if (aiMessageCount === null)
    return {
      error: `"Envios_Count" debe ser un número (vino "${toText(row.sentCount)}")`,
    };

  return {
    client: {
      phone,
      name,
      hasReplied,
      // La respuesta viene del Excel: no se sabe con qué mensaje respondió
      replyOrigin: hasReplied ? AccountingReplyOrigin.IMPORT : null,
      lastReplyAt: parseArgentinaDateTime(row.replyDate),
      lastAiMessageAt: parseArgentinaDateTime(row.lastSentAt),
      aiMessageCount,
      // Sin respuesta: todos los envíos registrados cuentan como insistencias pendientes
      unansweredCount: hasReplied ? 0 : aiMessageCount,
    },
  };
};
