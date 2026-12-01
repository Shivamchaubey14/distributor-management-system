/**
 * Spreadsheet imports on the phone (DEC-058), as the web's price import and
 * master upload: download a template with today's data, fill it in Excel or
 * Google Sheets, save it as CSV, pick it here, see every row with what will
 * happen (create, update, skip, or the errors), and apply only the valid rows.
 * CSV because the usual .xlsx reader for phones has unfixed security problems
 * with uploaded files; the web keeps its Excel import.
 *
 * Kinds, in upload order (a later one refers to codes from an earlier one):
 * prices, routes, categories, products, distributors, retailers, crate
 * balances, each needing the permission that creates it one at a time.
 */
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import type { Permission } from '@dms/contracts';
import { normaliseIndianMobile, type PriceScope } from '@dms/domain';
import { liveProduct, useCatalogue } from '../catalogue-live';
import { PRODUCTS } from '../catalogue';
import { useMasters } from '../masters-live';
import { recordDeskMove } from './crates';
import { allDistributors, distributorOf, liveRoutes } from './dairy';
import { createDistributor } from './parties';
import { createRetailerFor } from './retailers';
import { audit } from './platform';
import type { Cell } from './exports';
import * as Crypto from 'expo-crypto';
import * as Sharing from 'expo-sharing';
import { catalogueAdmin, downloadFile, imports } from '../api';
import { formFile } from '../pick-document';

export const IMPORT_KINDS = [
  'prices',
  'routes',
  'categories',
  'products',
  'distributors',
  'retailers',
  'crateBalances',
] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const IMPORT_PERMISSION: Record<ImportKind, Permission> = {
  prices: 'prices.manage',
  routes: 'masters.manage',
  categories: 'masters.manage',
  products: 'products.manage',
  distributors: 'distributors.create',
  retailers: 'retailers.create',
  crateBalances: 'crates.adjust',
};

export type RowAction = 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR';
type Values = Record<string, string>;

export interface ImportRow {
  rowNumber: number;
  /** What identifies the row: SKU, code, mobile… */
  key: string;
  label: string;
  action: RowAction;
  /** Error codes (mobile:imports.errors.*), with the column they are about. */
  errors: { column: string; code: string }[];
  /** For prices: the price now and the new one. */
  change?: { from: string | null; to: string };
  values: Values;
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** RFC 4180 CSV (quotes, commas or semicolons, CRLF), Excel's byte-order mark removed. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Read a picked file as text (the phone's file, or a browser blob in the web preview). */
export async function readPicked(uri: string): Promise<string> {
  if (Platform.OS === 'web') return (await fetch(uri)).text();
  return new File(uri).text();
}

