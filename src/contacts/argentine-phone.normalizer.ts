const AR_COUNTRY_CODE = '54';
const AR_MOBILE_PREFIX = '9';
const AR_NATIONAL_LENGTH = 10;

/**
 * Quita el "15" de celulares escritos en formato local (ej. 11 15 1234-5678 -> 11 1234-5678).
 * Prueba códigos de área de 2, 3 y 4 dígitos.
 */
const removeLocalMobilePrefix = (national: string): string | null => {
  for (const areaLength of [2, 3, 4]) {
    if (national.slice(areaLength, areaLength + 2) === '15') {
      const candidate =
        national.slice(0, areaLength) + national.slice(areaLength + 2);
      if (candidate.length === AR_NATIONAL_LENGTH) return candidate;
    }
  }
  return null;
};

/**
 * Normaliza un celular argentino al formato que usa WhatsApp: +549 + código de área + número.
 * Acepta formatos habituales de planillas: "+54 9 11 1234-5678", "011 15 1234-5678",
 * "11 1234 5678", "5491112345678". Devuelve null si el número no es válido.
 */
export const normalizeArgentinePhone = (
  raw: string | number | null | undefined,
): string | null => {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return null;

  if (digits.startsWith('00')) digits = digits.slice(2);

  if (digits.startsWith(AR_COUNTRY_CODE + AR_MOBILE_PREFIX)) {
    digits = digits.slice(3);
  } else if (digits.startsWith(AR_COUNTRY_CODE) && digits.length >= 12) {
    digits = digits.slice(2);
  }

  if (digits.startsWith('0')) digits = digits.slice(1);

  if (digits.length === AR_NATIONAL_LENGTH + 2) {
    const withoutLocalPrefix = removeLocalMobilePrefix(digits);
    if (withoutLocalPrefix) digits = withoutLocalPrefix;
  }

  if (digits.length !== AR_NATIONAL_LENGTH) return null;

  return `+${AR_COUNTRY_CODE}${AR_MOBILE_PREFIX}${digits}`;
};
