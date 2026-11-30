/**
 * Distributors as the dairy sees them on the phone (DEC-055 part 2): the
 * business details, documents and bank account the web admin shows, from the
 * same deterministic seed (apps/web/src/mocks/parties-data.ts), and the staff
 * actions on them: approve an application with a route and a new code, reject
 * it with a reason, suspend, deactivate or reactivate, and verify or reject
 * documents and bank details.
 *
 * Govind Kumar's (SD10001) documents are his app's own (useDocuments), so a
 * verification here shows in his Profile at once, and a file he replaces
 * there waits here for checking. Until the API exists (Phase 3).
 */
import * as Crypto from 'expo-crypto';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { businessDateOf, isValidGstin, type DistributorStatus } from '@dms/domain';
import { BANK, BUSINESS, DOCUMENTS, useDocuments, type Verification } from '../demo-profile';
import {
  allDistributors,
  DISTRIBUTORS,
  distributorOf,
  GOVIND,
  useDairy,
  type Distributor,
} from './dairy';
import { isApiError } from '@dms/api-client';
import { distributors as distributorsApi, LIVE } from '../api';
import { audit } from './platform';

/** When each application was sent (the web seed's submittedAt). */
const SUBMITTED: Record<number, string> = {
  1: '2025-06-02T05:30:00.000Z',
  2: '2025-08-28T06:10:00.000Z',
  3: '2025-08-20T09:00:00.000Z',
  4: '2025-01-10T05:30:00.000Z',
  5: '2025-02-11T05:30:00.000Z',
  6: '2025-03-12T05:30:00.000Z',
  7: '2025-04-13T05:30:00.000Z',
  8: '2025-05-14T05:30:00.000Z',
  9: '2025-06-15T05:30:00.000Z',
  10: '2025-07-16T05:30:00.000Z',
  11: '2025-08-17T05:30:00.000Z',
  12: '2025-01-18T05:30:00.000Z',
  13: '2025-02-10T05:30:00.000Z',
};
/** The rejected applicant's reason, as the web seed has it. */
export const SEED_REASONS: Record<number, string> = {
  3: 'FSSAI licence has expired. Please upload a valid licence.',
};