/** Biggest file read, as the web's 5 MB limit. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 2000;

// ---------------------------------------------------------------------------
// Kinds: columns, template, checks, apply
// ---------------------------------------------------------------------------

const MONEY = /^\d{1,6}(\.\d{1,2})?$/;
const CODE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;

interface KindConfig {
  headers: string[];
  template: () => Cell[][];
  analyse: (v: Values, seen: Set<string>) => Omit<ImportRow, 'rowNumber' | 'values'>;
  apply: (row: ImportRow, who: string, effectiveFrom: string) => boolean;
}

const err = (column: string, code: string) => ({ column, code });
const up = (s: string | undefined) => (s ?? '').trim().toUpperCase();
const txt = (s: string | undefined) => (s ?? '').trim();

const productBySku = (sku: string) => {
  const added = useCatalogue.getState().added;
  return [...PRODUCTS, ...added].find((p) => p.sku === sku);
};

const KINDS: Record<ImportKind, KindConfig> = {
  prices: {
    headers: ['SKU', 'Product', 'Scope', 'Scope code', 'Price', 'MRP', 'GST %'],
    template: () =>
      [...PRODUCTS, ...useCatalogue.getState().added].map((p) => {
        const live = liveProduct(p.id);
        return [
          p.sku,
          `${p.nameEn} ${p.packSize} ${p.uom}`,
          'BASE',
          '',
          live?.price,
          live?.mrp,
          live?.taxRate,
        ];
      }),
    analyse: (v, seen) => {
      const sku = up(v.SKU);
      const scope = (up(v.Scope) || 'BASE') as PriceScope;
      const scopeCode = up(v['Scope code']);
      const errors = [];
      const p = productBySku(sku);
      if (!p) errors.push(err('SKU', 'unknownSku'));
      if (!['BASE', 'ROUTE', 'DISTRIBUTOR'].includes(scope)) errors.push(err('Scope', 'badScope'));
      if (scope === 'ROUTE' && !liveRoutes().some((r) => r.code === scopeCode))
        errors.push(err('Scope code', 'unknownRoute'));
      if (
        scope === 'DISTRIBUTOR' &&
        !allDistributors().some((d) => distributorOf(d.id)?.code === scopeCode)
      )
        errors.push(err('Scope code', 'unknownDistributor'));
      const price = txt(v.Price);
      if (!MONEY.test(price) || Number(price) <= 0) errors.push(err('Price', 'badMoney'));
      if (txt(v.MRP) && !MONEY.test(txt(v.MRP))) errors.push(err('MRP', 'badMoney'));
      if (txt(v['GST %']) && !['0', '5', '12', '18'].includes(txt(v['GST %'])))
        errors.push(err('GST %', 'badGst'));
      const key = `${sku}|${scope}|${scopeCode}`;
      if (seen.has(key)) errors.push(err('SKU', 'duplicateRow'));
      seen.add(key);
      const now =
        p && scope === 'BASE'
          ? (useCatalogue
              .getState()
              .prices.find((r) => r.productId === p.id && r.scope === 'BASE' && !r.effectiveTo)
              ?.price ?? null)
          : null;
      const same = now !== null && MONEY.test(price) && Number(now) === Number(price);
      return {
        key: sku,
        label: p
          ? `${p.nameEn} ${p.packSize} ${p.uom}${scope !== 'BASE' ? ` · ${scope} ${scopeCode}` : ''}`
          : txt(v.Product),
        action: errors.length ? 'ERROR' : same ? 'SKIP' : 'UPDATE',
        errors,
        change: { from: now, to: MONEY.test(price) ? Number(price).toFixed(2) : price },
      };
    },
    apply: (row, who, effectiveFrom) => {
      const v = row.values;
      const p = productBySku(up(v.SKU))!;
      const scope = (up(v.Scope) || 'BASE') as PriceScope;
      const code = up(v['Scope code']);
      const ref =
        scope === 'ROUTE'
          ? (liveRoutes().find((r) => r.code === code)?.id ?? null)
          : scope === 'DISTRIBUTOR'
            ? (allDistributors().find((d) => distributorOf(d.id)?.code === code)?.id ?? null)
            : null;
      const res = useCatalogue.getState().addPrice({
        productId: p.id,
        scope,
        scopeRefId: ref,
        scopeLabel: scope === 'BASE' ? null : code,
        price: Number(txt(v.Price)).toFixed(2),
        mrp: txt(v.MRP) ? Number(txt(v.MRP)).toFixed(2) : (liveProduct(p.id)?.mrp ?? null),
        retailPrice: null,
        purchasePrice: null,
        taxRate: txt(v['GST %']) || (liveProduct(p.id)?.taxRate ?? '0'),
        effectiveFrom,
        createdBy: who,
      });
      return typeof res !== 'string';
    },
  },

  routes: {
    headers: ['Code', 'Name (English)', 'Name (Hindi)', 'Depot', 'City', 'District', 'State'],
    template: () =>
      useMasters
        .getState()
        .rows.routes.map((r) => [
          r.code,
          r.nameEn,
          r.nameHi,
          r.extra.depot as string,
          r.extra.city as string,
          r.extra.district as string,
          r.extra.state as string,
        ]),
    analyse: (v, seen) => {
      const code = up(v.Code);
      const errors = [];
      if (!CODE.test(code)) errors.push(err('Code', 'badCode'));
      if (!txt(v['Name (English)'])) errors.push(err('Name (English)', 'required'));
      if (seen.has(code)) errors.push(err('Code', 'duplicateRow'));
      seen.add(code);
      const existing = useMasters.getState().rows.routes.find((r) => r.code === code);
      const same =
        existing &&
        existing.nameEn === txt(v['Name (English)']) &&
        (existing.nameHi ?? '') === txt(v['Name (Hindi)']) &&
        (existing.extra.city ?? '') === txt(v.City);
      return {
        key: code,
        label: txt(v['Name (English)']),
        action: errors.length ? 'ERROR' : !existing ? 'CREATE' : same ? 'SKIP' : 'UPDATE',
        errors,
      };
    },
    apply: (row) => {
      const v = row.values;
      const code = up(v.Code);
      const existing = useMasters.getState().rows.routes.find((r) => r.code === code);
      const res = useMasters.getState().save('routes', {
        id: existing?.id,
        code,
        nameEn: txt(v['Name (English)']),
        nameHi: txt(v['Name (Hindi)']) || null,
        extra: {
          depot: txt(v.Depot) || null,
          city: txt(v.City) || null,
          district: txt(v.District) || null,
          state: txt(v.State) || 'Uttar Pradesh',
        },
      });
      return typeof res !== 'string';
    },
  },

  categories: {
    headers: ['Code', 'Name (English)', 'Name (Hindi)'],
    template: () => useCatalogue.getState().categories.map((c) => [c.code, c.nameEn, c.nameHi]),
    analyse: (v, seen) => {
      const code = up(v.Code).replace(/\s+/g, '_');
      const errors = [];
      if (!CODE.test(code)) errors.push(err('Code', 'badCode'));
      if (!txt(v['Name (English)'])) errors.push(err('Name (English)', 'required'));
      if (seen.has(code)) errors.push(err('Code', 'duplicateRow'));
      seen.add(code);
      const existing = useCatalogue.getState().categories.find((c) => c.code === code);
      const same =
        existing &&
        existing.nameEn === txt(v['Name (English)']) &&
        existing.nameHi === (txt(v['Name (Hindi)']) || existing.nameHi);
      return {
        key: code,
        label: txt(v['Name (English)']),
        action: errors.length ? 'ERROR' : !existing ? 'CREATE' : same ? 'SKIP' : 'UPDATE',
        errors,
      };
    },
    apply: (row) => {
      const v = row.values;
      const code = up(v.Code).replace(/\s+/g, '_');
      const existing = useCatalogue.getState().categories.find((c) => c.code === code);
      const res = useCatalogue.getState().saveCategory({
        id: existing?.id,
        code,
        nameEn: txt(v['Name (English)']),
        nameHi: txt(v['Name (Hindi)']),
      });
      return typeof res !== 'string';
    },
  },

  products: {
    headers: [
      'SKU',
      'Category code',
      'Name (English)',
      'Name (Hindi)',
      'Pack size',
      'Unit',
      'Pack type',
      'Units per crate',
      'Minimum',
      'Multiple of',
      'Price',
      'MRP',
      'GST %',
    ],
    template: () => [
      [
        'NEW-SKU-1',
        'MILK',
        'Product name',
        'उत्पाद का नाम',
        '500',
        'ML',
        'Pouch',
        '28',
        '1',
        '1',
        '30.00',
        '32.00',
        '0',
      ],
    ],
    analyse: (v, seen) => {
      const sku = up(v.SKU);
      const errors = [];
      if (!/^[A-Z0-9][A-Z0-9-]{1,29}$/.test(sku)) errors.push(err('SKU', 'badCode'));
      if (!useCatalogue.getState().categories.some((c) => c.code === up(v['Category code'])))
        errors.push(err('Category code', 'unknownCategory'));
      if (!txt(v['Name (English)'])) errors.push(err('Name (English)', 'required'));
      if (!txt(v['Pack size'])) errors.push(err('Pack size', 'required'));
      if (!useMasters.getState().rows.uom.some((u) => u.code === up(v.Unit)))
        errors.push(err('Unit', 'unknownUnit'));
      if (!MONEY.test(txt(v.Price))) errors.push(err('Price', 'badMoney'));
      for (const c of ['Units per crate', 'Minimum', 'Multiple of'])
        if (txt(v[c]) && !/^\d{1,4}$/.test(txt(v[c]))) errors.push(err(c, 'badNumber'));
      if (seen.has(sku)) errors.push(err('SKU', 'duplicateRow'));
      seen.add(sku);
      const exists = !!productBySku(sku);
      return {
        key: sku,
        label: txt(v['Name (English)']),
        action: errors.length ? 'ERROR' : exists ? 'SKIP' : 'CREATE',
        errors,
      };
    },
    apply: (row, who) => {
      const v = row.values;
      const cat = useCatalogue
        .getState()
        .categories.find((c) => c.code === up(v['Category code']))!;
      const res = useCatalogue.getState().addProduct(
        {
          sku: up(v.SKU),
          categoryId: cat.id,
          nameEn: txt(v['Name (English)']),
          nameHi: txt(v['Name (Hindi)']) || null,
          packSize: txt(v['Pack size']),
          uom: up(v.Unit),
          packType: txt(v['Pack type']) || 'Pouch',
          unitsPerCrate: txt(v['Units per crate']) ? Number(txt(v['Units per crate'])) : null,
          minOrderQty: Number(txt(v.Minimum) || 1),
          orderMultiple: Number(txt(v['Multiple of']) || 1),
          price: txt(v.Price),
          mrp: txt(v.MRP) || null,
          taxRate: txt(v['GST %']) || '0',
        },
        who,
      );
      return typeof res !== 'string';
    },
  },

  distributors: {
    headers: [
      'Firm name',
      'Owner name',
      'Mobile',
      'Email',
      'GSTIN',
      'PAN',
      'Address',
      'City',
      'District',
      'PIN code',
      'Route code',
    ],
    template: () => [
      [
        'New Dairy Agency',
        'Owner Name',
        '9876500000',
        '',
        '',
        '',
        '12, Main Road',
        'Ayodhya',
        'Ayodhya',
        '224001',
        'AYD-01',
      ],
    ],
    analyse: (v, seen) => {
      const mobile = normaliseIndianMobile(txt(v.Mobile)) ?? '';
      const errors = [];
      if (!txt(v['Firm name'])) errors.push(err('Firm name', 'required'));
      if (!txt(v['Owner name'])) errors.push(err('Owner name', 'required'));
      if (!mobile) errors.push(err('Mobile', 'badMobile'));
      if (!txt(v.Address) || !txt(v.City)) errors.push(err('Address', 'required'));
      if (!/^\d{6}$/.test(txt(v['PIN code']))) errors.push(err('PIN code', 'badPincode'));
      if (!liveRoutes().some((r) => r.isActive && r.code === up(v['Route code'])))
        errors.push(err('Route code', 'unknownRoute'));
      if (seen.has(mobile)) errors.push(err('Mobile', 'duplicateRow'));
      seen.add(mobile);
      const exists = allDistributors().some((d) => distributorOf(d.id)?.mobile === mobile);
      return {
        key: mobile,
        label: txt(v['Firm name']),
        action: errors.length ? 'ERROR' : exists ? 'SKIP' : 'CREATE',
        errors,
      };
    },
    apply: (row, who) => {
      const v = row.values;
      const res = createDistributor(
        {
          firmName: txt(v['Firm name']),
          ownerName: txt(v['Owner name']),
          mobile: normaliseIndianMobile(txt(v.Mobile))!,
          email: txt(v.Email) || null,
          gstin: up(v.GSTIN) || null,
          pan: up(v.PAN) || null,
          address: txt(v.Address),
          city: txt(v.City),
          district: txt(v.District),
          pincode: txt(v['PIN code']),
          routeId: liveRoutes().find((r) => r.code === up(v['Route code']))!.id,
        },
        who,
      );
      return typeof res !== 'string';
    },
  },

  retailers: {
    headers: [
      'Distributor code',
      'Shop name',
      'Owner name',
      'Mobile',
      'Address',
      'Locality',
      'City',
      'PIN code',
    ],
    template: () => [
      [
        'SD10001',
        'New Shop',
        'Owner Name',
        '9415000000',
        '10, Market Lane',
        'Chowk',
        'Ayodhya',
        '224001',
      ],
    ],
    analyse: (v, seen) => {
      const mobile = normaliseIndianMobile(txt(v.Mobile)) ?? '';
      const code = up(v['Distributor code']);
      const errors = [];
      const d = allDistributors()
        .map((x) => distributorOf(x.id)!)
        .find((x) => x.code === code && x.status === 'ACTIVE');
      if (!d) errors.push(err('Distributor code', 'unknownDistributor'));
      if (!txt(v['Shop name'])) errors.push(err('Shop name', 'required'));
      if (!mobile) errors.push(err('Mobile', 'badMobile'));
      if (txt(v['PIN code']) && !/^\d{6}$/.test(txt(v['PIN code'])))
        errors.push(err('PIN code', 'badPincode'));
      const k = `${code}|${mobile}`;
      if (seen.has(k)) errors.push(err('Mobile', 'duplicateRow'));
      seen.add(k);
      return {
        key: mobile,
        label: `${txt(v['Shop name'])} · ${code}`,
        action: errors.length ? 'ERROR' : 'CREATE',
        errors,
      };
    },
    apply: (row, who) => {
      const v = row.values;
      const d = allDistributors()
        .map((x) => distributorOf(x.id)!)
        .find((x) => x.code === up(v['Distributor code']))!;
      const res = createRetailerFor(
        d.id,
        {
          shopName: txt(v['Shop name']),
          ownerName: txt(v['Owner name']) || null,
          mobile: normaliseIndianMobile(txt(v.Mobile))!,
          address: txt(v.Address) || null,
          locality: txt(v.Locality) || null,
          city: txt(v.City) || null,
          pincode: txt(v['PIN code']) || null,
        },
        who,
      );
      return typeof res !== 'string';
    },
  },

  crateBalances: {
    headers: ['Distributor code', 'Change (+/-)', 'Reason'],
    template: () => [['SD10001', '10', 'Opening balance at go-live']],
    analyse: (v, seen) => {
      const code = up(v['Distributor code']);
      const errors = [];
      if (!allDistributors().some((d) => distributorOf(d.id)?.code === code))
        errors.push(err('Distributor code', 'unknownDistributor'));
      if (!/^[+-]?\d{1,5}$/.test(txt(v['Change (+/-)'])) || Number(txt(v['Change (+/-)'])) === 0)
        errors.push(err('Change (+/-)', 'badNumber'));
      if (!txt(v.Reason)) errors.push(err('Reason', 'required'));
      if (seen.has(code)) errors.push(err('Distributor code', 'duplicateRow'));
      seen.add(code);
      return {
        key: code,
        label: `${code} · ${txt(v['Change (+/-)'])}`,
        action: errors.length ? 'ERROR' : 'UPDATE',
        errors,
      };
    },
    apply: (row, who) => {
      const v = row.values;
      const d = allDistributors().find(
        (x) => distributorOf(x.id)?.code === up(v['Distributor code']),
      )!;
      return !!recordDeskMove(
        d.id,
        'ADJUSTMENT',
        Number(txt(v['Change (+/-)'])),
        txt(v.Reason),
        who,
      );
    },
  },
};

export const headersOf = (kind: ImportKind) => KINDS[kind].headers;
export const templateOf = (kind: ImportKind) => KINDS[kind].template();

/** Check every row of a CSV; the header row must have the template's columns. */
export function previewCsv(
  kind: ImportKind,
  text: string,
): { rows: ImportRow[] } | { error: 'EMPTY' | 'HEADERS' | 'TOO_MANY'; missing?: string[] } {
  const table = parseCsv(text);
  if (table.length < 2) return { error: 'EMPTY' };
  if (table.length - 1 > MAX_ROWS) return { error: 'TOO_MANY' };
  const head = table[0]!.map((h) => h.trim());
  const missing = KINDS[kind].headers.filter((h) => !head.includes(h));
  // Product names and similar are only for reading; the others must be there.
  const needed = missing.filter(
    (h) =>
      ![
        'Product',
        'Name (Hindi)',
        'Depot',
        'District',
        'State',
        'Email',
        'GSTIN',
        'PAN',
        'Locality',
        'MRP',
        'GST %',
        'Pack type',
        'Units per crate',
        'Minimum',
        'Multiple of',
      ].includes(h),
  );
  if (needed.length) return { error: 'HEADERS', missing: needed };
  const seen = new Set<string>();
  const rows = table.slice(1).map((cells, i) => {
    const values: Values = Object.fromEntries(head.map((h, j) => [h, cells[j] ?? '']));
    return { rowNumber: i + 2, values, ...KINDS[kind].analyse(values, seen) };
  });
  return { rows };
}

