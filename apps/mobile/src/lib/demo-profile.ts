/**
 * The distributor's business details as the web portal's More page shows
 * them (from the same seed: Govind Kumar Traders, SD10001). Read-only in
 * release 1: changes go through the dairy (Q-12). Until the API exists.
 */
import { create } from 'zustand';
import { businessDateOf, type BusinessDate } from '@dms/domain';
import { PROFILE, ROUTE } from './demo-orders';

export type Verification = 'PENDING' | 'VERIFIED' | 'REJECTED' | 'EXPIRED';

export const BUSINESS = {
  firmName: PROFILE.firmName,
  ownerName: PROFILE.fullName,
  code: PROFILE.code,
  mobile: '+919876543210',
  email: 'accounts1@example.in',
  gstin: '09ABCDE1001F1Z9',
  panMasked: 'ABCDE••••F',
  address: '412, Naka Hindola, Ayodhya, Ayodhya, Uttar Pradesh 224001',
  approvedAt: '2025-06-03' as BusinessDate,
  routes: [{ ...ROUTE, primary: true }],
};

export const DOCUMENTS: {
  id: number;
  nameEn: string;
  nameHi: string;
  status: Verification;
  expiryDate: BusinessDate | null;
  uploadedAt: BusinessDate;
}[] = [
  {
    id: 1,
    nameEn: 'PAN card',
    nameHi: 'पैन कार्ड',
    status: 'VERIFIED',
    expiryDate: null,
    uploadedAt: '2025-06-02',
  },
  {
    id: 2,
    nameEn: 'Cancelled cheque',
    nameHi: 'रद्द चेक',
    status: 'VERIFIED',
    expiryDate: null,
    uploadedAt: '2025-06-02',
  },
  {
    id: 3,
    nameEn: 'FSSAI licence',
    nameHi: 'FSSAI लाइसेंस',
    status: 'VERIFIED',
    expiryDate: '2027-03-31',
    uploadedAt: '2025-06-02',
  },
  {
    id: 4,
    nameEn: 'GST certificate',
    nameHi: 'GST प्रमाणपत्र',
    status: 'VERIFIED',
    expiryDate: null,
    uploadedAt: '2025-06-02',
  },
];

export const BANK = {
  accountHolder: PROFILE.fullName,
  accountNumberMasked: '••••••• 9131',
  bankName: 'State Bank of India',
  branchName: 'Main branch',
  ifsc: 'SBIN0001234',
  status: 'VERIFIED' as Verification,
};

/** The dairy's contacts, from its settings (FR-PRF-06). */
export const SUPPORT = {
  phone: '+919800000099',
  whatsapp: null as string | null,
  email: 'support@shwetdhara.test',
};

export interface DocFile {
  name: string;
  mimeType: string;
  size: number;
  uri: string;
}

export type DemoDocument = (typeof DOCUMENTS)[number] & {
  file: DocFile | null;
  /** The dairy's remarks when it rejected the file. */
  remarks?: string | null;
};

/** FR-PRF-04: PDF, JPG or PNG up to 5 MB. */
export const DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
export const DOC_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Uploaded documents. A new or replaced file waits for the dairy to check it
 * (status "To verify"); the dairy records any new expiry date when it does.
 */
export const useDocuments = create<{
  documents: DemoDocument[];
  replace: (id: number, file: DocFile) => void;
  /** The dairy's check (staff app): verified, or rejected with remarks. */
  review: (id: number, status: Verification, remarks: string | null) => void;
}>((set) => ({
  documents: DOCUMENTS.map((d) => ({ ...d, file: null })),
  replace: (id, file) =>
    set((s) => ({
      documents: s.documents.map((d) =>
        d.id === id
          ? { ...d, file, status: 'PENDING', remarks: null, uploadedAt: businessDateOf(new Date()) }
          : d,
      ),
    })),
  review: (id, status, remarks) =>
    set((s) => ({
      documents: s.documents.map((d) => (d.id === id ? { ...d, status, remarks } : d)),
    })),
}));
