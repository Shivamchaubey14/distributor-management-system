/**
 * Tokens (ARCHITECTURE §6, FR-AUTH-04):
 * - access: a JWT signed with Ed25519 (EdDSA, algorithm pinned on verify),
 *   15 minutes, claims sub (user), typ (STAFF | DISTRIBUTOR), did
 *   (distributor), sid (session = refresh-token family); kid in the header
 *   so keys can rotate;
 * - purpose tokens: short JWTs for the steps between screens (a verified
 *   mobile waiting to register, a password waiting for its second factor),
 *   so the server keeps no state for them;
 * - refresh: 256 random bits, given to the client once and stored only as a
 *   SHA-256 hash.
 */
import { createHash, createPublicKey, randomBytes, type KeyObject } from 'node:crypto';
import { importPKCS8, importSPKI, jwtVerify, SignJWT, errors } from 'jose';
import { AppError, unauthenticated } from '../../core/http/errors';

export const ACCESS_TTL_MS = 15 * 60_000;
export const REFRESH_TTL_MS = 30 * 24 * 3_600_000;
const ISSUER = 'dms-api';
const AUDIENCE = 'dms';
const ALG = 'EdDSA';

export interface TokenKeys {
  kid: string;
  privateKey: CryptoKey | KeyObject;
  publicKey: CryptoKey | KeyObject;
}

/** The signing key from JWT_PRIVATE_KEY (base64 of a PKCS#8 PEM). */
export async function loadTokenKeys(base64Pem: string, kid: string): Promise<TokenKeys> {
  const pem = Buffer.from(base64Pem, 'base64').toString('utf8');
  const privateKey = await importPKCS8(pem, ALG);
  const spki = createPublicKey(pem).export({ type: 'spki', format: 'pem' }).toString();
  return { kid, privateKey, publicKey: await importSPKI(spki, ALG) };
}

export interface AccessClaims {
  sub: number;
  typ: 'STAFF' | 'DISTRIBUTOR';
  did: number | null;
  sid: string;
}

export async function signAccess(
  claims: AccessClaims,
  keys: TokenKeys,
  now = Date.now(),
): Promise<{ token: string; expiresAt: Date }> {
  const expiresAt = new Date(now + ACCESS_TTL_MS);
  const token = await new SignJWT({ typ: claims.typ, did: claims.did, sid: claims.sid })
    .setProtectedHeader({ alg: ALG, kid: keys.kid })
    .setSubject(String(claims.sub))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(Math.floor(now / 1000))
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(keys.privateKey);
  return { token, expiresAt };
}

export async function verifyAccess(token: string, keys: TokenKeys): Promise<AccessClaims> {
  try {
    const { payload } = await jwtVerify(token, keys.publicKey, {
      algorithms: [ALG],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    const sub = Number(payload.sub);
    if (!Number.isInteger(sub) || typeof payload.sid !== 'string' || payload.purpose)
      throw unauthenticated('Invalid token');
    return {
      sub,
      typ: payload.typ === 'DISTRIBUTOR' ? 'DISTRIBUTOR' : 'STAFF',
      did: typeof payload.did === 'number' ? payload.did : null,
      sid: payload.sid,
    };
  } catch (e) {
    if (e instanceof AppError) throw e;
    if (e instanceof errors.JWTExpired) throw new AppError(401, 'TOKEN_EXPIRED', 'Token expired');
    throw unauthenticated('Invalid token');
  }
}

export type Purpose = 'register' | 'second-factor';

/** A short-lived token for one step (it cannot be used as an access token). */
export async function signPurpose(
  purpose: Purpose,
  data: Record<string, unknown>,
  ttlMs: number,
  keys: TokenKeys,
): Promise<string> {
  return new SignJWT({ ...data, purpose })
    .setProtectedHeader({ alg: ALG, kid: keys.kid })
    .setIssuer(ISSUER)
    .setAudience(`${AUDIENCE}:${purpose}`)
    .setIssuedAt()
    .setExpirationTime(Math.floor((Date.now() + ttlMs) / 1000))
    .sign(keys.privateKey);
}

/** Its data, or null when it is invalid, expired or for another step. */
export async function verifyPurpose(
  token: string,
  purpose: Purpose,
  keys: TokenKeys,
): Promise<Record<string, unknown> | null> {
  try {
    const { payload } = await jwtVerify(token, keys.publicKey, {
      algorithms: [ALG],
      issuer: ISSUER,
      audience: `${AUDIENCE}:${purpose}`,
    });
    return payload.purpose === purpose ? payload : null;
  } catch {
    return null;
  }
}

export const newRefreshToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