/** Apply the rows that can be applied; prices start at `effectiveFrom`. Returns how many were saved. */
export function applyRows(
  kind: ImportKind,
  rows: ImportRow[],
  who: string,
  effectiveFrom: string,
): number {
  let done = 0;
  for (const r of rows) {
    if (r.action !== 'CREATE' && r.action !== 'UPDATE') continue;
    if (KINDS[kind].apply(r, who, effectiveFrom)) done += 1;
  }
  audit({
    actor: who,
    action: kind === 'prices' ? 'price.import' : `${kind}.import`,
    entityType: kind === 'prices' ? 'price' : kind,
    entityId: `import-${new Date().toISOString().slice(0, 10)}`,
    before: null,
    after: { applied: done, rows: rows.length },
  });
  return done;
}

// --- With the API ---------------------------------------------------------------------------------
// The API reads Excel (.xlsx) uploads and checks every row itself (DEC-047); the phone sends the file,
// shows the API's check and applies it. Templates come from the API, as on the web.

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The template for a kind, from the API (an Excel file), saved and offered to share or open. */
export async function shareTemplateLive(kind: ImportKind) {
  const path = kind === 'prices' ? '/prices/import/template' : `/imports/${kind}/template`;
  const file = await downloadFile(path, `${kind}-upload-template.xlsx`);
  if (await Sharing.isAvailableAsync())
    await Sharing.shareAsync(file.uri, { mimeType: XLSX_MIME, dialogTitle: file.name });
}

