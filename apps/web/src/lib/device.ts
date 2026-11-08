import type { DeviceInfo } from '@dms/contracts';

const DEVICE_KEY = 'dms.device';

function browserName(ua: string): string {
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'Browser';
}

function osName(ua: string): string {
  if (/Windows/.test(ua)) return 'Windows';
  if (/Android/.test(ua)) return 'Android';
  if (/iPhone|iPad/.test(ua)) return 'iOS';
  if (/Mac OS X/.test(ua)) return 'macOS';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Unknown OS';
}

/** A stable id for this browser, so sessions can be listed and revoked per device (FR-AUTH-09). */
export function deviceInfo(): DeviceInfo {
  let uid: string | null;
  try {
    uid = localStorage.getItem(DEVICE_KEY);
    if (!uid) {
      uid = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, uid);
    }
  } catch {
    uid = crypto.randomUUID();
  }
  const ua = navigator.userAgent;
  return {
    deviceUid: uid,
    platform: 'WEB',
    deviceName: `${browserName(ua)} on ${osName(ua)}`,
    appVersion: '0.1.0',
  };
}
