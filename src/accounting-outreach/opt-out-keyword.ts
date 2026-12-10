export type OptOutKeyword = 'OPT_OUT' | 'OPT_IN';

/** Palabra que responde el cliente para dejar de recibir los recordatorios. */
export const OPT_OUT_WORD = 'BAJA';
/** Palabra que responde el cliente para volver a recibirlos. */
export const OPT_IN_WORD = 'ALTA';

export const OPT_OUT_CONFIRMATION = `Listo, no te vamos a enviar más recordatorios por este medio. Si querés volver a recibirlos, respondé ${OPT_IN_WORD}.`;
export const OPT_IN_CONFIRMATION = `Listo, volvés a recibir nuestros recordatorios. Si no querés recibirlos, respondé ${OPT_OUT_WORD}.`;

/** Minúsculas, sin tildes, sin signos ni emojis y con un solo espacio entre palabras. */
const normalize = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Detección estricta: solo cuenta si el mensaje es únicamente la palabra clave (sin distinguir mayúsculas,
 * tildes ni signos). "Baja", "BAJA!!" o " baja. " dan de baja; "ya les mandé, dennos de baja" no.
 */
export const parseOptOutKeyword = (
  text: string | null | undefined,
): OptOutKeyword | null => {
  const normalized = normalize(text ?? '');
  if (normalized === OPT_OUT_WORD.toLowerCase()) return 'OPT_OUT';
  if (normalized === OPT_IN_WORD.toLowerCase()) return 'OPT_IN';
  return null;
};
