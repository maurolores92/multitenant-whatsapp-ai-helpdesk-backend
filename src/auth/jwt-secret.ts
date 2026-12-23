/**
 * Valores que alguna vez estuvieron publicados en el repositorio: cualquiera que los vea
 * podría firmar sesiones con ellos, así que no se aceptan en ningún entorno.
 */
const KNOWN_JWT_SECRETS = new Set([
  'super-secret-jwt-key-change-in-production',
  'change-this-secret-in-coolify',
  'tu-clave-secreta-jwt-super-segura',
]);

/**
 * Clave con la que se firman y verifican las sesiones. Sale solo de la variable de entorno
 * JWT_SECRET: el backend no arranca si falta o tiene un valor de ejemplo (también en desarrollo).
 */
export function resolveJwtSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.JWT_SECRET?.trim() ?? '';

  if (!secret || KNOWN_JWT_SECRETS.has(secret)) {
    throw new Error(
      'JWT_SECRET falta o tiene un valor de ejemplo. Cargá un valor propio, largo y aleatorio ' +
        '(por ejemplo, la salida de: openssl rand -base64 48): en Coolify para producción y en backend/.env para desarrollo.',
    );
  }

  return secret;
}
