/**
 * Prisma CLI configuration (Prisma 7): where the schema and migrations live
 * and which databases migrations use. DATABASE_URL and SHADOW_DATABASE_URL
 * come from apps/api/.env (local) or the environment (servers).
 */
import { defineConfig } from 'prisma/config';

process.loadEnvFile?.('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
    ...(process.env.SHADOW_DATABASE_URL
      ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL }
      : {}),
  },
});
