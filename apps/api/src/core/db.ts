/**
 * The database client (Prisma 7 with the MariaDB/MySQL driver adapter,
 * ADR-10). One pool per process; times are exchanged in UTC (DATETIME(3)
 * columns hold UTC, DATABASE_DESIGN.md §1).
 */
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client';

export type Db = PrismaClient;

/**
 * Pool settings from a mysql:// URL (credentials may be URL-encoded).
 *
 * MySQL 8 authenticates with caching_sha2_password: on a non-TLS connection,
 * until the server has cached the user's password (e.g. after every MySQL
 * restart), the client must fetch the server's RSA key to send it. The
 * driver refuses that by default, so allow it unless the URL opts out with
 * `?allowPublicKeyRetrieval=false`.
 */
export function poolConfig(url: string, connectionLimit = 10) {
  const u = new URL(url);
  if (u.protocol !== 'mysql:' && u.protocol !== 'mariadb:')
    throw new Error('DATABASE_URL must be a mysql:// URL');
  return {
    allowPublicKeyRetrieval: u.searchParams.get('allowPublicKeyRetrieval') !== 'false',
    host: u.hostname,
    port: u.port ? Number(u.port) : 3306,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ''),
    connectionLimit,
    timezone: 'Z',
  };
}

export function createDb(url: string, connectionLimit?: number): Db {
  return new PrismaClient({ adapter: new PrismaMariaDb(poolConfig(url, connectionLimit)) });
}

/** Readiness probe: the database answers a trivial query. */
export const databaseProbe = (db: Db) => async () => {
  await db.$queryRaw`SELECT 1`;
};
