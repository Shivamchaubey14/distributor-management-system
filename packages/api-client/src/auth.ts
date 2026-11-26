import {
  otpRequestResponseSchema,
  otpVerifyResponseSchema,
  principalSchema,
  publicConfigSchema,
  distributorDocumentSchema,
  registrationStatusSchema,
  registrationSubmitResponseSchema,
  staffLoginResponseSchema,
  tokensSchema,
  type DeviceInfo,
  type RegistrationInput,
} from '@dms/contracts';
import type { Language, OtpPurpose } from '@dms/domain';
import type { ApiClient } from './http';

/** Authentication, session and registration endpoints (API_SPECIFICATION.md §2). */
export function authApi(client: ApiClient) {
  return {
    publicConfig: () => client.request('GET', '/config/public', { schema: publicConfigSchema }),

    requestOtp: (mobile: string, purpose: OtpPurpose = 'LOGIN') =>
      client.request('POST', '/auth/otp/request', {
        body: { mobile, purpose },
        schema: otpRequestResponseSchema,
        skipAuthRetry: true,
      }),

    verifyOtp: (mobile: string, code: string, device: DeviceInfo, purpose: OtpPurpose = 'LOGIN') =>
      client.request('POST', '/auth/otp/verify', {
        body: { mobile, code, device, purpose },
        schema: otpVerifyResponseSchema,
        skipAuthRetry: true,
      }),

    staffLogin: (login: string, password: string, device: DeviceInfo) =>
      client.request('POST', '/auth/login', {
        body: { login, password, device },
        schema: staffLoginResponseSchema,
        skipAuthRetry: true,
      }),

    staffSecondFactor: (challengeId: string, code: string) =>
      client.request('POST', '/auth/login/2fa', {
        body: { challengeId, code },
        schema: staffLoginResponseSchema,
        skipAuthRetry: true,
      }),

    /** Web: the refresh token travels in the httpOnly cookie. Mobile: pass it explicitly. */
    refresh: (refreshToken?: string) =>
      client.request('POST', '/auth/refresh', {
        body: refreshToken ? { refreshToken } : {},
        schema: tokensSchema,
        skipAuthRetry: true,
      }),

    logout: () => client.request('POST', '/auth/logout', { skipAuthRetry: true }),

    /** The phone's Expo push token, for this session's device (FR-NTF-02). */
    registerPushToken: (pushToken: string) =>
      client.request('POST', '/auth/devices/push-token', { body: { pushToken } }),

    me: () => client.request('GET', '/auth/me', { schema: principalSchema }),

    updatePreferences: (prefs: { language?: Language }) =>
      client.request('PATCH', '/auth/me/preferences', { body: prefs }),

    submitRegistration: (input: RegistrationInput, idempotencyKey: string) =>
      client.request('POST', '/registrations', {
        body: input,
        schema: registrationSubmitResponseSchema,
        idempotencyKey,
        skipAuthRetry: true,
      }),

    uploadRegistrationDocument: (
      file: File,
      documentTypeId: number,
      expiryDate?: string | null,
    ) => {
      const form = new FormData();
      form.append('file', file);
      form.append('documentTypeId', String(documentTypeId));
      if (expiryDate) form.append('expiryDate', expiryDate);
      return client.request('POST', '/registrations/me/documents', {
        formData: form,
        schema: distributorDocumentSchema,
      });
    },

    myRegistration: () =>
      client.request('GET', '/registrations/me', { schema: registrationStatusSchema }),
  };
}
export type AuthApi = ReturnType<typeof authApi>;
