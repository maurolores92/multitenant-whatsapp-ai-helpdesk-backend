import 'dotenv/config';
import { defineConfig } from 'prisma/config';

/**
 * Configuración de la CLI de Prisma 7 (db push, generate, seed).
 * Prisma 7 ya no lee .env por sí mismo: lo carga dotenv. En Docker el CMD arma DATABASE_URL
 * desde POSTGRES_* antes de `prisma db push`. `generate` no necesita conexión.
 * Autocontenido a propósito: en la imagen de Docker no existe src/ (solo dist/).
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    seed: 'ts-node prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
