/**
 * Lifecycle enums shared by the API, web and mobile clients.
 * Values match the MySQL ENUM definitions in docs/DATABASE_DESIGN.md.
 */

export const ORDER_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'CONFIRMED',
  'PROCESSING',
  'DISPATCHED',
  'DELIVERED',
  'CANCELLED',
  'REJECTED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Statuses that occupy a delivery slot (distributor + date + cycle + route). */
export const SLOT_OCCUPYING_STATUSES: readonly OrderStatus[] = [
  'SUBMITTED',
  'CONFIRMED',
  'PROCESSING',
  'DISPATCHED',
  'DELIVERED',
];

export const ORDER_SOURCES = ['MOBILE', 'WEB', 'ADMIN'] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

export const CRATE_TXN_TYPES = [
  'RETAILER_ISSUE',
  'RETAILER_RETURN',
  'DAIRY_ISSUE',
  'DAIRY_RETURN',
  'ADJUSTMENT',
] as const;
export type CrateTxnType = (typeof CRATE_TXN_TYPES)[number];

export const CRATE_TXN_STATUSES = ['SUBMITTED', 'VERIFIED', 'REJECTED', 'CANCELLED'] as const;
export type CrateTxnStatus = (typeof CRATE_TXN_STATUSES)[number];

export const CRATE_PARTY_TYPES = ['RETAILER', 'DISTRIBUTOR'] as const;
export type CratePartyType = (typeof CRATE_PARTY_TYPES)[number];

export const DISTRIBUTOR_STATUSES = [
  'PENDING_APPROVAL',
  'ACTIVE',
  'INACTIVE',
  'SUSPENDED',
  'REJECTED',
] as const;
export type DistributorStatus = (typeof DISTRIBUTOR_STATUSES)[number];

export const RETAILER_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type RetailerStatus = (typeof RETAILER_STATUSES)[number];

export const USER_STATUSES = ['ACTIVE', 'INACTIVE', 'LOCKED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const USER_TYPES = ['STAFF', 'DISTRIBUTOR'] as const;
export type UserType = (typeof USER_TYPES)[number];

export const PRICE_SCOPES = ['BASE', 'ROUTE', 'DISTRIBUTOR'] as const;
export type PriceScope = (typeof PRICE_SCOPES)[number];

export const DOCUMENT_STATUSES = [
  'PENDING',
  'VERIFIED',
  'REJECTED',
  'EXPIRED',
  'SUPERSEDED',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const VERIFICATION_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const LANGUAGES = ['en', 'hi'] as const;
export type Language = (typeof LANGUAGES)[number];

export const PLATFORMS = ['ANDROID', 'IOS', 'WEB'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const OTP_PURPOSES = [
  'LOGIN',
  'REGISTER',
  'CHANGE_MOBILE',
  'STAFF_2FA',
  'RESET_PASSWORD',
] as const;
export type OtpPurpose = (typeof OTP_PURPOSES)[number];
