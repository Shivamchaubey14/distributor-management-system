/**
 * Seed data for the mock API (development and UI review only; never part of a
 * production build). Every demo account uses OTP 123456 or password Demo@12345.
 */
import type { SystemRole } from '@dms/contracts';
import type { DistributorStatus, Language } from '@dms/domain';

export const DEMO_OTP = '123456';
export const DEMO_PASSWORD = 'Demo@12345';

export interface MockDistributor {
  id: number;
  code: string | null;
  firmName: string;
  ownerName: string;
  status: DistributorStatus;
  statusReason: string | null;
  routeIds: number[];
  primaryRouteId: number | null;
  submittedAt: string;
  documentsUploaded: number;
}

export interface MockUser {
  id: number;
  userType: 'STAFF' | 'DISTRIBUTOR';
  fullName: string;
  mobile: string;
  email: string | null;
  password: string | null;
  twoFactor: boolean;
  /** Role codes: system roles or custom roles created on the Roles page. */
  roles: string[];
  routeIds: number[];
  language: Language;
  distributorId: number | null;
  status?: 'ACTIVE' | 'INACTIVE' | 'LOCKED';
  lastLoginAt?: string | null;
  createdAt?: string;
  /** DEC-063: sidebar pages an admin chose for this staff user; absent or null follows the roles. */
  pages?: string[] | null;
}

export const DISTRIBUTORS: MockDistributor[] = [
  {
    id: 1,
    code: 'SD10001',
    firmName: 'Govind Kumar Traders',
    ownerName: 'Govind Kumar',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [1],
    primaryRouteId: 1,
    submittedAt: '2025-06-02T05:30:00.000Z',
    documentsUploaded: 4,
  },
  {
    id: 2,
    code: null,
    firmName: 'Sharma Dairy Agency',
    ownerName: 'Ramesh Sharma',
    status: 'PENDING_APPROVAL',
    statusReason: null,
    routeIds: [],
    primaryRouteId: null,
    submittedAt: '2025-08-28T06:10:00.000Z',
    documentsUploaded: 3,
  },
  {
    id: 3,
    code: null,
    firmName: 'Verma Milk Point',
    ownerName: 'Sunil Verma',
    status: 'REJECTED',
    statusReason: 'FSSAI licence has expired. Please upload a valid licence.',
    routeIds: [],
    primaryRouteId: null,
    submittedAt: '2025-08-20T09:00:00.000Z',
    documentsUploaded: 3,
  },
  // Active distributors without demo logins, so lists and charts have content.
  {
    id: 4,
    code: 'SD10002',
    firmName: 'Shiv Shakti Dairy',
    ownerName: 'Rajesh Tiwari',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [2],
    primaryRouteId: 2,
    submittedAt: '2025-01-10T05:30:00.000Z',
    documentsUploaded: 4,
  },
  {
    id: 5,
    code: 'SD10003',
    firmName: 'Annapurna Milk Agency',
    ownerName: 'Meena Gupta',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [3],
    primaryRouteId: 3,
    submittedAt: '2025-02-11T05:30:00.000Z',
    documentsUploaded: 4,
  },
  {
    id: 6,
    code: 'SD10004',
    firmName: 'Saryu Distributors',
    ownerName: 'Arvind Pandey',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [1],
    primaryRouteId: 1,
    submittedAt: '2025-03-12T05:30:00.000Z',
    documentsUploaded: 4,
  },
  {
    id: 7,
    code: 'SD10005',
    firmName: 'Gomti Dairy Point',
    ownerName: 'Imran Khan',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [2],
    primaryRouteId: 2,
    submittedAt: '2025-04-13T05:30:00.000Z',
    documentsUploaded: 4,
  },
  {
    id: 8,
    code: 'SD10006',
    firmName: 'Ram Janaki Traders',
    ownerName: 'Suresh Yadav',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [1],
    primaryRouteId: 1,
    submittedAt: '2025-05-14T05:30:00.000Z',
    documentsUploaded: 4,
  },
  {
    id: 9,
    code: 'SD10007',
    firmName: 'Hazratganj Milk Centre',
    ownerName: 'Neha Srivastava',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [2],
    primaryRouteId: 2,
    submittedAt: '2025-06-15T05:30:00.000Z',
    documentsUploaded: 4,
  },
  {
    id: 10,
    code: 'SD10008',
    firmName: 'Faizabad Fresh Agency',
    ownerName: 'Manoj Verma',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [1],
    primaryRouteId: 1,
    submittedAt: '2025-07-16T05:30:00.000Z',
    documentsUploaded: 4,
  },
  {
    id: 11,
    code: 'SD10009',
    firmName: 'Chinhat Dairy Supplies',
    ownerName: 'Deepak Maurya',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [3],
    primaryRouteId: 3,
    submittedAt: '2025-08-17T05:30:00.000Z',
    documentsUploaded: 4,
  },
  {
    id: 12,
    code: 'SD10010',
    firmName: 'Kaiserbagh Traders',
    ownerName: 'Alok Mishra',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [2],
    primaryRouteId: 2,
    submittedAt: '2025-01-18T05:30:00.000Z',
    documentsUploaded: 4,
  },
  {
    id: 13,
    code: 'SD10011',
    firmName: 'Bikapur Milk Agency',
    ownerName: 'Ravi Shukla',
    status: 'ACTIVE',
    statusReason: null,
    routeIds: [1],
    primaryRouteId: 1,
    submittedAt: '2025-02-10T05:30:00.000Z',
    documentsUploaded: 4,
  },
];

