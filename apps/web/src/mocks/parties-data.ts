/**
 * Seed data for distributors' details, documents, bank accounts, retailers,
 * roles, settings and audit history (mock API only). Generated
 * deterministically so every reload and test run sees the same records.
 */
import {
  SYSTEM_ROLE_PERMISSIONS,
  type AppSettings,
  type AuditLog,
  type BankAccount,
  type DistributorDocument,
  type Permission,
  type Retailer,
  type SystemRole,
} from '@dms/contracts';
import { isValidGstin, type DistributorStatus } from '@dms/domain';

/** Distributor fields beyond the summary used by sign-in. */
export interface DistributorDetails {
  mobile: string;
  altMobile: string | null;
  email: string | null;
  gstin: string | null;
  pan: string | null;
  addressLine1: string;
  addressLine2: string | null;
  locality: string | null;
  city: string;
  district: string;
  state: string;
  pincode: string;
  latitude: number | null;
  longitude: number | null;
  approvedAt: string | null;
  createdAt: string;
  version: number;
}

export interface StoredDocument extends DistributorDocument {
  distributorId: number;
}

export interface StoredBankAccount extends BankAccount {
  distributorId: number;
  accountNumber: string;
}

export interface StoredReassignment {
  id: number;
  retailerId: number;
  fromDistributorId: number;
  toDistributorId: number;
  reason: string;
  byName: string;
  at: string;
}

export type StoredRetailer = Omit<Retailer, 'distributorName' | 'routeName'>;

export interface StoredRole {
  id: number;
  code: string;
  nameEn: string;
  nameHi: string | null;
  description: string | null;
  isSystem: boolean;
  permissions: Permission[];
}

const SEEDED_AT = '2026-11-01T04:30:00.000Z';

/** Small deterministic generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PLACES: Record<
  number,
  { city: string; district: string; pincode: string; lat: number; lng: number }
> = {
  1: { city: 'Ayodhya', district: 'Ayodhya', pincode: '224001', lat: 26.7922, lng: 82.1998 },
  2: { city: 'Lucknow', district: 'Lucknow', pincode: '226001', lat: 26.8467, lng: 80.9462 },
  3: { city: 'Lucknow', district: 'Lucknow', pincode: '226010', lat: 26.8721, lng: 81.0019 },
  4: { city: 'Barabanki', district: 'Barabanki', pincode: '225001', lat: 26.9268, lng: 81.1834 },
};

const LOCALITIES = [
  'Civil Lines',
  'Naka Hindola',
  'Gomti Nagar',
  'Aliganj',
  'Indira Nagar',
  'Rikabganj',
  'Chowk',
  'Station Road',
  'Kaiserbagh',
  'Faizabad Road',
];

export function distributorDetails(
  id: number,
  status: DistributorStatus,
  primaryRouteId: number | null,
  submittedAt: string,
  mobile: string | null,
): DistributorDetails {
  const r = rng(id * 97);
  const place = PLACES[primaryRouteId ?? 2]!;
  const n = Math.floor(r() * 900) + 100;
  return {
    mobile: mobile ?? `+9198${String(70000000 + id * 1371).padStart(8, '0')}`,
    altMobile: r() > 0.6 ? `+9194${String(15000000 + id * 2113).padStart(8, '0')}` : null,
    email: r() > 0.4 ? `accounts${id}@example.in` : null,
    gstin: r() > 0.3 ? gstinFor(`09ABCDE${String(1000 + id).slice(-4)}F1Z`) : null,
    pan: `ABCDE${String(1000 + id).slice(-4)}F`,
    addressLine1: `${n}, ${LOCALITIES[id % LOCALITIES.length]}`,
    addressLine2: r() > 0.5 ? 'Near main market' : null,
    locality: LOCALITIES[id % LOCALITIES.length]!,
    city: place.city,
    district: place.district,
    state: 'Uttar Pradesh',
    pincode: place.pincode,
    latitude: status === 'ACTIVE' ? Number((place.lat + (r() - 0.5) / 50).toFixed(5)) : null,
    longitude: status === 'ACTIVE' ? Number((place.lng + (r() - 0.5) / 50).toFixed(5)) : null,
    approvedAt: status === 'ACTIVE' ? addHours(submittedAt, 30) : null,
    createdAt: submittedAt,
    version: 1,
  };
}

/** Completes a 14-character GSTIN prefix with its check character. */
function gstinFor(prefix: string): string {
  for (const c of '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (isValidGstin(prefix + c)) return prefix + c;
  }
  throw new Error(`No check character for ${prefix}`);
}

function addHours(iso: string, hours: number): string {
  return new Date(Date.parse(iso) + hours * 3_600_000).toISOString();
}

const DOC_TYPES = [
  { id: 1, name: 'PAN card', file: 'pan.pdf' },
  { id: 2, name: 'Cancelled cheque', file: 'cheque.jpg' },
  { id: 3, name: 'FSSAI licence', file: 'fssai-licence.pdf' },
  { id: 4, name: 'GST certificate', file: 'gst-certificate.pdf' },
];

