/**
 * What the API adds to every request: pino-http adds `id` and `log`;
 * authenticate adds the signed-in principal and its session.
 */
import type { LoadedPrincipal } from '../modules/auth/principal';

declare global {
  namespace Express {
    interface Request {
      /** The signed-in user (after authenticate). */
      principal?: LoadedPrincipal;
      /** The session (refresh-token family) of the access token. */
      sessionId?: string;
    }
  }
}

export {};
