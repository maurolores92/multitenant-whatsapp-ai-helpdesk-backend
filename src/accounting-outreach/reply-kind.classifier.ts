import { extractCounterValues } from './counter-reading.parser';

/** Qué trajo la respuesta de un Cliente Contador. */
export type AccountingReplyKind =
  | { kind: 'COUNTER'; counters: number[] }
  | { kind: 'MEDIA' }
  | { kind: 'NO_DATA' };

/** Foto, documento o video: lo revisa un operador. Stickers (webp) y audios no cuentan. */
const REVIEWABLE_MEDIA = /^(image\/(?!webp)|video\/|application\/)/i;

/** Texto que pone el sistema cuando el adjunto no trae epígrafe, ej. "[Documento: IMG_20261223.pdf]". */
const MEDIA_PLACEHOLDER = /^\[[^\]]*\]$/;

/**
 * Clasifica la respuesta: contador escrito (en el texto o en el epígrafe de la foto),
 * foto/archivo para revisar a mano, o respuesta sin dato (texto sin número, audio, sticker).
 */
export const classifyAccountingReply = (
  text: string | undefined,
  mediaType?: string | null,
): AccountingReplyKind => {
  const trimmed = text?.trim() ?? '';
  // Los nombres de archivo traen fechas y números que no son contadores
  const counters =
    mediaType && MEDIA_PLACEHOLDER.test(trimmed)
      ? []
      : extractCounterValues(trimmed);

  if (counters.length > 0) return { kind: 'COUNTER', counters };
  if (mediaType && REVIEWABLE_MEDIA.test(mediaType)) return { kind: 'MEDIA' };
  return { kind: 'NO_DATA' };
};