export function seedDocuments(
  distributors: {
    id: number;
    status: DistributorStatus;
    submittedAt: string;
    documentsUploaded: number;
  }[],
): StoredDocument[] {
  const docs: StoredDocument[] = [];
  let id = 1;
  for (const d of distributors) {
    for (const type of DOC_TYPES.slice(0, d.documentsUploaded)) {
      let status: DistributorDocument['status'] = 'PENDING';
      let remarks: string | null = null;
      if (d.status === 'ACTIVE') status = 'VERIFIED';
      if (d.status === 'REJECTED' && type.id === 3) {
        status = 'REJECTED';
        remarks = 'Licence expired on 31 Jul 2025.';
      } else if (d.status === 'REJECTED') status = 'VERIFIED';
      docs.push({
        id: id++,
        distributorId: d.id,
        documentTypeId: type.id,
        documentTypeName: type.name,
        documentNumberMasked: type.id === 1 ? `XXXXX${String(1000 + d.id).slice(-4)}X` : null,
        fileName: type.file,
        mimeType: type.file.endsWith('.jpg') ? 'image/jpeg' : 'application/pdf',
        sizeBytes: 180_000 + d.id * 3_517 + type.id * 911,
        expiryDate: type.id === 3 ? (d.status === 'REJECTED' ? '2025-07-31' : '2027-03-31') : null,
        status,
        remarks,
        uploadedAt: d.submittedAt,
      });
    }
  }
  // One active distributor's licence runs out soon, so the "expiring" view has content.
  const soon = docs.find((x) => x.distributorId === 5 && x.documentTypeId === 3);
  if (soon) soon.expiryDate = '2026-12-10';
  return docs;
}

const BANKS = [
  ['State Bank of India', 'SBIN0001234'],
  ['Punjab National Bank', 'PUNB0123400'],
  ['Bank of Baroda', 'BARB0AYODHY'],
  ['HDFC Bank', 'HDFC0001234'],
] as const;

export function seedBankAccounts(
  distributors: { id: number; ownerName: string; status: DistributorStatus; submittedAt: string }[],
): StoredBankAccount[] {
  return distributors
    .filter((d) => d.status !== 'REJECTED')
    .map((d, i) => {
      const [bankName, ifsc] = BANKS[i % BANKS.length]!;
      const accountNumber = String(30_000_000_000 + d.id * 7_919_131);
      return {
        id: i + 1,
        distributorId: d.id,
        accountHolder: d.ownerName,
        accountNumber,
        accountNumberMasked: `XXXXXXX${accountNumber.slice(-4)}`,
        ifsc,
        bankName,
        branchName: 'Main branch',
        isPrimary: true,
        // One active distributor's new account still waits for verification (dashboard alert).
        verificationStatus: d.status === 'ACTIVE' && d.id !== 6 ? 'VERIFIED' : 'PENDING',
        remarks: null,
        updatedAt: d.submittedAt,
      };
    });
}

const SHOP_WORDS = [
  'Sharma',
  'Gupta',
  'Shree Ram',
  'Jai Mata Di',
  'Krishna',
  'Annapurna',
  'Balaji',
  'Hanuman',
  'Laxmi',
  'Ganga',
  'Saraswati',
  'Om',
  'Ganesh',
  'Shiv',
];
const SHOP_KINDS = [
  'General Store',
  'Kirana',
  'Dairy Booth',
  'Sweets',
  'Milk Centre',
  'Provision Store',
];
const OWNERS = [
  'Ramesh',
  'Suresh',
  'Mahesh',
  'Anil',
  'Sunita',
  'Pooja',
  'Rakesh',
  'Vinod',
  'Kavita',
  'Arun',
  'Deepak',
  'Neeraj',
];
const SURNAMES = ['Gupta', 'Yadav', 'Verma', 'Mishra', 'Singh', 'Pandey', 'Srivastava', 'Tiwari'];

