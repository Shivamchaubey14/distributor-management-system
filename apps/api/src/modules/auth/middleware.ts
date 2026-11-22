/**
 * Request authentication and permission checks (USER_ROLES.md §6). Every
 * authenticated request: a valid access token, a live session (not logged out
 * or revoked), an active user; the principal is loaded fresh, so role and
 * page changes apply on the next request.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Permission } from '@dms/contracts';
import type { Db } from '../../core/db';
import { AppError, forbidden, unauthenticated } from '../../core/http/errors';
import { loadPrincipal, type LoadedPrincipal } from './principal';
import type { PrincipalCache } from './principal-cache';
import { sessionLive } from './sessions';
import { verifyAccess, type TokenKeys } from './tokens';

const bearer = (req: Request) => {
  const h = req.get('authorization');
  return h && /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '').trim() : null;
};

export function authenticate(db: Db, keys: TokenKeys, cache: PrincipalCache): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    void (async () => {
      const token = bearer(req);
      if (!token) throw unauthenticated();
      const claims = await verifyAccess(token, keys);
      if (!(await sessionLive(db, claims.sid))) throw unauthenticated('Session ended');
      // The session check above runs every time; the principal may come from the 60 s cache.
      let principal = await cache.get(claims.sub);
      if (!principal) {
        principal = await loadPrincipal(db, claims.sub);
        if (principal) await cache.set(claims.sub, principal);
      }
      if (!principal) throw unauthenticated();
      if (principal.status !== 'ACTIVE')
        throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account inactive');
      const d = principal.distributor;
      if (d && (d.status === 'INACTIVE' || d.status === 'SUSPENDED'))
        throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account inactive');
      req.principal = principal;
      req.sessionId = claims.sid;
    })().then(() => next(), next);
  };
}

/** The signed-in principal (after authenticate). */
export function principalOf(req: Request): LoadedPrincipal {
  if (!req.principal) throw unauthenticated();
  return req.principal;
}

/** Refuse unless the principal has every permission given. */
export function requirePermission(...needed: Permission[]): RequestHandler {
  return (req, _res, next) => {
    const p = req.principal;
    if (!p) return next(unauthenticated());
    if (!needed.every((n) => p.permissions.includes(n))) return next(forbidden());
    next();
  };
}