/** The API's check of an uploaded file: each row's action and errors, ready to apply. */
export interface LivePreview {
  importId: string;
  rows: ImportRow[];
}

export async function previewLive(
  kind: ImportKind,
  picked: { uri: string; name: string },
  effectiveFrom: string,
): Promise<LivePreview> {
  const file = formFile({ uri: picked.uri, name: picked.name, mimeType: XLSX_MIME, size: 0 });
  if (kind === 'prices') {
    const p = await catalogueAdmin.previewPriceImport(file, effectiveFrom);
    return {
      importId: p.importId,
      rows: p.rows.map((r) => ({
        rowNumber: r.rowNumber,
        key: r.sku,
        label: r.productName ?? r.sku,
        action: r.errors.length
          ? 'ERROR'
          : r.oldPrice === r.newPrice
            ? 'SKIP'
            : r.oldPrice
              ? 'UPDATE'
              : 'CREATE',
        // Price errors are keys under catalogue:prices.
        errors: r.errors.map((code) => ({
          column: r.scopeCode ?? r.scope,
          code: `catalogue:prices.${code}`,
        })),
        change: { from: r.oldPrice, to: r.newPrice },
        values: {},
      })),
    };
  }
  const p = await imports.preview(kind, file);
  return {
    importId: p.importId,
    rows: p.rows.map((r) => ({
      rowNumber: r.rowNumber,
      key: r.key,
      label: r.label,
      action: r.action,
      // Codes are the web's keys: validation.* or a masters key (upload.errors.*).
      errors: r.errors.map((e) => ({
        column: e.column,
        code: e.code.startsWith('validation.') ? e.code : `masters:${e.code}`,
      })),
      values: {},
    })),
  };
}

/** Apply a checked upload on the API; how many rows it applied. */
export async function applyLive(
  kind: ImportKind,
  preview: LivePreview,
  rows: ImportRow[],
): Promise<number> {
  const key = Crypto.randomUUID();
  if (kind === 'prices')
    return (await catalogueAdmin.commitPriceImport(preview.importId, key)).created;
  await imports.commit(kind, preview.importId, key);
  return rows.filter((r) => r.action === 'CREATE' || r.action === 'UPDATE').length;
}