/** 14 retailers per active distributor: one inactive, two without a location. */
export function seedRetailers(
  distributors: { id: number; status: DistributorStatus; routeIds: number[] }[],
): StoredRetailer[] {
  const out: StoredRetailer[] = [];
  let id = 1;
  for (const d of distributors.filter((x) => x.status === 'ACTIVE')) {
    const r = rng(d.id * 7919);
    for (let i = 0; i < 14; i += 1) {
      const routeId = d.routeIds[i % d.routeIds.length]!;
      const place = PLACES[routeId]!;
      const located = i % 7 !== 3;
      const shop = `${SHOP_WORDS[Math.floor(r() * SHOP_WORDS.length)]} ${SHOP_KINDS[Math.floor(r() * SHOP_KINDS.length)]}`;
      out.push({
        id,
        code: `R${String(10000 + id)}`,
        distributorId: d.id,
        shopName: shop,
        ownerName: `${OWNERS[Math.floor(r() * OWNERS.length)]} ${SURNAMES[Math.floor(r() * SURNAMES.length)]}`,
        mobile: `+919${String(100000000 + id * 7_331_7).slice(-9)}`,
        altMobile: null,
        address: `${Math.floor(r() * 300) + 1}, ${LOCALITIES[(id + i) % LOCALITIES.length]}`,
        locality: LOCALITIES[(id + i) % LOCALITIES.length]!,
        city: place.city,
        pincode: place.pincode,
        routeId,
        latitude: located ? Number((place.lat + (r() - 0.5) / 30).toFixed(5)) : null,
        longitude: located ? Number((place.lng + (r() - 0.5) / 30).toFixed(5)) : null,
        locationAccuracyM: located ? Math.round(5 + r() * 20) : null,
        locationCapturedAt: located ? SEEDED_AT : null,
        status: i === 13 ? 'INACTIVE' : 'ACTIVE',
        statusReason: i === 13 ? 'Shop closed for renovation' : null,
        version: 1,
        updatedAt: SEEDED_AT,
      });
      id += 1;
    }
  }
  return out;
}

const ROLE_NAMES: Record<SystemRole, [string, string, string]> = {
  SUPER_ADMIN: ['Super Admin', 'सुपर एडमिन', 'Everything, including roles and system settings'],
  ADMIN: ['Administrator', 'एडमिनिस्ट्रेटर', 'All business data; no role or system-setting changes'],
  OPS_STAFF: ['Operations Staff', 'ऑपरेशन स्टाफ़', 'Depot, dispatch and crate desk'],
  REPORTING: ['Reporting User', 'रिपोर्टिंग यूज़र', 'Read-only views and reports'],
  DISTRIBUTOR: ['Distributor', 'वितरक', 'A distributor login; cannot be combined with staff roles'],
  // Last, so the earlier roles keep their ids.
  DISPATCHER: [
    'Dispatcher',
    'डिस्पैचर',
    'Loads and sends orders route by route; may send more or less than ordered',
  ],
};

export function seedRoles(): StoredRole[] {
  return (Object.keys(ROLE_NAMES) as SystemRole[]).map((code, i) => ({
    id: i + 1,
    code,
    nameEn: ROLE_NAMES[code][0],
    nameHi: ROLE_NAMES[code][1],
    description: ROLE_NAMES[code][2],
    isSystem: true,
    permissions: [...SYSTEM_ROLE_PERMISSIONS[code]],
  }));
}

/**
 * Defaults follow the decisions and open-question assumptions: one open
 * delivery date (D-05), crate back-dating of 3 days and verification off
 * (Q-16 proposal).
 */
export function seedSettings(): AppSettings {
  return {
    otp: { ttlSeconds: 300, resendAfterSeconds: 30, maxSendsPerHour: 5, maxAttempts: 5 },
    ordering: {
      maxOpenDates: 1,
      horizonDays: 1,
      cutoffReminderMinutes: 60,
      windowOpensAt: '00:00',
    },
    crates: { backdateDays: 3, verificationRequired: false },
    support: {
      phone: '+919800000099',
      whatsapp: null,
      email: 'support@shwetdhara.test',
      hoursEn: null,
      hoursHi: null,
    },
    app: { minAndroidVersion: '1.0.0', minIosVersion: '1.0.0' },
  };
}

export function seedAudit(): AuditLog[] {
  const entry = (
    id: number,
    createdAt: string,
    actorName: string | null,
    action: string,
    entityType: string,
    entityId: string,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null,
  ): AuditLog => ({
    id,
    actorName,
    actorType: actorName ? 'USER' : 'SYSTEM',
    action,
    entityType,
    entityId,
    before,
    after,
    ip: actorName ? '10.0.4.21' : null,
    requestId: `seed-${id}`,
    createdAt,
  });
  return [
    entry(
      1,
      '2025-06-03T11:30:00.000Z',
      'Rahul Mishra',
      'distributor.approve',
      'distributor',
      '1',
      { status: 'PENDING_APPROVAL' },
      { status: 'ACTIVE', code: 'SD10001', routeIds: [1] },
    ),
    entry(
      2,
      '2025-08-21T07:15:00.000Z',
      'Rahul Mishra',
      'distributor.reject',
      'distributor',
      '3',
      { status: 'PENDING_APPROVAL' },
      { status: 'REJECTED', reason: 'FSSAI licence has expired. Please upload a valid licence.' },
    ),
    entry(
      3,
      '2026-03-25T06:00:00.000Z',
      'Rahul Mishra',
      'price.import',
      'price',
      'import-2026-04',
      null,
      { created: 14, effectiveFrom: '2026-04-01' },
    ),
    entry(
      4,
      '2026-11-01T04:30:00.000Z',
      null,
      'order.auto_confirm',
      'order',
      'AM261101',
      { status: 'SUBMITTED' },
      { status: 'CONFIRMED' },
    ),
  ];
}
