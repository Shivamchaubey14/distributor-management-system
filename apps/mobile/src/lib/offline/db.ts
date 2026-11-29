/**
 * The phone's own database (ARCHITECTURE §7, ADR-09: expo-sqlite): the last
 * data read from the API, so screens open offline, and the outbox of changes
 * waiting to be sent. No tokens or secrets are kept here; signing out wipes it.
 *
 *   cache   key → JSON (a store's data as last read) and when it was read
 *   outbox  one queued change: its id (also the Idempotency-Key), type, payload,
 *           status, attempts, when to try next, the last error, what it waits for
 */
import * as SQLite from 'expo-sqlite';

let opening: Promise<SQLite.SQLiteDatabase> | null = null;

export function db(): Promise<SQLite.SQLiteDatabase> {
  opening ??= (async () => {
    const d = await SQLite.openDatabaseAsync('dms.db');
    await d.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS cache (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS outbox (
        id TEXT PRIMARY KEY NOT NULL,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        nextAttemptAt INTEGER NOT NULL DEFAULT 0,
        lastError TEXT,
        lastTriedAt TEXT,
        dependsOn TEXT,
        createdAt TEXT NOT NULL
      );
    `);
    return d;
  })();
  return opening;
}

/** Keep the latest copy of something read from the API. */
export async function cachePut(key: string, value: unknown) {
  const d = await db();
  await d.runAsync(
    'INSERT OR REPLACE INTO cache (key, value, updatedAt) VALUES (?, ?, ?)',
    key,
    JSON.stringify(value),
    new Date().toISOString(),
  );
}

/** The kept copy and when it was read, or null. */
export async function cacheGet<T>(key: string): Promise<{ value: T; updatedAt: string } | null> {
  const d = await db();
  const row = await d.getFirstAsync<{ value: string; updatedAt: string }>(
    'SELECT value, updatedAt FROM cache WHERE key = ?',
    key,
  );
  return row ? { value: JSON.parse(row.value) as T, updatedAt: row.updatedAt } : null;
}

/** Signing out: nothing of this person's stays on the phone. */
export async function wipe() {
  const d = await db();
  await d.execAsync('DELETE FROM cache; DELETE FROM outbox;');
}
