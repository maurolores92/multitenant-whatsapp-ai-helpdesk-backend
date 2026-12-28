export interface EquipmentCodeCandidate {
  code: string;
  /** El cliente lo presentó como ID o serie del equipo (no es un número suelto dentro del mensaje). */
  isExplicit: boolean;
}

const MAX_CANDIDATES = 4;

/** "ID 4471", "equipo n° 4471", "la máquina es la 4471". */
const LABELED_ID =
  /(?<![\p{L}\d])(?:id|equipo|m[aá]quina|interno|etiqueta)\s*(?:n(?:ro|[°º])?\.?\s*)?(?:es\s+)?(?:el\s+|la\s+)?[:#-]?\s*(\d{3,6})(?![\p{L}\d]|[.,]\d)/giu;
/** "serie: ABC123", "S/N ABC123". */
const LABELED_SERIAL =
  /(?<![\p{L}\d])(?:serie|s\/n|sn)\s*(?:n(?:ro|[°º])?\.?\s*)?(?:es\s+)?[:#-]?\s*([a-z\d-]*\d[a-z\d-]*)/giu;
/** Serie sin rótulo: letras y números mezclados, de 7 a 20 caracteres. */
const BARE_SERIAL =
  /(?<![\p{L}\d-])(?=[a-z\d-]*\d)(?=[a-z\d-]*[a-z])[a-z\d-]{7,20}(?![\p{L}\d-])/giu;
/** Los ID de la empresa tienen 4 dígitos. */
const BARE_ID = /(?<![\p{L}\d.,-]|\d\s)#?(\d{4})(?![\p{L}\d]|[.,-]\d|\s\d)/gu;
const ONLY_ID_MESSAGE = /^[^\p{L}\d]*(\d{4})[^\p{L}\d]*$/u;

/** Lo que precede a un número que seguro no es un ID: código de error, dirección o AnyDesk. */
const NOT_AN_ID_CONTEXT =
  /(?:\b(?:error|sc)\s*(?:n[°º]?\s*)?[:#-]?\s*|\b(?:calle|avenida|av\.?|altura|direcci[oó]n|anydesk|tel[eé]fono|celular)\b[^,;\n]{0,30})$/iu;

const isErrorCode = (code: string) => /^0x/i.test(code);

const codesFromText = (text: string): EquipmentCodeCandidate[] => {
  const onlyId = ONLY_ID_MESSAGE.exec(text)?.[1];
  const serials = [
    ...Array.from(text.matchAll(LABELED_SERIAL), (m) => m[1]).filter(
      (code) => code.length >= 5,
    ),
    ...Array.from(text.matchAll(BARE_SERIAL), (m) => m[0]),
  ].filter((code) => !isErrorCode(code));
  const looseIds = Array.from(text.matchAll(BARE_ID))
    .filter((m) => !NOT_AN_ID_CONTEXT.test(text.slice(0, m.index)))
    .map((m) => m[1]);

  return [
    ...(onlyId ? [{ code: onlyId, isExplicit: true }] : []),
    ...Array.from(text.matchAll(LABELED_ID), (m) => ({
      code: m[1],
      isExplicit: true,
    })),
    ...serials.map((code) => ({ code, isExplicit: true })),
    ...looseIds.map((code) => ({ code, isExplicit: false })),
  ];
};

/**
 * Códigos de equipo que pueden figurar en los mensajes del cliente. Un número suelto (la altura de una calle,
 * un modelo) queda como posible: nunca alcanza para dar por identificado el equipo.
 */
export const extractEquipmentCodes = (
  texts: string[],
): EquipmentCodeCandidate[] => {
  const byCode = new Map<string, EquipmentCodeCandidate>();
  for (const candidate of texts.filter(Boolean).flatMap(codesFromText)) {
    const isExplicit =
      candidate.isExplicit || byCode.get(candidate.code)?.isExplicit === true;
    byCode.set(candidate.code, { code: candidate.code, isExplicit });
  }

  return Array.from(byCode.values())
    .sort((a, b) => Number(b.isExplicit) - Number(a.isExplicit))
    .slice(0, MAX_CANDIDATES);
};
