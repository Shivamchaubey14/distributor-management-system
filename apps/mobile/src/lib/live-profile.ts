/**
 * The distributor's profile with the API (Phase 4.6): business details,
 * routes, bank account, documents and the dairy's contacts, from
 * GET /me/profile; a replaced document goes to POST /me/documents and waits
 * for the dairy to check it.
 *
 * The profile screens read BUSINESS, BANK and useDocuments (demo-profile.ts);
 * with the API (LIVE) those are filled from it, so the screens stay as they are.
 */
import { useQuery } from '@tanstack/react-query';
import type { DistributorDocument, MyProfile } from '@dms/contracts';
import { businessDateOf, type BusinessDate } from '@dms/domain';
import { useSession } from '@/stores/session';
import { LIVE, profile } from './api';
import { remember, useHydrate } from './offline/cache';
import { ME } from './catalogue-live';
import { BANK, BUSINESS, useDocuments, type DemoDocument, type DocFile } from './demo-profile';
import { usePlatform } from './staff/platform';

const toDoc = (d: DistributorDocument): DemoDocument => ({
  // The screens address a document by its type: a new upload replaces that type's file.
  id: d.documentTypeId,
  nameEn: d.documentTypeName,
  nameHi: d.documentTypeName,
  status: d.status === 'SUPERSEDED' ? 'PENDING' : d.status,
  expiryDate: (d.expiryDate ?? null) as BusinessDate | null,
  uploadedAt: businessDateOf(new Date(d.uploadedAt)),
  file: null,
  remarks: d.remarks,
});

export function applyProfile(p: MyProfile) {
  const d = p.distributor;
  ME.distributorId = d.id;
  Object.assign(BUSINESS, {
    firmName: d.firmName,
    ownerName: d.ownerName,
    code: d.code ?? '',
    mobile: d.mobile,
    email: d.email ?? '',
    gstin: d.gstin ?? '',
    panMasked: d.panMasked ?? '',
    address: [d.addressLine1, d.addressLine2, d.locality, d.city, d.district, d.state]
      .filter(Boolean)
      .join(', ')
      .concat(d.pincode ? ` ${d.pincode}` : ''),
    approvedAt: (d.approvedAt ? businessDateOf(new Date(d.approvedAt)) : '') as BusinessDate,
    routes: d.routes.map((r) => ({ id: r.id, code: r.code, name: r.name, primary: r.isPrimary })),
  });
  const bank = p.bankAccounts.find((b) => b.isPrimary) ?? p.bankAccounts[0];
  if (bank)
    Object.assign(BANK, {
      accountHolder: bank.accountHolder,
      accountNumberMasked: bank.accountNumberMasked,
      bankName: bank.bankName ?? '',
      branchName: bank.branchName ?? '',
      ifsc: bank.ifsc,
      status: bank.verificationStatus,
    });
  usePlatform.setState((s) => ({
    settings: {
      ...s.settings,
      support: { ...s.settings.support, ...p.support },
    },
  }));
  // Setting the documents also re-renders the profile screen with the details above.
  useDocuments.setState({
    documents: p.documents.filter((x) => x.status !== 'SUPERSEDED').map(toDoc),
  });
}

if (LIVE) {
  useDocuments.setState({
    documents: [],
    replace: (id: number, file: DocFile) => {
      // Shown as "to verify" at once; the API's answer replaces it.
      useDocuments.setState((s) => ({
        documents: s.documents.map((d) =>
          d.id === id ? { ...d, file, status: 'PENDING' as const, remarks: null } : d,
        ),
      }));
      const rnFile = { uri: file.uri, name: file.name, type: file.mimeType } as unknown as Blob;
      void profile
        .uploadDocument(rnFile, id)
        .then((doc) =>
          useDocuments.setState((s) => ({
            documents: s.documents.map((d) => (d.id === id ? { ...toDoc(doc), file } : d)),
          })),
        )
        .catch(() => loadProfile().catch(() => undefined));
    },
  });
}

export async function loadProfile() {
  const p = await profile.me();
  applyProfile(p);
  remember('profile', p);
}

/** Keep the profile fresh while the distributor app is open (every 5 minutes). */
export function useLiveProfile() {
  // Offline: the profile as last read (it cannot be changed offline, SRS §14).
  useHydrate<MyProfile>('profile', applyProfile);
  return useQuery({
    queryKey: ['live-profile'],
    enabled:
      LIVE &&
      useSession.getState().session?.kind === 'distributor' &&
      !useSession.getState().session?.applicant,
    refetchInterval: 300_000,
    queryFn: async () => {
      await loadProfile();
      return Date.now();
    },
  });
}
