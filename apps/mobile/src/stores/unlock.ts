/**
 * Quick unlock (FR-AUTH-08, Q-05): after the first OTP sign-in on a device the
 * distributor sets a 4-digit PIN, and may add the phone's fingerprint or face
 * unlock. Every start of the app then asks for one of them; 5 wrong PINs end
 * the session, so the next sign-in needs a fresh OTP.
 *
 * The PIN never leaves the phone and is never stored as typed: only a salted
 * SHA-256 of it is kept, in SecureStore (the OS keystore). When the API
 * exists the server checks PINs with Argon2id (SRS §11, DEC-054) and this
 * keeps only the "PIN is set" flag and the biometrics choice (ADR-09).
 */
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

const KEY = 'dms.unlock.v1';
export const PIN_LENGTH = 4;
export const MAX_PIN_ATTEMPTS = 5;

interface Stored {
  pin: { salt: string; hash: string } | null;
  biometrics: boolean;
  failed: number;
}

interface UnlockState extends Stored {
  ready: boolean;
  /** True from launch until the PIN or biometrics are given. */
  locked: boolean;
  load: () => Promise<void>;
  setPin: (pin: string) => Promise<void>;
  /** 'blocked' after the 5th wrong PIN: the caller signs out. */
  verify: (pin: string) => Promise<'ok' | 'wrong' | 'blocked'>;
  setBiometrics: (on: boolean) => void;
  lock: () => void;
  unlock: () => void;
  /** Forget the PIN (sign out, or too many wrong PINs). */
  clear: () => void;
}

const hashOf = (salt: string, pin: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${pin}`);

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export const useUnlock = create<UnlockState>((set, get) => {
  const save = () => {
    const { pin, biometrics, failed } = get();
    SecureStore.setItemAsync(
      KEY,
      JSON.stringify({ pin, biometrics, failed } satisfies Stored),
    ).catch(() => undefined);
  };
  return {
    ready: false,
    locked: false,
    pin: null,
    biometrics: false,
    failed: 0,
    load: async () => {
      try {
        const raw = await SecureStore.getItemAsync(KEY);
        const s = raw ? (JSON.parse(raw) as Partial<Stored>) : {};
        set({
          pin: s.pin ?? null,
          biometrics: !!s.biometrics,
          failed: s.failed ?? 0,
          // A saved PIN means the app starts locked.
          locked: !!s.pin,
          ready: true,
        });
      } catch {
        set({ ready: true });
      }
    },
    setPin: async (pin) => {
      const salt = toHex(Crypto.getRandomBytes(16));
      set({ pin: { salt, hash: await hashOf(salt, pin) }, failed: 0, locked: false });
      save();
    },
    verify: async (pin) => {
      const stored = get().pin;
      if (!stored) return 'wrong';
      if ((await hashOf(stored.salt, pin)) === stored.hash) {
        set({ failed: 0, locked: false });
        save();
        return 'ok';
      }
      const failed = get().failed + 1;
      set({ failed });
      save();
      return failed >= MAX_PIN_ATTEMPTS ? 'blocked' : 'wrong';
    },
    setBiometrics: (biometrics) => {
      set({ biometrics });
      save();
    },
    lock: () => set({ locked: !!get().pin }),
    unlock: () => {
      set({ locked: false, failed: 0 });
      save();
    },
    clear: () => {
      set({ pin: null, biometrics: false, failed: 0, locked: false });
      save();
    },
  };
});
