/**
 * The phone's fingerprint or face unlock (expo-local-authentication). Not on
 * the web preview; Face ID needs a development build (Expo Go cannot use it).
 */
import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';

export type BiometricKind = 'fingerprint' | 'face' | null;

/** What the phone offers and has set up, or null. */
export async function biometricKind(): Promise<BiometricKind> {
  if (Platform.OS === 'web') return null;
  try {
    if (!(await LocalAuthentication.hasHardwareAsync())) return null;
    if (!(await LocalAuthentication.isEnrolledAsync())) return null;
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    return types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)
      ? 'fingerprint'
      : types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)
        ? 'face'
        : 'fingerprint';
  } catch {
    return null;
  }
}

/** Ask for the fingerprint or face; the PIN stays the fallback, so no device passcode. */
export async function checkBiometrics(
  promptMessage: string,
  cancelLabel: string,
): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel,
      disableDeviceFallback: true,
    });
    return r.success;
  } catch {
    return false;
  }
}
