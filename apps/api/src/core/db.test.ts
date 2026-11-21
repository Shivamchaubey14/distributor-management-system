import { describe, expect, it } from 'vitest';
import { decryptField, encryptField, fieldKey } from './crypto';
import { poolConfig } from './db';

describe('database settings (3.1)', () => {
  it('reads a mysql:// URL, including an encoded password, in UTC', () => {
    expect(poolConfig('mysql://dms:p%40ss%3Aword@127.0.0.1:3306/dms', 5)).toEqual({
      // MySQL 8's caching_sha2_password over plain TCP needs the server's RSA key.
      allowPublicKeyRetrieval: true,
      host: '127.0.0.1',
      port: 3306,
      user: 'dms',
      password: 'p@ss:word',
      database: 'dms',
      connectionLimit: 5,
      timezone: 'Z',
    });
    expect(poolConfig('mysql://u:p@db/dms').port).toBe(3306);
    expect(() => poolConfig('postgres://u:p@db/dms')).toThrow(/mysql/);
  });

  it('lets the URL turn public key retrieval off (e.g. a database reached over TLS)', () => {
    expect(
      poolConfig('mysql://u:p@db/dms?allowPublicKeyRetrieval=false').allowPublicKeyRetrieval,
    ).toBe(false);
  });
});

describe('field encryption (ADR-11)', () => {
  const key = fieldKey(Buffer.alloc(32, 7).toString('base64'));

  it('encrypts a bank account number and reads it back', () => {
    const stored = encryptField('123456789012', key);
    expect(stored.toString('utf8')).not.toContain('123456789012');
    expect(decryptField(stored, key)).toBe('123456789012');
    // A fresh IV each time: the same number never looks the same twice.
    expect(encryptField('123456789012', key).equals(stored)).toBe(false);
  });

  it('refuses a tampered value or the wrong key, and a key of the wrong size', () => {
    const stored = encryptField('987654321', key);
    stored[stored.length - 1]! ^= 1;
    expect(() => decryptField(stored, key)).toThrow();
    const other = fieldKey(Buffer.alloc(32, 9).toString('base64'));
    expect(() => decryptField(encryptField('1', key), other)).toThrow();
    expect(() => fieldKey(Buffer.alloc(16).toString('base64'))).toThrow(/32 bytes/);
  });
});
