/**
 * Field encryption for sensitive values at rest (ADR-11): AES-256-GCM with a
 * key from the environment (DATA_ENCRYPTION_KEY, 32 bytes, base64). Stored as
 * iv (12) + tag (16) + ciphertext, with the key id beside it so keys can be
 * rotated. Used for distributors' bank account numbers.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface FieldKey {
  id: string;
  key: Buffer;
}

export function fieldKey(base64: string, id = 'k1'): FieldKey {
  const key = Buffer.from(base64, 'base64');
  if (key.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must be 32 bytes (base64)');
  return { id, key };
}

export function encryptField(plain: string, k: FieldKey): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k.key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decryptField(stored: Uint8Array, k: FieldKey): string {
  const b = Buffer.from(stored);
  const decipher = createDecipheriv('aes-256-gcm', k.key, b.subarray(0, 12));
  decipher.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([decipher.update(b.subarray(28)), decipher.final()]).toString('utf8');
}
