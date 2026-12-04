import { PrismaPg } from '@prisma/adapter-pg';
import { syncDatabaseUrlEnv } from './database-url';

/** Prisma 6 cortaba a los 5 s un intento de conexión colgado; el driver pg por defecto espera sin límite. */
const CONNECTION_TIMEOUT_MS = 5_000;

/**
 * Adaptador de PostgreSQL que exige Prisma 7 (cliente sin motor Rust).
 * Usa la misma URL que el resto del sistema: POSTGRES_* si está POSTGRES_HOST, o DATABASE_URL.
 */
export const createPostgresAdapter = () => {
  const connectionString = syncDatabaseUrlEnv();
  if (!connectionString) {
    throw new Error(
      'Falta la conexión a PostgreSQL: definí DATABASE_URL o POSTGRES_HOST.',
    );
  }

  return new PrismaPg({
    connectionString,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
  });
};
