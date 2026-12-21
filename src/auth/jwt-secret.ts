const DEVELOPMENT_JWT_SECRET = 'super-secret-jwt-key-change-in-production';

/** Valores publicados en el repositorio: cualquiera que lo vea podría firmar sesiones con ellos. */
const KNOWN_JWT_SECRETS = new Set([
  DEVELOPMENT_JWT_SECRET,
  'change-this-secret-in-coolify',
  'tu-clave-secreta-jwt-super-segura',
]);

/**
 * Clave con la que se firman y verifican las sesiones. En producción falla si
 * falta o es un valor de ejemplo; en desarrollo usa un valor por defecto.
 */
export function resolveJwtSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.JWT_SECRET?.trim() ?? '';

  if (
    env.NODE_ENV === 'production' &&
    (!secret || KNOWN_JWT_SECRETS.has(secret))
  ) {
    throw new Error(
      'JWT_SECRET falta o tiene un valor de ejemplo. Cargá en Coolify un valor propio, largo y aleatorio ' +
        '(por ejemplo, la salida de: openssl rand -base64 48) y volvé a desplegar.',
    );
  }

  return secret || DEVELOPMENT_JWT_SECRET;
}
