/**
 * Declaring routes (USER_ROLES.md §6): every route states who may call it,
 * and the guard is added for it, so a route cannot be left open by mistake.
 *   'public'          anyone (sign-in, public configuration);
 *   'signed-in'       any signed-in user (their own profile, devices);
 *   ['users.manage']  signed in with every permission listed.
 * Modules get routes only through defineRoutes; the declarations are kept,
 * so tests can walk them (the permission matrix, the "no route without a
 * declaration" check).
 */
import { Router, type RequestHandler } from 'express';
import type { Permission } from '@dms/contracts';
import { requirePermission } from '../../modules/auth/middleware';

export type Access = 'public' | 'signed-in' | readonly [Permission, ...Permission[]];
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface RouteDeclaration {
  method: Method;
  /** The full path under /api/v1, e.g. /users/:id. */
  path: string;
  access: Access;
}

export interface DefinedRoutes {
  router: Router;
  routes: RouteDeclaration[];
  get: Register;
  post: Register;
  put: Register;
  patch: Register;
  delete: Register;
}

type Register = (path: string, access: Access, ...handlers: RequestHandler[]) => void;

/**
 * Routes for one module, mounted at `base` (e.g. /users). `authenticate` is
 * the sign-in check added to every route that is not public.
 */
export function defineRoutes(base: string, authenticate: RequestHandler): DefinedRoutes {
  const router = Router();
  const routes: RouteDeclaration[] = [];
  const register =
    (method: Method): Register =>
    (path, access, ...handlers) => {
      if (!handlers.length) throw new Error(`${method.toUpperCase()} ${base}${path}: no handler`);
      const guards: RequestHandler[] =
        access === 'public'
          ? []
          : access === 'signed-in'
            ? [authenticate]
            : [authenticate, requirePermission(...access)];
      router[method](path, ...guards, ...handlers);
      routes.push({ method, path: `${base}${path === '/' ? '' : path}`, access });
    };
  return {
    router,
    routes,
    get: register('get'),
    post: register('post'),
    put: register('put'),
    patch: register('patch'),
    delete: register('delete'),
  };
}
