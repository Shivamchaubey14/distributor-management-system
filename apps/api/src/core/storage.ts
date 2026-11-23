/**
 * File storage (ARCHITECTURE §3, "S3-compatible object storage"). Product
 * photos are public; documents and exports will be private with short-lived
 * links (milestones 3.5, 3.9). Keys are random, never user-chosen.
 *
 * Local disk for development and tests (apps/api/storage, served at
 * /api/v1/files); an S3/MinIO store can replace it behind the same interface
 * without changing callers.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface FileStore {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** The public URL of a key. Keys starting with "/" are app assets and are returned as they are. */
  url(key: string): string;
}

const SAFE_KEY = /^[a-z0-9][a-z0-9/_.-]{0,250}$/;

export function localFileStore(root: string, publicBaseUrl: string): FileStore {
  const abs = path.resolve(root);
  const fileOf = (key: string) => {
    if (!SAFE_KEY.test(key) || key.includes('..')) throw new Error(`Unsafe storage key: ${key}`);
    const file = path.resolve(abs, key);
    if (!file.startsWith(abs + path.sep)) throw new Error(`Unsafe storage key: ${key}`);
    return file;
  };
  return {
    async put(key, body) {
      const file = fileOf(key);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, body);
    },
    async delete(key) {
      if (key.startsWith('/')) return;
      await rm(fileOf(key), { force: true });
    },
    url(key) {
      return key.startsWith('/') ? key : `${publicBaseUrl.replace(/\/$/, '')}/${key}`;
    },
  };
}
