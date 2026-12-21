const DEFAULT_ORIGIN = 'https://helpdesk.helpcopies.com';
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

type OriginCallback = (error: Error | null, allow?: boolean) => void;

/**
 * Sitios web que pueden llamar a la API desde el navegador: los de `CORS_ORIGINS`
 * (separados por coma) o, si falta, el panel de producción. Fuera de producción
 * también se acepta localhost.
 */
export function isAllowedOrigin(
  origin: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const allowed = (env.CORS_ORIGINS?.trim() || DEFAULT_ORIGIN)
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''));
  if (allowed.includes(origin)) return true;
  return env.NODE_ENV !== 'production' && LOCAL_ORIGIN.test(origin);
}

/** Validador para HTTP y WebSocket. Sin `Origin` (webhook de Meta, monitor) no aplica CORS. */
export function corsOrigin(
  origin: string | undefined,
  callback: OriginCallback,
): void {
  callback(null, !origin || isAllowedOrigin(origin));
}
