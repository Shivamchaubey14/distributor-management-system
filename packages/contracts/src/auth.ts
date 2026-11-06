import { z } from 'zod';
import { DISTRIBUTOR_STATUSES, LANGUAGES, OTP_PURPOSES, PLATFORMS, USER_TYPES } from '@dms/domain';
import {
  idSchema,
  mobileInputSchema,
  mobileSchema,
  msg,
  requiredText,
  timestampSchema,
} from './common';
import { registrationStatusSchema } from './distributors';

export const languageSchema = z.enum(LANGUAGES);

export { deviceInfoSchema, type DeviceInfo } from './common';
import { deviceInfoSchema } from './common';

export const otpRequestSchema = z.object({
  mobile: mobileInputSchema,
  purpose: z.enum(OTP_PURPOSES).default('LOGIN'),
});
export type OtpRequestInput = z.input<typeof otpRequestSchema>;

export const otpRequestResponseSchema = z.object({
  /** Seconds until a resend is allowed. */
  resendAfterSeconds: z.number().int(),
  expiresInSeconds: z.number().int(),
});

export const otpCodeSchema = z.string().regex(/^\d{6}$/, { error: 'validation.otp' });

export const otpVerifySchema = z.object({
  mobile: mobileInputSchema,
  code: otpCodeSchema,
  purpose: z.enum(OTP_PURPOSES).default('LOGIN'),
  device: deviceInfoSchema,
});
export type OtpVerifyInput = z.input<typeof otpVerifySchema>;

export const staffLoginSchema = z.object({
  login: requiredText(190),
  password: z.string().min(1, { error: msg.required }).max(200),
  device: deviceInfoSchema,
});
export type StaffLoginInput = z.input<typeof staffLoginSchema>;

export const staffSecondFactorSchema = z.object({
  challengeId: z.string().min(1),
  code: otpCodeSchema,
});

export const passwordPolicySchema = z
  .string()
  .min(10, { error: 'validation.password.length' })
  .max(200)
  .regex(/[A-Za-z]/, { error: 'validation.password.letter' })
  .regex(/\d/, { error: 'validation.password.digit' });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, { error: msg.required }),
    newPassword: passwordPolicySchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    error: 'validation.password.mismatch',
    path: ['confirmPassword'],
  });

/** Forgot password (FR-AUTH-07): a code goes to the staff member's mobile. */
export const forgotPasswordSchema = z.object({ login: requiredText(190) });

export const resetPasswordSchema = z
  .object({
    login: requiredText(190),
    code: otpCodeSchema,
    newPassword: passwordPolicySchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    error: 'validation.password.mismatch',
    path: ['confirmPassword'],
  });

/** Mobile sends its refresh token in the body; the web sends none (the cookie carries it). */
export const refreshRequestSchema = z.object({
  refreshToken: z.string().min(20).max(200).optional(),
});

/** The Expo push token of the device in use. */
export const pushTokenSchema = z.object({ pushToken: z.string().min(10).max(255) });

export const pinSchema = z.string().regex(/^\d{4}$/, { error: 'validation.pin' });

export const tokensSchema = z.object({
  accessToken: z.string(),
  accessTokenExpiresAt: timestampSchema,
  /** Returned in the body for mobile only; the web receives an httpOnly cookie. */
  refreshToken: z.string().optional(),
});
export type Tokens = z.infer<typeof tokensSchema>;

export const principalSchema = z.object({
  userId: idSchema,
  userType: z.enum(USER_TYPES),
  fullName: z.string(),
  mobile: mobileSchema,
  email: z.string().nullable(),
  language: languageSchema,
  roles: z.array(z.string()),
  permissions: z.array(z.string()),
  distributor: z
    .object({
      id: idSchema,
      code: z.string().nullable(),
      firmName: z.string(),
      status: z.enum(DISTRIBUTOR_STATUSES),
      primaryRoute: z.object({ id: idSchema, code: z.string(), name: z.string() }).nullable(),
    })
    .nullable(),
  /** Staff route restriction; empty means all routes. */
  routeIds: z.array(idSchema),
  /**
   * DEC-063: the admin sidebar pages this user may open, when an admin chose
   * them; null when the roles decide (every page their permissions allow).
   */
  pages: z.array(z.string()).nullable().default(null),
});
export type Principal = z.infer<typeof principalSchema>;

/** Result of OTP verification: a session, or a token to start registration. */
export const otpVerifyResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), tokens: tokensSchema, principal: principalSchema }),
  z.object({ kind: z.literal('registration'), registrationToken: z.string() }),
]);
export type OtpVerifyResponse = z.infer<typeof otpVerifyResponseSchema>;

export const staffLoginResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), tokens: tokensSchema, principal: principalSchema }),
  z.object({ kind: z.literal('secondFactor'), challengeId: z.string(), maskedMobile: z.string() }),
]);

export const preferencesSchema = z.object({
  language: languageSchema.optional(),
  cutoffReminders: z.boolean().optional(),
});

export const sessionDeviceSchema = z.object({
  id: idSchema,
  platform: z.enum(PLATFORMS),
  deviceName: z.string().nullable(),
  appVersion: z.string().nullable(),
  lastSeenAt: timestampSchema,
  current: z.boolean(),
});
export type SessionDevice = z.infer<typeof sessionDeviceSchema>;

/** Unauthenticated app configuration (minimum versions, support contacts). */
export const publicConfigSchema = z.object({
  minAppVersion: z.object({ android: z.string(), ios: z.string() }),
  languages: z.array(languageSchema),
  support: z.object({
    phone: z.string().nullable(),
    email: z.string().nullable(),
  }),
  otp: z.object({ length: z.literal(6), resendAfterSeconds: z.number().int() }),
  /** Needed by the registration form before the applicant has a session. */
  documentTypes: z.array(
    z.object({
      id: idSchema,
      code: z.string(),
      nameEn: z.string(),
      nameHi: z.string().nullable(),
      isMandatory: z.boolean(),
      hasExpiry: z.boolean(),
    }),
  ),
});
export type PublicConfig = z.infer<typeof publicConfigSchema>;

/**
 * A successful registration starts an applicant session, so the applicant can
 * upload documents and later check the application status.
 */
export const registrationSubmitResponseSchema = z.object({
  tokens: tokensSchema,
  principal: principalSchema,
  application: registrationStatusSchema,
});
export type RegistrationSubmitResponse = z.infer<typeof registrationSubmitResponseSchema>;
