/**
 * A GRN as a PDF on the phone (DEC-059), laid out as the paper GRN book (the
 * web's GrnDocument): the page is HTML, the phone's print engine makes the
 * PDF (so Hindi comes out right), and the share sheet saves or sends it. In
 * the web preview the print dialog opens instead ("Save as PDF").
 */
import { SIGNATURE_BOX, type Grn } from '@dms/contracts';
import { PRODUCTS } from '../catalogue';
import { liveProduct, useCatalogue } from '../catalogue-live';
import { BOOK_LOGO } from '../book-logo';
import { COMPANY } from '../company';
import { sharePdf } from '../share-pdf';
import { productName } from './grn';

/** The translate function (react-i18next's t), loosely typed for building HTML. */
type TFunction = (key: string, options?: Record<string, unknown>) => string;

export { COMPANY } from '../company';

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

export function grnHtml(g: Grn, t: TFunction): string {
  const qty = (c: number, p: number) =>
    [c ? String(c) : '', p ? t('stock:pieces', { count: p }) : ''].filter(Boolean).join(' + ');
  const got = new Map(g.lines.filter((l) => l.productId !== null).map((l) => [l.productId!, l]));
  const products = [...PRODUCTS, ...useCatalogue.getState().added]
    .map((p) => liveProduct(p.id)!)
    .filter((p) => p.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const all = [
    ...products.map((p) => {
      const l = got.get(p.id);
      return { name: productName(p.id), value: l ? qty(l.crates, l.pieces) : '' };
    }),
    ...g.lines
      .filter((l) => l.productId === null)
      .map((l) => ({ name: l.name, value: qty(l.crates, l.pieces) })),
  ];
  const half = Math.ceil(all.length / 2);
  const rows = Array.from({ length: half }, (_, i) => {
    const a = all[i];
    const b = all[i + half];
    return `<tr><td class="c">${i + 1}</td><td>${esc(a?.name)}</td><td class="q">${esc(a?.value)}</td><td class="c">${b ? i + 1 + half : ''}</td><td>${esc(b?.name)}</td><td class="q">${esc(b?.value)}</td></tr>`;
  }).join('');
  const returns = g.returns.length
    ? `<table><tr><th colspan="3">${esc(t('stock:grn.returnsTitle', { supplier: g.supplierName }))}</th></tr>
       <tr><th>${esc(t('stock:doc.goods'))}</th><th style="width:90px">${esc(t('stock:doc.crates'))}</th><th>${esc(t('stock:doc.reason'))}</th></tr>
       ${g.returns.map((r) => `<tr><td>${esc(r.name)}</td><td class="c"><b>${esc(qty(r.crates, r.pieces))}</b></td><td>${esc(r.reason)}</td></tr>`).join('')}</table>`
    : '';
  const status =
    g.status === 'POSTED' ? '' : ` <span class="st">(${esc(t(`stock:status.${g.status}`))})</span>`;
  // DEC-075: the receiver's signature, drawn above its line (not on a cancelled GRN).
  const ink = (path: string | null) =>
    path && g.status !== 'CANCELLED'
      ? `<svg class="ink" viewBox="0 0 ${SIGNATURE_BOX.width} ${SIGNATURE_BOX.height}"><path d="${esc(path)}" fill="none" stroke="#1e3a8a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      : '<div class="ink"></div>';
  const sign = (label: string, name: string | null, path: string | null = null) =>
    `<div class="sig">${ink(path)}<div class="line">${esc(t(label))}</div><div class="who">${esc(name)}</div></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 10mm; }
    body { font-family: -apple-system, Roboto, 'Noto Sans Devanagari', Arial, sans-serif; color:#1c1917; }
    .doc { border:2px solid #1c1917; padding:14px; }
    .head { text-align:center; } .head h1 { font-size:18px; margin:0; letter-spacing:.3px }
    .top { display:flex; align-items:flex-start; gap:10px } .brand { width:118px; text-align:center }
    .brand img { width:110px; height:auto } .no { font-size:11px; font-weight:700; margin-top:2px }
    .top .head { flex:1; padding-right:118px }
    .small { font-size:10px; color:#57534e } .title { margin-top:6px; font-size:15px; font-weight:800; text-decoration:underline; color:#c2410c }
    .meta { display:flex; justify-content:space-between; margin-top:10px; font-size:12px } .meta div { margin:2px 0 }
    table { width:100%; border-collapse:collapse; margin-top:8px } td, th { border:1px solid #a8a29e; padding:3px 6px; font-size:11px }
    th { background:#f5f5f4; font-size:10px } .c { text-align:center } .q { text-align:center; font-weight:700; color:#c2410c; width:64px }
    .tot td { background:#f5f5f4; font-weight:700 } .r { text-align:right }
    .remark { margin-top:8px; border:1px solid #a8a29e; min-height:40px; padding:4px 8px; font-size:12px }
    .sigs { display:flex; justify-content:space-between; align-items:flex-end; margin-top:10px } .sig { width:30%; text-align:center; font-size:12px }
    .ink { display:block; width:150px; height:50px; margin:0 auto }
    .line { border-top:1px solid #1c1917; padding-top:4px; font-weight:700 } .who { font-size:10px; color:#57534e }
    .st { color:#b91c1c; font-weight:700 } .foot { margin-top:8px; text-align:center; font-size:9px; color:#57534e }
  </style></head><body><div class="doc">
    <div class="top"><div class="brand"><img src="${BOOK_LOGO}" alt=""/><div class="no">${esc(g.grnNumber)}</div></div>
    <div class="head"><h1>${esc(COMPANY.name)}</h1>
      <div class="small">${esc(COMPANY.address)}</div>
      <div class="small">${esc(t('stock:doc.cin', { cin: COMPANY.cin }))}</div>
      <div class="small">${esc(t('stock:doc.contact', { email: COMPANY.email, phone: COMPANY.phone }))}</div>
      <div class="title">${esc(t('stock:doc.title'))}</div></div></div>
    <div class="meta"><div>
        <div><b>${esc(t('stock:doc.number'))}</b> ${esc(g.grnNumber)}${status}</div>
        <div><b>${esc(t('stock:grn.supplier'))}</b> ${esc(g.supplierName)}</div>
        <div><b>${esc(t('stock:grn.transporter'))}</b> ${esc(g.transporterName)}</div>
        <div><b>${esc(t('stock:grn.vehicle'))}</b> ${esc(g.vehicleNo)}</div>
      </div><div style="text-align:right">
        <div><b>${esc(t('stock:doc.date'))}</b> ${istDate(g.receivedAt)}</div>
        <div><b>${esc(t('stock:doc.time'))}</b> ${istTime(g.receivedAt)}</div>
        <div><b>${esc(t('stock:doc.stockFor'))}</b> ${istDate(`${g.stockDate}T00:00:00+05:30`)}</div>
      </div></div>
    <table><tr><th style="width:30px">${esc(t('stock:doc.sr'))}</th><th>${esc(t('stock:doc.goods'))}</th><th>${esc(t('stock:doc.crates'))}</th><th style="width:30px">${esc(t('stock:doc.sr'))}</th><th>${esc(t('stock:doc.goods'))}</th><th>${esc(t('stock:doc.crates'))}</th></tr>
      ${rows}
      <tr class="tot"><td colspan="2" class="r">${esc(t('stock:doc.totalMilk'))}</td><td class="c">${g.totals.milkCrates}</td><td colspan="2" class="r">${esc(t('stock:doc.emptyCrates'))}</td><td class="c">${g.emptyCratesSent}</td></tr>
      <tr class="tot"><td colspan="2" class="r">${esc(t('stock:doc.productCrates'))}</td><td class="c">${g.totals.productCrates}</td><td colspan="2" class="r">${esc(t('stock:doc.returnedCrates'))}</td><td class="c">${g.totals.returnedCrates}</td></tr>
      <tr class="tot"><td colspan="2" class="r">${esc(t('stock:doc.netTotal'))}</td><td class="c">${g.totals.netCrates}</td><td colspan="3"></td></tr>
    </table>
    ${returns}
    <div class="remark"><b>${esc(t('stock:doc.remark'))}</b> ${esc(g.remarks)}${
      g.status === 'CANCELLED' && g.cancelReason
        ? `<div class="st">${esc(t('stock:doc.cancelledBy', { name: g.cancelledBy ?? '', reason: g.cancelReason }))}</div>`
        : ''
    }</div>
    <div class="sigs">${sign('stock:doc.areaIncharge', '')}${sign('stock:doc.driver', g.transporterName)}${sign('stock:doc.receiver', g.receiverSignedBy ?? g.postedBy ?? g.createdBy, g.receiverSignature)}</div>
    <div class="foot">${esc(
      g.postedAt
        ? t('stock:doc.footerPosted', {
            by: g.createdBy,
            at: `${istDate(g.postedAt)} ${istTime(g.postedAt)}`,
          })
        : t('stock:doc.footer', { by: g.createdBy }),
    )}</div>
  </div></body></html>`;
}

/** Make the PDF and open the share sheet (Files, WhatsApp, email); the print dialog on the web preview. */
export function shareGrnPdf(g: Grn, t: TFunction): Promise<void> {
  return sharePdf(grnHtml(g, t), g.grnNumber.replace(/\//g, '-'));
}
