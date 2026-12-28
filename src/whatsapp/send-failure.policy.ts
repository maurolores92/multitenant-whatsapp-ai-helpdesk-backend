/**
 * TRANSIENT: seguro que no salió y puede salir en otro intento. REJECTED: Meta lo rechazó, reintentar no sirve.
 * UNCERTAIN: se cortó la espera y pudo haber salido; reenviarlo duplicaría el mensaje.
 */
export type SendFailureKind = 'TRANSIENT' | 'REJECTED' | 'UNCERTAIN';

/** Límites de envío y fallas momentáneas que documenta Meta Cloud API. */
const TRANSIENT_META_CODES = new Set([
  1, 2, 4, 80007, 130429, 131000, 131016, 131048, 131056, 131057, 133004,
]);

/** No se llegó a conectar con Meta: el mensaje no pudo salir. */
const NOT_CONNECTED_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);

interface SendError {
  code?: string;
  syscall?: string;
  response?: {
    status?: number;
    data?: { error?: { code?: number; is_transient?: boolean } };
  };
}

export const classifySendFailure = (error: unknown): SendFailureKind => {
  const { code, syscall, response } = (error ?? {}) as SendError;
  if (!response) {
    return syscall === 'connect' || NOT_CONNECTED_CODES.has(code ?? '')
      ? 'TRANSIENT'
      : 'UNCERTAIN';
  }

  const metaError = response.data?.error;
  if (
    response.status === 429 ||
    metaError?.is_transient ||
    TRANSIENT_META_CODES.has(metaError?.code ?? NaN)
  ) {
    return 'TRANSIENT';
  }
  // Un 5xx sin el detalle de Meta viene de un intermediario: no se sabe si el mensaje llegó a salir
  return !metaError && (response.status ?? 0) >= 500 ? 'UNCERTAIN' : 'REJECTED';
};
