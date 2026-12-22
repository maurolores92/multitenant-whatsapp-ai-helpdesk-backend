/**
 * Contraseña de los usuarios iniciales (Superadmin y Admin de compañía), tomada de
 * `SEED_ADMIN_PASSWORD`. Devuelve null si falta o en producción, donde nunca se crean.
 */
export const readBaseUsersPassword = (
  env: NodeJS.ProcessEnv = process.env,
): string | null => {
  if (env.NODE_ENV === 'production') return null;
  return env.SEED_ADMIN_PASSWORD?.trim() || null;
};
