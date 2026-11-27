/**
 * Sign out of this phone: the session, the PIN and biometrics choice, and the
 * push token with every scheduled reminder (FR-AUTH-08, FR-NTF-02). The next
 * sign-in needs a fresh one-time code and sets a new PIN.
 */
import { auth, forgetTokens, LIVE } from '@/lib/api';
import { forgetHydration } from '@/lib/offline/cache';
import { wipe } from '@/lib/offline/db';
import { useOutbox } from '@/lib/offline/outbox';
import { usePush } from '@/lib/push';
import { useCart } from '@/stores/cart';
import { useSession } from '@/stores/session';
import { useUnlock } from '@/stores/unlock';

export function signOutEverywhere() {
  // With the API: end the session there too (best effort; the phone forgets it either way).
  if (LIVE)
    void auth
      .logout()
      .catch(() => undefined)
      .finally(() => void forgetTokens());
  useUnlock.getState().clear();
  void usePush.getState().reset();
  // Nothing of this person's stays on the phone: the cache, the outbox and the cart (ARCHITECTURE §7).
  void wipe().catch(() => undefined);
  forgetHydration();
  useOutbox.setState({ items: [] });
  useCart.getState().clear();
  useSession.getState().signOut();
}