/** Small deterministic generator (mulberry32), as the web seed. */
function rng(seed: number): () => number {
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

function gstinFor(prefix: string): string | null {
  for (const c of '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ')
    if (isValidGstin(prefix + c)) return prefix + c;
  return null;
}

export interface PartyDetails {
  email: string | null;
  gstin: string | null;
  panMasked: string;
  address: string;
  city: string;
  district: string;
  latitude: number | null;
  longitude: number | null;
  submittedAt: string;
}

/** A distributor's business details (the web seed's distributorDetails). */
export function detailsOf(d: Distributor): PartyDetails {
  const edited = useParties.getState().details[d.id];
  return edited ? { ...seedDetails(d), ...edited } : seedDetails(d);
}

function seedDetails(d: Distributor): PartyDetails {
  if (d.id === GOVIND)
    return {
      email: BUSINESS.email,
      gstin: BUSINESS.gstin,
      panMasked: BUSINESS.panMasked,
      address: BUSINESS.address,
      city: 'Ayodhya',
      district: 'Ayodhya',
      latitude: 26.7922,
      longitude: 82.1998,
      submittedAt: SUBMITTED[1]!,
    };
  const r = rng(d.id * 97);
  const place = PLACES[d.routeId ?? 2] ?? PLACES[2]!;
  const n = Math.floor(r() * 900) + 100;
  r();
  const email = r() > 0.4 ? `accounts${d.id}@example.in` : null;
  const gstin = r() > 0.3 ? gstinFor(`09ABCDE${String(1000 + d.id).slice(-4)}F1Z`) : null;
  const line2 = r() > 0.5 ? ', Near main market' : '';
  const locality = LOCALITIES[d.id % LOCALITIES.length]!;
  const active = d.status !== 'PENDING_APPROVAL' && d.status !== 'REJECTED';
  return {
    email,
    gstin,
    panMasked: `ABCDE••••F`,
    address: `${n}, ${locality}${line2}, ${place.city}, ${place.district}, Uttar Pradesh ${place.pincode}`,
    city: place.city,
    district: place.district,
    latitude: active ? Number((place.lat + (r() - 0.5) / 50).toFixed(5)) : null,
    longitude: active ? Number((place.lng + (r() - 0.5) / 50).toFixed(5)) : null,
    submittedAt: SUBMITTED[d.id] ?? '2025-01-01T05:30:00.000Z',
  };
}

export interface PartyDocument {
  /** `${distributorId}-${typeId}` */
  key: string;
  distributorId: number;
  typeId: number;
  nameEn: string;
  nameHi: string;
  status: Verification;
  remarks: string | null;
  expiryDate: string | null;
  uploadedAt: string;
  numberMasked: string | null;
  /** With the API: the document's id (a check is sent for it). */
  apiId?: number;
}

export interface PartyBank {
  distributorId: number;
  holder: string;
  numberMasked: string;
  number: string;
  ifsc: string;
  bankName: string;
  branchName: string;
  status: Verification;
  remarks: string | null;
  /** With the API: the account's id (a check is sent for it). */
  apiId?: number;
}

const DOC_NAMES = DOCUMENTS.map((d) => ({ id: d.id, nameEn: d.nameEn, nameHi: d.nameHi }));
const UPLOADED: Record<number, number> = { 2: 3, 3: 3 };

function seedDocuments(): PartyDocument[] {
  const docs: PartyDocument[] = [];
  for (const d of DISTRIBUTORS) {
    if (d.id === GOVIND) continue;
    for (const type of DOC_NAMES.slice(0, UPLOADED[d.id] ?? 4)) {
      let status: Verification = d.status === 'PENDING_APPROVAL' ? 'PENDING' : 'VERIFIED';
      let remarks: string | null = null;
      if (d.status === 'REJECTED' && type.id === 3) {
        status = 'REJECTED';
        remarks = 'Licence expired on 31 Jul 2025.';
      }
      docs.push({
        key: `${d.id}-${type.id}`,
        distributorId: d.id,
        typeId: type.id,
        nameEn: type.nameEn,
        nameHi: type.nameHi,
        status,
        remarks,
        expiryDate:
          type.id === 3
            ? d.status === 'REJECTED'
              ? '2025-07-31'
              : d.id === 5
                ? '2026-12-10'
                : '2027-03-31'
            : null,
        uploadedAt: businessDateOf(new Date(SUBMITTED[d.id] ?? Date.now())),
        numberMasked: type.id === 1 ? `XXXXX${String(1000 + d.id).slice(-4)}X` : null,
      });
    }
  }
  return docs;
}

const BANKS = [
  ['State Bank of India', 'SBIN0001234'],
  ['Punjab National Bank', 'PUNB0123400'],
  ['Bank of Baroda', 'BARB0AYODHY'],
  ['HDFC Bank', 'HDFC0001234'],
] as const;

function seedBanks(): PartyBank[] {
  return DISTRIBUTORS.filter((d) => d.status !== 'REJECTED').map((d, i) => {
    if (d.id === GOVIND)
      return {
        distributorId: d.id,
        holder: BANK.accountHolder,
        numberMasked: BANK.accountNumberMasked,
        number: '30007919131',
        ifsc: BANK.ifsc,
        bankName: BANK.bankName,
        branchName: BANK.branchName,
        status: BANK.status,
        remarks: null,
      };
    const [bankName, ifsc] = BANKS[i % BANKS.length]!;
    const number = String(30_000_000_000 + d.id * 7_919_131);
    return {
      distributorId: d.id,
      holder: d.ownerName,
      numberMasked: `••••••• ${number.slice(-4)}`,
      number,
      ifsc,
      bankName,
      branchName: 'Main branch',
      // One active distributor's new account still waits for verification (as the web seed).
      status: d.status === 'ACTIVE' && d.id !== 6 ? 'VERIFIED' : 'PENDING',
      remarks: null,
    };
  });
}

export interface PartyEvent {
  distributorId: number;
  status: DistributorStatus;
  at: string;
  by: string;
  reason: string | null;
}

interface PartiesState {
  /** Business details staff entered or changed on the phone. */
  details: Record<number, Partial<PartyDetails>>;
  documents: PartyDocument[];
  banks: PartyBank[];
  events: PartyEvent[];
  reviewDocument: (key: string, status: Verification, remarks: string | null) => void;
  reviewBank: (distributorId: number, status: Verification, remarks: string | null) => void;
  log: (e: PartyEvent) => void;
}

export const useParties = create<PartiesState>((set) => ({
  details: {},
  documents: seedDocuments(),
  banks: seedBanks(),
  events: [],
  reviewDocument: (key, status, remarks) =>
    set((s) => ({
      documents: s.documents.map((d) => (d.key === key ? { ...d, status, remarks } : d)),
    })),
  reviewBank: (distributorId, status, remarks) =>
    set((s) => ({
      banks: s.banks.map((b) =>
        b.distributorId === distributorId ? { ...b, status, remarks } : b,
      ),
    })),
  log: (e) => set((s) => ({ events: [e, ...s.events] })),
}));

/** With the API: a distributor's current documents, read when their page is open. */
export async function loadDocumentsOf(distributorId: number) {
  const rows = await distributorsApi.documents(distributorId);
  const docs: PartyDocument[] = rows
    .filter((d) => d.status !== 'SUPERSEDED')
    .map((d) => ({
      key: `${distributorId}-${d.id}`,
      distributorId,
      typeId: d.documentTypeId,
      nameEn: d.documentTypeName,
      nameHi: d.documentTypeName,
      status: d.status as Verification,
      remarks: d.remarks,
      expiryDate: d.expiryDate,
      uploadedAt: businessDateOf(new Date(d.uploadedAt)),
      numberMasked: d.documentNumberMasked,
      apiId: d.id,
    }));
  // The bank account on file (the main one), read with the documents.
  const accounts = await distributorsApi.bankAccounts(distributorId).catch(() => []);
  const main = accounts.find((b) => b.isPrimary) ?? accounts[0];
  const bank: PartyBank[] = main
    ? [
        {
          distributorId,
          holder: main.accountHolder,
          numberMasked: main.accountNumberMasked,
          number: main.accountNumberMasked,
          ifsc: main.ifsc,
          bankName: main.bankName ?? '',
          branchName: main.branchName ?? '',
          status: main.verificationStatus as Verification,
          remarks: main.remarks,
          apiId: main.id,
        },
      ]
    : [];
  useParties.setState((s) => ({
    documents: [...s.documents.filter((x) => x.distributorId !== distributorId), ...docs],
    banks: [...s.banks.filter((b) => b.distributorId !== distributorId), ...bank],
  }));
  return docs.length;
}

/** A distributor's documents; Govind Kumar's come from his app's store (on the demo). */
export function useDocumentsOf(distributorId: number): PartyDocument[] {
  const mine = useDocuments((s) => s.documents);
  const others = useParties((s) => s.documents);
  useQuery({
    queryKey: ['live-documents', distributorId],
    enabled: LIVE,
    refetchInterval: 60_000,
    queryFn: () => loadDocumentsOf(distributorId),
  });
  if (LIVE || distributorId !== GOVIND)
    return others.filter((d) => d.distributorId === distributorId);
  return mine.map((d) => ({
    key: `${GOVIND}-${d.id}`,
    distributorId: GOVIND,
    typeId: d.id,
    nameEn: d.nameEn,
    nameHi: d.nameHi,
    status: d.status,
    remarks: d.remarks ?? null,
    expiryDate: d.expiryDate,
    uploadedAt: d.uploadedAt,
    numberMasked: d.id === 1 ? 'XXXXX1001X' : null,
  }));
}

/** Verify or reject a document; Govind Kumar's is written to his app's store. */
export function reviewDocument(
  doc: PartyDocument,
  status: Verification,
  remarks: string | null,
  who = '',
) {
  audit({
    actor: who || null,
    action: status === 'VERIFIED' ? 'document.verified' : 'document.rejected',
    entityType: 'distributor_document',
    entityId: doc.key,
    before: { status: doc.status },
    after: { status, remarks },
  });
  if (LIVE) {
    // With the API: the check is recorded there (and audited); the list is read again.
    void distributorsApi
      .verifyDocument(doc.distributorId, doc.apiId!, status as 'VERIFIED', remarks)
      .finally(() => loadDocumentsOf(doc.distributorId).catch(() => undefined));
    useParties.getState().reviewDocument(doc.key, status, remarks);
    return;
  }
  if (doc.distributorId === GOVIND) useDocuments.getState().review(doc.typeId, status, remarks);
  else useParties.getState().reviewDocument(doc.key, status, remarks);
}

/** Documents waiting for a check, across every distributor (dashboard and Manage badge). */
export function usePendingDocuments(): number {
  const mine = useDocuments((s) => s.documents);
  const others = useParties((s) => s.documents);
  return (
    mine.filter((d) => d.status === 'PENDING').length +
    others.filter((d) => d.status === 'PENDING').length
  );
}

export type PartyError = 'REASON_REQUIRED' | 'ROUTE_REQUIRED' | 'INVALID_STATUS';

/** The next free distributor code (SD10012, …). */
function nextCode(): string {
  const used = allDistributors()
    .map((d) => distributorOf(d.id)?.code)
    .filter((c): c is string => !!c)
    .map((c) => Number(c.slice(2)));
  return `SD${Math.max(10000, ...used) + 1}`;
}

/** Approve an application (FR-AUTH-13): a route, a new code, and it can order. */
export function approveDistributor(
  id: number,
  routeId: number | null,
  who: string,
): string | PartyError {
  const d = distributorOf(id);
  if (!d || d.status !== 'PENDING_APPROVAL') return 'INVALID_STATUS';
  if (routeId === null) return 'ROUTE_REQUIRED';
  const code = nextCode();
  const at = new Date().toISOString();
  useDairy.getState().changeDistributor(id, {
    status: 'ACTIVE',
    code,
    routeId,
    statusReason: null,
    approvedAt: at,
  });
  useParties.getState().log({ distributorId: id, status: 'ACTIVE', at, by: who, reason: null });
  audit({
    actor: who,
    action: 'distributor.approve',
    entityType: 'distributor',
    entityId: code,
    before: { status: 'PENDING_APPROVAL' },
    after: { status: 'ACTIVE', code, routeIds: [routeId] },
  });
  return code;
}

/** Reject an application with the reason the applicant sees. */
export function rejectDistributor(id: number, reason: string, who: string): PartyError | null {
  const d = distributorOf(id);
  if (!d || d.status !== 'PENDING_APPROVAL') return 'INVALID_STATUS';
  if (!reason.trim()) return 'REASON_REQUIRED';
  const at = new Date().toISOString();
  useDairy.getState().changeDistributor(id, { status: 'REJECTED', statusReason: reason.trim() });
  useParties
    .getState()
    .log({ distributorId: id, status: 'REJECTED', at, by: who, reason: reason.trim() });
  return null;
}

/** Suspend or deactivate (a reason is required) or reactivate an approved distributor. */
export function setDistributorStatus(
  id: number,
  status: 'ACTIVE' | 'SUSPENDED' | 'INACTIVE',
  reason: string | null,
  who: string,
): PartyError | null {
  const d = distributorOf(id);
  const allowed: DistributorStatus[] = status === 'ACTIVE' ? ['SUSPENDED', 'INACTIVE'] : ['ACTIVE'];
  if (!d || !allowed.includes(d.status)) return 'INVALID_STATUS';
  if (status !== 'ACTIVE' && !reason?.trim()) return 'REASON_REQUIRED';
  const at = new Date().toISOString();
  const why = reason?.trim() || null;
  useDairy.getState().changeDistributor(id, {
    status,
    statusReason: status === 'ACTIVE' ? null : why,
  });
  useParties.getState().log({ distributorId: id, status, at, by: who, reason: why });
  audit({
    actor: who,
    action: `distributor.status.${status.toLowerCase()}`,
    entityType: 'distributor',
    entityId: d.code ?? String(id),
    before: { status: d.status },
    after: { status, reason: why },
  });
  return null;
}

export interface DistributorInput {
  firmName: string;
  ownerName: string;
  /** +91 and ten digits. */
  mobile: string;
  email: string | null;
  gstin: string | null;
  pan: string | null;
  address: string;
  city: string;
  district: string;
  pincode: string;
  routeId: number | null;
}

export type DistributorFormError =
  | 'FIRM'
  | 'OWNER'
  | 'MOBILE'
  | 'MOBILE_TAKEN'
  | 'EMAIL'
  | 'GSTIN'
  | 'PAN'
  | 'ADDRESS'
  | 'PINCODE'
  | 'ROUTE';

const MOBILE = /^\+91[6-9]\d{9}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;

/** The web form's checks (distributorInputSchema), field by field. */
export function checkDistributor(
  input: DistributorInput,
  exceptId?: number,
): DistributorFormError | null {
  if (!input.firmName.trim()) return 'FIRM';
  if (!input.ownerName.trim()) return 'OWNER';
  if (!MOBILE.test(input.mobile)) return 'MOBILE';
  if (
    allDistributors().some(
      (d) =>
        d.id !== exceptId &&
        distributorOf(d.id)?.mobile === input.mobile &&
        distributorOf(d.id)?.status !== 'REJECTED',
    )
  )
    return 'MOBILE_TAKEN';
  if (input.email && !EMAIL.test(input.email)) return 'EMAIL';
  if (input.gstin && !isValidGstin(input.gstin.toUpperCase())) return 'GSTIN';
  if (input.pan && !PAN.test(input.pan.toUpperCase())) return 'PAN';
  if (!input.address.trim() || !input.city.trim()) return 'ADDRESS';
  if (!/^\d{6}$/.test(input.pincode)) return 'PINCODE';
  if (input.routeId === null) return 'ROUTE';
  return null;
}

const detailsFrom = (input: DistributorInput): Partial<PartyDetails> => ({
  // PAN is only replaced when a new one is typed (the web keeps the stored one).
  ...(input.pan
    ? {
        panMasked: `${input.pan.toUpperCase().slice(0, 5)}••••${input.pan.toUpperCase().slice(-1)}`,
      }
    : {}),
  email: input.email?.trim() || null,
  gstin: input.gstin?.trim().toUpperCase() || null,
  address: [
    input.address.trim(),
    input.city.trim(),
    input.district.trim(),
    'Uttar Pradesh',
    input.pincode,
  ]
    .filter(Boolean)
    .join(', '),
  city: input.city.trim(),
  district: input.district.trim() || input.city.trim(),
});

/**
 * A distributor the dairy onboards itself (distributors.create, as the web's
 * Add distributor): active at once with the next code, on one route; they
 * sign in with an OTP on their mobile.
 */
export function createDistributor(
  input: DistributorInput,
  who: string,
): Distributor | DistributorFormError {
  const e = checkDistributor(input);
  if (e) return e;
  const id = Math.max(...allDistributors().map((d) => d.id)) + 1;
  const at = new Date().toISOString();
  const d: Distributor = {
    id,
    code: nextCode(),
    firmName: input.firmName.trim(),
    ownerName: input.ownerName.trim(),
    status: 'ACTIVE',
    routeId: input.routeId,
    mobile: input.mobile,
    statusReason: null,
  };
  useDairy.setState((s) => ({
    added: [...s.added, d],
    changes: { ...s.changes, [id]: { approvedAt: at } },
  }));
  useParties.setState((s) => ({
    details: {
      ...s.details,
      [id]: { ...detailsFrom(input), submittedAt: at, latitude: null, longitude: null },
    },
  }));
  useParties.getState().log({ distributorId: id, status: 'ACTIVE', at, by: who, reason: null });
  audit({
    actor: who,
    action: 'distributor.create',
    entityType: 'distributor',
    entityId: d.code ?? String(id),
    before: null,
    after: { firmName: d.firmName, routeId: d.routeId },
  });
  return d;
}

/** Change a distributor's details (distributors.update; route with distributors.routes.assign). */
export function updateDistributor(
  id: number,
  input: DistributorInput,
  who: string,
): DistributorFormError | null {
  const before = distributorOf(id);
  if (!before) return 'FIRM';
  const e = checkDistributor(input, id);
  if (e) return e;
  useDairy.getState().changeDistributor(id, {
    firmName: input.firmName.trim(),
    ownerName: input.ownerName.trim(),
    mobile: input.mobile,
    routeId: input.routeId,
  });
  useParties.setState((s) => ({
    details: { ...s.details, [id]: { ...s.details[id], ...detailsFrom(input) } },
  }));
  audit({
    actor: who,
    action: before.routeId !== input.routeId ? 'distributor.routes' : 'distributor.update',
    entityType: 'distributor',
    entityId: before.code ?? String(id),
    before: { firmName: before.firmName, mobile: before.mobile, routeId: before.routeId },
    after: { firmName: input.firmName.trim(), mobile: input.mobile, routeId: input.routeId },
  });
  return null;
}

// --- With the API: adding and changing a distributor ------------------------------------------------

export const FORM_ERRORS: readonly string[] = [
  'FIRM',
  'OWNER',
  'MOBILE',
  'MOBILE_TAKEN',
  'EMAIL',
  'GSTIN',
  'PAN',
  'ADDRESS',
  'PINCODE',
  'ROUTE',
];

/** The API's refusal on the form's field, else its own code (shown as a message). */
function formError(err: unknown): DistributorFormError | string {
  if (!isApiError(err)) return 'NETWORK';
  const fields = (
    (err.details as { fields?: { path: string; code: string }[] } | undefined)?.fields ?? []
  ).map((f) => f.path);
  if (err.code === 'DUPLICATE') return 'MOBILE_TAKEN';
  const on: Record<string, DistributorFormError> = {
    firmName: 'FIRM',
    ownerName: 'OWNER',
    mobile: 'MOBILE',
    email: 'EMAIL',
    gstin: 'GSTIN',
    pan: 'PAN',
    addressLine1: 'ADDRESS',
    city: 'ADDRESS',
    district: 'ADDRESS',
    state: 'ADDRESS',
    pincode: 'PINCODE',
    routeIds: 'ROUTE',
    primaryRouteId: 'ROUTE',
  };
  return fields.map((f) => on[f]).find(Boolean) ?? err.code;
}

const addressOf = (input: DistributorInput) => ({
  addressLine1: input.address.trim(),
  city: input.city.trim(),
  district: input.district.trim(),
  pincode: input.pincode.trim(),
});

/** Add a distributor on the API (distributors.create): active, with a code and the route. */
export async function createDistributorLive(
  input: DistributorInput,
): Promise<Distributor | DistributorFormError | string> {
  const e = checkDistributor(input);
  if (e) return e;
  try {
    const d = await distributorsApi.create(
      {
        firmName: input.firmName.trim(),
        ownerName: input.ownerName.trim(),
        mobile: input.mobile,
        email: input.email?.trim() || null,
        gstin: input.gstin?.trim() || null,
        pan: input.pan?.trim() || null,
        ...addressOf(input),
        state: 'Uttar Pradesh',
        routeIds: [input.routeId!],
        primaryRouteId: input.routeId!,
      },
      Crypto.randomUUID(),
    );
    return {
      id: d.id,
      code: d.code,
      firmName: d.firmName,
      ownerName: d.ownerName,
      status: d.status,
      routeId: input.routeId,
      mobile: d.mobile,
    };
  } catch (err) {
    return formError(err);
  }
}

/** Change a distributor on the API (distributors.update; the route with distributors.routes.assign). */
export async function updateDistributorLive(
  id: number,
  input: DistributorInput,
): Promise<DistributorFormError | string | null> {
  const e = checkDistributor(input, id);
  if (e) return e;
  try {
    const now = await distributorsApi.get(id);
    await distributorsApi.update(id, {
      firmName: input.firmName.trim(),
      ownerName: input.ownerName.trim(),
      mobile: input.mobile,
      altMobile: now.altMobile,
      email: input.email?.trim() || null,
      gstin: input.gstin?.trim() || null,
      pan: input.pan?.trim() || undefined,
      ...addressOf(input),
      addressLine2: now.addressLine2,
      locality: now.locality,
      state: now.state,
      version: now.version,
    });
    const primary = now.routes.find((r) => r.isPrimary)?.id ?? null;
    if (input.routeId !== null && input.routeId !== primary)
      await distributorsApi.setRoutes(id, [input.routeId], input.routeId);
    return null;
  } catch (err) {
    return formError(err);
  }
}

// With the API: checking a bank account is sent to it, then the page reads it again.
if (LIVE)
  useParties.setState((s) => ({
    reviewBank: (distributorId: number, status: Verification, remarks: string | null) => {
      const b = useParties.getState().banks.find((x) => x.distributorId === distributorId);
      s.reviewBank(distributorId, status, remarks);
      if (b?.apiId)
        void distributorsApi
          .verifyBankAccount(distributorId, b.apiId, status as 'VERIFIED', remarks)
          .finally(() => loadDocumentsOf(distributorId).catch(() => undefined));
    },
  }));
