import { createHmac, timingSafeEqual } from 'crypto';

const SIGNATURE_PREFIX = 'sha256=';

/** Compara dos textos en tiempo constante (no revela por tiempo de respuesta cuántos caracteres coinciden). */
const safeEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * Verifica la firma `X-Hub-Signature-256` con la que Meta firma cada aviso del webhook:
 * HMAC-SHA256 del cuerpo crudo (tal cual llegó, antes de parsear el JSON) con el App Secret.
 */
export const isValidMetaSignature = (
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean => {
  if (!rawBody || !appSecret || !signatureHeader?.startsWith(SIGNATURE_PREFIX))
    return false;

  const expected = createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');
  return safeEqual(
    signatureHeader.slice(SIGNATURE_PREFIX.length).toLowerCase(),
    expected,
  );
};

/** Handshake de suscripción del webhook (GET): modo `subscribe` y token igual al configurado. */
export const matchesVerifyToken = (
  mode: string | undefined,
  receivedToken: string | undefined,
  expectedToken: string,
): boolean =>
  mode === 'subscribe' &&
  Boolean(expectedToken) &&
  Boolean(receivedToken) &&
  safeEqual(receivedToken!, expectedToken);
