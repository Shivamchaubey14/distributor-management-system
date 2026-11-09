/**
 * Sample data for the component catalogue only. Modelled on the reference
 * PDF's products and prices. Never imported by production screens.
 */
import type { OrderStatus } from '@dms/domain';

export interface SampleProduct {
  id: number;
  category: 'milk' | 'curd' | 'lassi' | 'paneer';
  nameEn: string;
  nameHi: string;
  packLabel: string;
  packLabelHi: string;
  price: string;
  mrp: string | null;
  minOrderQty: number;
  orderMultiple: number;
  isAvailable: boolean;
}

export const SAMPLE_PRODUCTS: SampleProduct[] = [
  {
    id: 11,
    category: 'milk',
    nameEn: 'Full Cream Milk',
    nameHi: 'फ़ुल क्रीम दूध',
    packLabel: '1 L Pouch',
    packLabelHi: '1 ली. पाउच',
    price: '54.00',
    mrp: '56.00',
    minOrderQty: 1,
    orderMultiple: 1,
    isAvailable: true,
  },
  {
    id: 12,
    category: 'milk',
    nameEn: 'Toned Milk',
    nameHi: 'टोंड दूध',
    packLabel: '1 L Pouch',
    packLabelHi: '1 ली. पाउच',
    price: '48.00',
    mrp: '50.00',
    minOrderQty: 1,
    orderMultiple: 1,
    isAvailable: true,
  },
  {
    id: 13,
    category: 'milk',
    nameEn: 'Double Toned Milk',
    nameHi: 'डबल टोंड दूध',
    packLabel: '500 ml Pouch',
    packLabelHi: '500 मि.ली. पाउच',
    price: '22.00',
    mrp: null,
    minOrderQty: 12,
    orderMultiple: 12,
    isAvailable: true,
  },
  {
    id: 21,
    category: 'curd',
    nameEn: 'Curd Pouch',
    nameHi: 'दही पाउच',
    packLabel: '500 g',
    packLabelHi: '500 ग्रा.',
    price: '30.00',
    mrp: '32.00',
    minOrderQty: 1,
    orderMultiple: 1,
    isAvailable: true,
  },
  {
    id: 31,
    category: 'lassi',
    nameEn: 'Lassi Sweet',
    nameHi: 'मीठी लस्सी',
    packLabel: '200 ml',
    packLabelHi: '200 मि.ली.',
    price: '20.00',
    mrp: null,
    minOrderQty: 1,
    orderMultiple: 1,
    isAvailable: true,
  },
  {
    id: 41,
    category: 'paneer',
    nameEn: 'Fresh Paneer',
    nameHi: 'ताज़ा पनीर',
    packLabel: '200 g',
    packLabelHi: '200 ग्रा.',
    price: '90.00',
    mrp: '95.00',
    minOrderQty: 1,
    orderMultiple: 1,
    isAvailable: false,
  },
];

export interface SampleOrder {
  id: number;
  orderNumber: string;
  distributor: string;
  cycle: 'AM' | 'PM';
  deliveryDate: string;
  value: string;
  status: OrderStatus;
}

const DISTRIBUTORS = [
  'Govind Kumar Traders',
  'Sharma Dairy Agency',
  'Ayodhya Milk Point',
  'Verma Distributors',
  'Gupta & Sons',
];
const STATUSES: OrderStatus[] = [
  'SUBMITTED',
  'CONFIRMED',
  'PROCESSING',
  'DISPATCHED',
  'DELIVERED',
  'CANCELLED',
  'REJECTED',
  'DRAFT',
];

/** 47 deterministic orders so pagination and sorting can be reviewed. */
export const SAMPLE_ORDERS: SampleOrder[] = Array.from({ length: 47 }, (_, i) => {
  const cycle = i % 2 === 0 ? 'AM' : 'PM';
  const day = 1 + (i % 9);
  const date = `2025-09-${String(day).padStart(2, '0')}`;
  const value = (1200 + ((i * 7919) % 9000)).toFixed(2);
  return {
    id: i + 1,
    orderNumber: `${cycle}2509${String(day).padStart(2, '0')}-${String(100 + i).padStart(6, '0')}`,
    distributor: DISTRIBUTORS[i % DISTRIBUTORS.length]!,
    cycle,
    deliveryDate: date,
    value,
    status: STATUSES[i % STATUSES.length]!,
  };
});

export const SAMPLE_ROUTES = [
  { id: 1, code: 'AYD-01', name: 'Ayodhya - 01' },
  { id: 2, code: 'LKO-01', name: 'Lucknow - 01' },
  { id: 3, code: 'LKO-02', name: 'Lucknow - 02' },
];
