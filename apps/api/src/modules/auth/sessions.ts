/**
 * Sessions (FR-AUTH-04, 05, 09, 10, 11). A session is a refresh-token family
 * bound to a device. Every refresh rotates the token; presenting a rotated
 * token again means it was copied, so the whole family is revoked and a
 * security event is audited. Access tokens carry the family id (sid), and a
 * request is refused once its family is revoked, so logout and deactivation
 * take effect at once.
 */
import { randomUUID } from 'node:crypto';
import type { DeviceInfo } from '@dms/contracts';
import { audit, type requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { AppError, unauthenticated } from '../../core/http/errors';
import { hashToken, newRefreshToken, REFRESH_TTL_MS, signAccess, type TokenKeys } from './tokens';

type Origin = ReturnType<typeof requestOrigin>;

export interface IssuedSession {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  familyId: string;
  platform: DeviceInfo['platform'];
}

async function upsertDevice(db: Db, userId: number, device: DeviceInfo) {
  return db.userDevice.upsert({
    where: { userId_deviceUid: { userId, deviceUid: device.deviceUid } },
    create: {
      userId,
      deviceUid: device.deviceUid,
      platform: device.platform,
      deviceName: device.deviceName ?? null,
      appVersion: device.appVersion ?? null,
      osVersion: device.osVersion ?? null,
      lastSeenAt: new Date(),
    },
    update: {
      platform: device.platform,
      deviceName: device.deviceName ?? undefined,
      appVersion: device.appVersion ?? undefined,
      osVersion: device.osVersion ?? undefined,
      lastSeenAt: new Date(),
      revokedAt: null,
    },
  });
}

/** Start a session after a successful sign-in. */
export async function startSession(
  db: Db,
  keys: TokenKeys,
  user: {
    id: number;
    userType: 'STAFF' | 'DISTRIBUTOR';
    distributorId: number | null;
    fullName: string;
  },
  device: DeviceInfo,
  origin: Origin,
  how: string,
): Promise<IssuedSession> {
  const d = await upsertDevice(db, user.id, device);
  const familyId = randomUUID();
  const refreshToken = newRefreshToken();
  await db.$transaction([
    db.refreshToken.create({
      data: {
        userId: user.id,
        deviceId: d.id,
        tokenHash: hashToken(refreshToken),
        familyId,
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        createdIp: origin.ip,
      },
    }),
    db.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date(), failedLoginCount: 0 },
    }),
  ]);
  await audit(
    db,
    {
      actorUserId: user.id,
      actorName: user.fullName,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
      after: { method: how, platform: device.platform, device: device.deviceName ?? null },
    },
    origin,
  );
  const access = await signAccess(
    { sub: user.id, typ: user.userType, did: user.distributorId, sid: familyId },
    keys,
  );
  return {
    accessToken: access.token,
    accessTokenExpiresAt: access.expiresAt.toISOString(),
    refreshToken,
    familyId,
    platform: device.platform,
  };
}

export async function revokeFamily(db: Db, familyId: string, reason: string): Promise<void> {
  await db.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

/** Revoke every session of a user (deactivation, password reset, admin action). */
export async function revokeUserSessions(db: Db, userId: number, reason: string): Promise<void> {
  await db.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

/** Rotate a refresh token: a new pair, the old token spent. */
export async function rotate(
  db: Db,
  keys: TokenKeys,
  presented: string,
  origin: Origin,
): Promise<IssuedSession> {
  const row = await db.refreshToken.findUnique({
    where: { tokenHash: hashToken(presented) },
    include: { user: true, device: true },
  });
  if (!row) throw unauthenticated('No session');
  if (row.revokedAt) {
    if (row.revokedReason === 'ROTATED') {
      // A spent token came back: someone copied it. End the whole session (FR-AUTH-05).
      await revokeFamily(db, row.familyId, 'REUSE_DETECTED');
      await audit(
        db,
        {
          actorUserId: row.userId,
          actorName: row.user.fullName,
          action: 'auth.refresh_reuse',
          entityType: 'user',
          entityId: row.userId,
          after: { familyId: row.familyId },
        },
        origin,
      );
    }
    throw unauthenticated('Session ended');
  }
  if (row.expiresAt.getTime() <= Date.now()) throw unauthenticated('Session expired');
  if (row.user.status !== 'ACTIVE' || row.user.deletedAt) {
    await revokeFamily(db, row.familyId, 'ACCOUNT_INACTIVE');
    throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account inactive');
  }
  if (row.user.distributorId) {
    const d = await db.distributor.findUnique({ where: { id: row.user.distributorId } });
    if (d && (d.status === 'INACTIVE' || d.status === 'SUSPENDED')) {
      await revokeFamily(db, row.familyId, 'ACCOUNT_INACTIVE');
      throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account inactive');
    }
  }
  const refreshToken = newRefreshToken();
  // Spend the old token only if nobody else did first (two tabs refreshing at once).
  const spent = await db.refreshToken.updateMany({
    where: { id: row.id, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: 'ROTATED' },
  });
  if (spent.count !== 1) throw unauthenticated('Session ended');
  const next = await db.refreshToken.create({
    data: {
      userId: row.userId,
      deviceId: row.deviceId,
      tokenHash: hashToken(refreshToken),
      familyId: row.familyId,
      expiresAt: row.expiresAt,
      createdIp: origin.ip,
    },
  });
  await db.refreshToken.update({ where: { id: row.id }, data: { replacedById: next.id } });
  if (row.deviceId)
    await db.userDevice.update({ where: { id: row.deviceId }, data: { lastSeenAt: new Date() } });
  const access = await signAccess(
    {
      sub: row.userId,
      typ: row.user.userType,
      did: row.user.distributorId,
      sid: row.familyId,
    },
    keys,
  );
  return {
    accessToken: access.token,
    accessTokenExpiresAt: access.expiresAt.toISOString(),
    refreshToken,
    familyId: row.familyId,
    platform: row.device?.platform ?? 'WEB',
  };
}

/** Whether a session (family) still has a live token. */
export async function sessionLive(db: Db, familyId: string): Promise<boolean> {
  const live = await db.refreshToken.findFirst({
    where: { familyId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  return live !== null;
}
