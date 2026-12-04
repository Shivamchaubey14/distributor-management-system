/**
 * The dispatch slip as a PDF on the phone (DEC-071), for the distributor to
 * keep or forward: one vehicle's share of the order, laid out as the web's
 * slip (the GRN book's page): milk on the left page, the rest on the right,
 * in catalogue order, in crates and loose pieces; the milk, product and net
 * crates, an EMPTY CRATE box written in by hand, and the three signatures.
 * No prices. The page is HTML; the phone's print engine makes the PDF (so
 * Hindi comes out right) and the share sheet saves or sends it
 * (dispatch-slip-pdf.ts). This file only builds the page, so it runs anywhere.
 */
import { SIGNATURE_BOX, type DispatchSlip } from '@dms/contracts';
import type { Language } from '@dms/domain';
import { localized } from '@dms/i18n';
import { BOOK_LOGO } from './book-logo';
import { COMPANY } from './company';

/** The translate function (react-i18next's t), loosely typed for building HTML. */
type TFunction = (key: string, options?: Record<string, unknown>) => string;
type Line = DispatchSlip['lines'][number];

/** Rows on the page at least, so a short slip still looks like the book's page (as on the web). */
const MIN_ROWS = 14;

const esc = (s: string | number | null | undefined) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const istDate = (iso: string) => {
  const d = new Date(Date.parse(iso) + 330 * 60_000).toISOString();
  return `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
};
const istTime = (iso: string) => {
  const d = new Date(Date.parse(iso) + 330 * 60_000);
  const h = d.getUTCHours();
  return `${((h + 11) % 12) + 1}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

const isMilk = (l: Line) => l.categoryName.trim().toLowerCase() === 'milk';
/** Crates of a line: a part crate still needs a crate (DEC-046). */
const cratesOf = (l: Line) => (l.unitsPerCrate ? Math.ceil(l.quantity / l.unitsPerCrate) : 0);

/** Milk, product and net crates on the vehicle. */
export function slipCrates(slip: Pick<DispatchSlip, 'lines'>) {
  let milk = 0;
  let product = 0;
  for (const l of slip.lines) {
    if (isMilk(l)) milk += cratesOf(l);
    else product += cratesOf(l);
  }
  return { milk, product, net: milk + product };
}

/** The slip's two book pages: milk on the left, the rest on the right, each in catalogue order. */
export function slipPages(slip: Pick<DispatchSlip, 'lines'>) {
  const sorted = [...slip.lines].sort((a, b) => a.sortOrder - b.sortOrder);
  const left = sorted.filter(isMilk);
  const right = sorted.filter((l) => !isMilk(l));
  return { left, right, rows: Math.max(left.length, right.length, MIN_ROWS) };
}

/** The file's name: DS/26-27/0001 becomes DS-26-27-0001. */
export const slipFileName = (slip: Pick<DispatchSlip, 'slipNumber'>) =>
  slip.slipNumber.replace(/\//g, '-');

export function dispatchSlipHtml(slip: DispatchSlip, lang: Language, t: TFunction): string {
  const qty = (l: Line) => {
    const crates = l.unitsPerCrate ? Math.floor(l.quantity / l.unitsPerCrate) : 0;
    const pieces = l.unitsPerCrate ? l.quantity % l.unitsPerCrate : l.quantity;
    return [crates ? String(crates) : '', pieces ? t('stock:pieces', { count: pieces }) : '']
      .filter(Boolean)
      .join(' + ');
  };
  const name = (l: Line) => `${localized(l.nameEn, l.nameHi, lang)} ${l.packLabel}`.trim();
  const { left, right, rows } = slipPages(slip);
  const cells = (l: Line | undefined, sr: number) =>
    l
      ? `<td class="c">${sr}</td><td>${esc(name(l))}</td><td class="q">${esc(qty(l))}</td>`
      : `<td class="c"></td><td></td><td class="q"></td>`;
  const body = Array.from(
    { length: rows },
    (_, i) => `<tr>${cells(left[i], i + 1)}${cells(right[i], i + 1)}</tr>`,
  ).join('');
  const crates = slipCrates(slip);
  const cancelled = slip.status === 'CANCELLED';
  const distributor = `${slip.distributor.name}${slip.distributor.code ? ` (${slip.distributor.code})` : ''}`;
  // DEC-072/073: the driver's and the dispatcher's signatures, in ink above their lines
  // (none on a cancelled slip).
  const ink = (path: string | null) =>
    path && !cancelled
      ? `<svg class="ink" viewBox="0 0 ${SIGNATURE_BOX.width} ${SIGNATURE_BOX.height}"><path d="${esc(path)}" fill="none" stroke="#1e3a8a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      : '<div class="ink"></div>';
  const sign = (label: string, who: string | null, path: string | null = null) =>
    `<div class="sig">${ink(path)}<div class="who">${esc(who)}</div><div class="line">${esc(t(label))}</div></div>`;
  const remark = [
    t('adminOrders:dispatch.slip.doc.remarkOrder', {
      order: slip.orderNumber ?? '',
      date: istDate(`${slip.deliveryDate}T00:00:00+05:30`),
    }),
    cancelled
      ? t('adminOrders:dispatch.slip.doc.cancelledBy', {
          name: slip.cancelledBy ?? '',
          reason: slip.cancelReason ?? '',
        })
      : '',
  ]
    .filter(Boolean)
    .join('  ·  ');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 10mm; }
    body { font-family: -apple-system, Roboto, 'Noto Sans Devanagari', Arial, sans-serif; color:#1c1917; }
    .doc { border:2px solid #1c1917; padding:14px; position:relative; }
    .head { text-align:center; } .head h1 { font-size:18px; margin:0; letter-spacing:.3px }
    .small { font-size:10px; color:#57534e } .title { margin-top:6px; font-size:15px; font-weight:800; text-decoration:underline; color:#c2410c }
    .top { display:flex; align-items:flex-start; gap:10px } .brand { width:118px; text-align:center }
    .brand img { width:110px; height:auto } .no { font-size:11px; font-weight:700; margin-top:2px }
    .top .head { flex:1; padding-right:118px }
    .meta { display:flex; justify-content:space-between; margin-top:10px; font-size:12px } .meta div { margin:2px 0 }
    table { width:100%; border-collapse:collapse; margin-top:8px } td, th { border:1px solid #a8a29e; padding:3px 6px; font-size:11px; height:16px }
    th { background:#f5f5f4; font-size:10px } .c { text-align:center; width:26px } .q { text-align:center; font-weight:700; color:#c2410c; width:70px }
    .tot td { background:#f5f5f4; font-weight:700 } .r { text-align:right }
    .remark { margin-top:8px; border:1px solid #a8a29e; min-height:40px; padding:4px 8px; font-size:12px }
    .sigs { display:flex; justify-content:space-between; margin-top:10px } .sig { width:30%; text-align:center; font-size:12px }
    .ink { display:block; width:150px; height:50px; margin:0 auto }
    .line { border-top:1px solid #1c1917; padding-top:4px; font-weight:700 } .who { font-size:10px; color:#57534e; min-height:12px }
    .stamp { position:absolute; top:40%; left:20%; transform:rotate(-18deg); font-size:64px; font-weight:900; color:rgba(185,28,28,.25); border:6px solid rgba(185,28,28,.25); padding:4px 24px }
    .foot { margin-top:8px; text-align:center; font-size:9px; color:#57534e }
  </style></head><body><div class="doc">
    <div class="top"><div class="brand"><img src="${BOOK_LOGO}" alt=""/><div class="no">${esc(slip.slipNumber)}</div></div>
    <div class="head"><h1>${esc(COMPANY.name)}</h1>
      <div class="small">${esc(COMPANY.address)}</div>
      <div class="small">${esc(t('stock:doc.cin', { cin: COMPANY.cin }))}</div>
      <div class="small">${esc(t('stock:doc.contact', { email: COMPANY.email, phone: COMPANY.phone }))}</div>
      <div class="title">${esc(t('adminOrders:dispatch.slip.doc.title'))}</div></div></div>
    <div class="meta"><div>
        <div><b>${esc(t('stock:doc.transporter'))}</b> ${esc(slip.transporterName)}</div>
        <div><b>${esc(t('stock:doc.vehicle'))}</b> ${esc(slip.vehicleNo)}</div>
        <div><b>${esc(t('adminOrders:dispatch.slip.doc.distributor'))}</b> ${esc(distributor)}</div>
      </div><div style="text-align:right">
        <div><b>${esc(t('stock:doc.date'))}</b> ${istDate(slip.issuedAt)}</div>
        <div><b>${esc(t('stock:doc.time'))}</b> ${istTime(slip.issuedAt)}</div>
        <div><b>${esc(t('adminOrders:dispatch.slip.doc.route'))}</b> ${esc(slip.route?.name ?? '')}</div>
      </div></div>
    <table><tr><th>${esc(t('stock:doc.sr'))}</th><th>${esc(t('stock:doc.goods'))}</th><th>${esc(t('stock:doc.crates'))}</th><th>${esc(t('stock:doc.sr'))}</th><th>${esc(t('stock:doc.goods'))}</th><th>${esc(t('stock:doc.crates'))}</th></tr>
      ${body}
      <tr class="tot"><td colspan="2" class="r">${esc(t('stock:doc.totalMilk'))}</td><td class="c">${crates.milk}</td><td colspan="2" class="r">${esc(t('stock:doc.emptyCrates'))}</td><td class="c"></td></tr>
      <tr class="tot"><td colspan="2" class="r">${esc(t('stock:doc.productCrates'))}</td><td class="c">${crates.product}</td><td colspan="3"></td></tr>
      <tr class="tot"><td colspan="2" class="r">${esc(t('stock:doc.netTotal'))}</td><td class="c">${crates.net}</td><td colspan="3"></td></tr>
    </table>
    <div class="remark"><b>${esc(t('stock:doc.remark'))}</b> ${esc(remark)}</div>
    <div class="sigs">${sign('stock:doc.areaIncharge', '')}${sign('stock:doc.driver', slip.transporterName, slip.driverSignature)}${sign('stock:doc.dispatcher', slip.dispatcherSignedBy ?? slip.issuedBy, slip.dispatcherSignature)}</div>
    <div class="foot">${esc(
      t('adminOrders:dispatch.slip.doc.footer', {
        by: slip.issuedBy,
        at: `${istDate(slip.issuedAt)} ${istTime(slip.issuedAt)}`,
      }),
    )}</div>
    ${cancelled ? `<div class="stamp">${esc(t('adminOrders:dispatch.slip.doc.stampCancelled'))}</div>` : ''}
  </div></body></html>`;
}