const staff = (
  id: number,
  fullName: string,
  email: string,
  mobile: string,
  roles: SystemRole[],
  extra: Partial<MockUser> = {},
): MockUser => ({
  id,
  userType: 'STAFF',
  fullName,
  mobile,
  email,
  password: DEMO_PASSWORD,
  twoFactor: false,
  roles,
  routeIds: [],
  language: 'en',
  distributorId: null,
  ...extra,
});

export const USERS: MockUser[] = [
  {
    id: 101,
    userType: 'DISTRIBUTOR',
    fullName: 'Govind Kumar',
    mobile: '+919876543210',
    email: 'govind@example.in',
    password: null,
    twoFactor: false,
    roles: ['DISTRIBUTOR'],
    routeIds: [],
    language: 'hi',
    distributorId: 1,
  },
  {
    id: 102,
    userType: 'DISTRIBUTOR',
    fullName: 'Ramesh Sharma',
    mobile: '+919123456789',
    email: null,
    password: null,
    twoFactor: false,
    roles: ['DISTRIBUTOR'],
    routeIds: [],
    language: 'en',
    distributorId: 2,
  },
  {
    id: 103,
    userType: 'DISTRIBUTOR',
    fullName: 'Sunil Verma',
    mobile: '+919000000001',
    email: null,
    password: null,
    twoFactor: false,
    roles: ['DISTRIBUTOR'],
    routeIds: [],
    language: 'en',
    distributorId: 3,
  },
  staff(1, 'Anita Singh', 'superadmin@shwetdhara.test', '+919800000001', ['SUPER_ADMIN'], {
    twoFactor: true,
  }),
  staff(2, 'Rahul Mishra', 'admin@shwetdhara.test', '+919800000002', ['ADMIN']),
  staff(3, 'Pooja Yadav', 'ops@shwetdhara.test', '+919800000003', ['OPS_STAFF'], {
    routeIds: [1],
  }),
  staff(4, 'Vikas Gupta', 'reports@shwetdhara.test', '+919800000004', ['REPORTING']),
  staff(5, 'Suresh Yadav', 'dispatch@shwetdhara.test', '+919800000005', ['DISPATCHER']),
];

/** Shown on the login page in demo builds so reviewers can sign in. */
export const DEMO_ACCOUNTS = {
  distributorMobile: '98765 43210',
  pendingMobile: '91234 56789',
  rejectedMobile: '90000 00001',
  staffEmails: [
    'superadmin@shwetdhara.test',
    'admin@shwetdhara.test',
    'ops@shwetdhara.test',
    'reports@shwetdhara.test',
    'dispatch@shwetdhara.test',
  ],
};
