import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  SYSTEM_ROLE_PERMISSIONS,
  bankAccountInputSchema,
  createOrderSchema,
  moneySchema,
  orderListQuerySchema,
  otpRequestSchema,
  priceInputSchema,
  registrationSchema,
  retailerCrateTxnSchema,
  toFieldErrors,
} from './index';

const issueCodes = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((i) => i.message) ?? [];

describe('common', () => {
  it('accepts two-decimal money strings only', () => {
    expect(moneySchema.safeParse('1080.00').success).toBe(true);
    expect(moneySchema.safeParse('1080').success).toBe(false);
    expect(moneySchema.safeParse(1080).success).toBe(false);
  });

  it('normalises the mobile number on OTP request', () => {
    expect(otpRequestSchema.parse({ mobile: '98765 43210' })).toEqual({
      mobile: '+919876543210',
      purpose: 'LOGIN',
    });
    const bad = otpRequestSchema.safeParse({ mobile: '12345' });
    expect(issueCodes(bad)).toEqual(['validation.mobile']);
  });
});

describe('orders', () => {
  const valid = {
    deliveryCycle: 'AM',
    deliveryDate: '2025-09-02',
    routeId: 3,
    priceListVersion: 42,
    lines: [
      { productId: 11, quantity: 20 },
      { productId: 12, quantity: 10 },
    ],
  };

  it('accepts a valid order and defaults asDraft', () => {
    expect(createOrderSchema.parse(valid).asDraft).toBe(false);
  });

  it('strips client-supplied prices and totals', () => {
    const parsed = createOrderSchema.parse({
      ...valid,
      grandTotal: '1.00',
      distributorId: 99,
      lines: [{ productId: 11, quantity: 20, unitPrice: '1.00' }],
    });
    expect(parsed).not.toHaveProperty('grandTotal');
    expect(parsed).not.toHaveProperty('distributorId');
    expect(parsed.lines[0]).toEqual({ productId: 11, quantity: 20 });
  });

  it('rejects empty, duplicate and fractional lines with translation keys', () => {
    expect(issueCodes(createOrderSchema.safeParse({ ...valid, lines: [] }))).toContain(
      'validation.order.noLines',
    );
    expect(
      issueCodes(
        createOrderSchema.safeParse({
          ...valid,
          lines: [
            { productId: 11, quantity: 1 },
            { productId: 11, quantity: 2 },
          ],
        }),
      ),
    ).toContain('validation.order.duplicateProduct');
    const fractional = createOrderSchema.safeParse({
      ...valid,
      lines: [{ productId: 11, quantity: 2.5 }],
    });
    expect(toFieldErrors(fractional.error!)).toEqual([
      { path: 'lines.0.quantity', code: 'validation.quantity.integer' },
    ]);
  });

  it('rejects impossible dates', () => {
    expect(
      issueCodes(createOrderSchema.safeParse({ ...valid, deliveryDate: '2025-02-30' })),
    ).toContain('validation.date');
  });

  it('parses comma-separated status filters', () => {
    expect(orderListQuerySchema.parse({ status: 'SUBMITTED,CONFIRMED' }).status).toEqual([
      'SUBMITTED',
      'CONFIRMED',
    ]);
    expect(orderListQuerySchema.safeParse({ status: 'SUBMITTED,BOGUS' }).success).toBe(false);
  });
});

describe('prices', () => {
  const base = {
    productId: 11,
    price: '54.00',
    taxRate: '5',
    effectiveFrom: '2025-09-01T00:00:00Z',
  };

  it('requires a scope reference except for BASE', () => {
    expect(priceInputSchema.safeParse({ ...base, scope: 'BASE', scopeRefId: null }).success).toBe(
      true,
    );
    expect(priceInputSchema.safeParse({ ...base, scope: 'ROUTE', scopeRefId: 3 }).success).toBe(
      true,
    );
    expect(
      priceInputSchema.safeParse({ ...base, scope: 'DISTRIBUTOR', scopeRefId: null }).success,
    ).toBe(false);
    expect(priceInputSchema.safeParse({ ...base, scope: 'BASE', scopeRefId: 3 }).success).toBe(
      false,
    );
  });
});

describe('registration and bank details', () => {
  it('validates GSTIN, PAN and terms', () => {
    const result = registrationSchema.safeParse({
      registrationToken: 't',
      firmName: 'Govind Traders',
      ownerName: 'Govind Kumar',
      gstin: '27AAPFU0939F1ZX',
      pan: 'abcde1234f',
      addressLine1: 'Main Road',
      city: 'Ayodhya',
      district: 'Ayodhya',
      state: 'Uttar Pradesh',
      pincode: '224001',
      acceptTerms: false,
    });
    expect(issueCodes(result)).toEqual(
      expect.arrayContaining(['validation.gstin', 'validation.acceptTerms']),
    );
    expect(issueCodes(result)).not.toContain('validation.pan'); // lower-case PAN is upper-cased first
  });

  it('requires the account number to be confirmed', () => {
    const result = bankAccountInputSchema.safeParse({
      accountHolder: 'Govind Kumar',
      accountNumber: '123456789012',
      confirmAccountNumber: '123456789013',
      ifsc: 'SBIN0001234',
    });
    expect(issueCodes(result)).toEqual(['validation.accountNumberMismatch']);
  });
});

describe('crates', () => {
  it('needs at least one line and distinct crate types', () => {
    const base = { retailerId: 1, txnDate: '2025-09-01' };
    expect(issueCodes(retailerCrateTxnSchema.safeParse({ ...base, items: [] }))).toContain(
      'validation.crates.noLines',
    );
    expect(
      issueCodes(
        retailerCrateTxnSchema.safeParse({
          ...base,
          items: [
            { crateTypeId: 1, quantity: 2 },
            { crateTypeId: 1, quantity: 3 },
          ],
        }),
      ),
    ).toContain('validation.crates.duplicateType');
  });
});

describe('permissions', () => {
  it('only seeds known permissions', () => {
    for (const perms of Object.values(SYSTEM_ROLE_PERMISSIONS)) {
      for (const p of perms) expect(PERMISSIONS).toContain(p);
    }
  });

  it('keeps distributors out of staff-only actions', () => {
    const d = SYSTEM_ROLE_PERMISSIONS.DISTRIBUTOR;
    for (const p of [
      'orders.confirm',
      'orders.reject',
      'orders.fulfil',
      'crates.verify',
      'prices.manage',
      'users.manage',
    ] as const) {
      expect(d).not.toContain(p);
    }
  });

  it('reserves role and settings management for Super Admin', () => {
    expect(SYSTEM_ROLE_PERMISSIONS.SUPER_ADMIN).toContain('roles.manage');
    expect(SYSTEM_ROLE_PERMISSIONS.ADMIN).not.toContain('roles.manage');
    expect(SYSTEM_ROLE_PERMISSIONS.ADMIN).not.toContain('settings.manage');
    expect(SYSTEM_ROLE_PERMISSIONS.REPORTING.every((p) => !p.endsWith('.manage'))).toBe(true);
  });
});
