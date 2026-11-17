/**
 * A GRN on screen, laid out as the dairy's paper GRN book page (DEC-064):
 * letterhead with the GRN number under the logo, transporter / vehicle /
 * date / time on dotted lines, the left page (milk, curd, chach, sweet curd)
 * and right page (paneer, lassi, yoghurt, flavoured milk, Nutrifit, then items
 * written in) side by side with their own row numbers, the crate totals,
 * REMARK and the three signatures. The PDF (grn-pdf.ts) draws the same page.
 * Plain inline colours: this is a document, not an app surface.
 */
import { forwardRef, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { SIGNATURE_BOX, type Grn } from '@dms/contracts';
import { COMPANY } from '@/lib/company';
import {
  bookDate,
  bookQuantity,
  bookTime,
  grnBookPage,
  type GrnBookProduct,
  type GrnBookRow,
} from './grn-book';

export type GrnProductRow = GrnBookProduct;

const ink = '#1c1917';
const muted = '#57534e';
const rule = '#78716c';
const hand = '#1e3a8a';
const danger = '#b91c1c';
const cell: CSSProperties = {
  borderBottom: `1px solid ${rule}`,
  padding: '2px 5px',
  fontSize: 11,
  height: 21,
};
const head: CSSProperties = {
  border: `1px solid ${ink}`,
  background: '#f0eeec',
  fontWeight: 700,
  fontSize: 10.5,
  padding: '3px 5px',
  textAlign: 'center',
};
const figure: CSSProperties = {
  ...cell,
  textAlign: 'center',
  fontWeight: 700,
  fontSize: 13,
  color: hand,
};
const figureText: CSSProperties = { textAlign: 'center', fontSize: 14, color: hand };

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, fontSize: 12 }}>
      <b style={{ whiteSpace: 'nowrap' }}>{label}</b>
      <span
        style={{
          flex: 1,
          borderBottom: `1.5px dotted ${rule}`,
          color: hand,
          fontWeight: 700,
          fontSize: 14,
          paddingLeft: 6,
          minHeight: 18,
        }}
      >
        {value}
      </span>
    </div>
  );
}

export const GrnDocument = forwardRef<HTMLDivElement, { grn: Grn; products: GrnProductRow[] }>(
  function GrnDocument({ grn, products }, ref) {
    const { t } = useTranslation('stock');
    const page = grnBookPage(grn, products);
    const pc = t('doc.pc');
    const side = (r: GrnBookRow | null, first: boolean) => (
      <>
        <td
          style={{
            ...cell,
            width: 36,
            textAlign: 'center',
            borderLeft: first ? undefined : `1.5px solid ${ink}`,
            borderRight: `1px solid ${ink}`,
          }}
        >
          {r?.sr ?? ''}
        </td>
        <td
          style={{
            ...cell,
            fontSize: 10.5,
            whiteSpace: 'nowrap',
            fontWeight: r && r.sr === null ? 700 : 400,
          }}
        >
          {r?.name ?? ''}
          {r?.unitsPerCrate ? (
            // What one crate holds, so the crates received read as units too.
            <span style={{ color: muted, fontSize: 9.5 }}>
              {' '}
              {t('doc.perCrate', { count: r.unitsPerCrate })}
            </span>
          ) : null}
        </td>
        <td style={{ ...figure, width: 92, borderLeft: `1px solid ${ink}` }}>
          {r ? bookQuantity(r.crates, r.pieces, pc) : ''}
        </td>
      </>
    );
    const totalRow = (
      label: string,
      value: string | number,
      rLabel = '',
      rValue: string | number = '',
    ) => (
      <tr>
        <td style={{ ...head, textAlign: 'right' }} colSpan={2}>
          {label}
        </td>
        <td style={{ ...head, ...figureText }}>{value}</td>
        <td style={{ ...head, textAlign: 'right' }} colSpan={2}>
          {rLabel}
        </td>
        <td style={{ ...head, ...figureText }}>{rValue}</td>
      </tr>
    );

    return (
      <div
        ref={ref}
        style={{
          position: 'relative',
          width: 920,
          background: '#fff',
          color: ink,
          fontFamily: 'Nunito, "Noto Sans Devanagari", Arial, sans-serif',
          border: `2px solid ${ink}`,
          padding: 16,
          overflow: 'hidden',
        }}
      >
        {grn.status !== 'POSTED' ? (
          // Drafts and cancelled GRNs are marked across the page, as in the PDF.
          <div
            aria-hidden
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
              fontSize: 120,
              fontWeight: 800,
              color: danger,
              opacity: 0.08,
              transform: 'rotate(-35deg)',
            }}
          >
            {t(`status.${grn.status}`).toUpperCase()}
          </div>
        ) : null}

        <div style={{ display: 'flex', gap: 14 }}>
          <div style={{ width: 130 }}>
            <img
              src="/brand/shwetdhara-milk-logo.png"
              alt="Shwetdhara"
              style={{ width: 112, height: 'auto' }}
            />
            <div style={{ marginTop: 6, fontSize: 13, fontWeight: 800 }}>{grn.grnNumber}</div>
          </div>
          <div style={{ flex: 1, textAlign: 'center' }}>
            <div style={{ fontSize: 19, fontWeight: 800, letterSpacing: 0.2 }}>{COMPANY.name}</div>
            <div style={{ fontSize: 10, color: muted }}>{COMPANY.address}</div>
            <div style={{ fontSize: 10, color: muted }}>{t('doc.cin', { cin: COMPANY.cin })}</div>
            <div style={{ fontSize: 10, color: muted }}>
              {t('doc.contact', { email: COMPANY.email, phone: COMPANY.phone })}
            </div>
            {/* Spans the logo column too, so "GRN BOOK" sits in the middle of the page. */}
            <div
              style={{
                marginTop: 6,
                marginLeft: -144,
                fontSize: 16,
                fontWeight: 800,
                textDecoration: 'underline',
                textUnderlineOffset: 3,
              }}
            >
              {t('doc.title')}
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1.35fr 1fr',
            columnGap: 28,
            rowGap: 6,
            marginTop: 12,
          }}
        >
          <Field label={t('doc.transporter')} value={grn.transporterName} />
          <Field label={t('doc.date')} value={bookDate(grn.receivedAt)} />
          <Field label={t('doc.vehicle')} value={grn.vehicleNo} />
          <Field label={t('doc.time')} value={bookTime(grn.receivedAt)} />
          <Field label={t('doc.supplier')} value={grn.supplierName} />
          <Field label={t('doc.stockFor')} value={bookDate(`${grn.stockDate}T00:00:00+05:30`)} />
        </div>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            marginTop: 12,
            border: `1.5px solid ${ink}`,
          }}
        >
          <thead>
            <tr>
              <th style={{ ...head, width: 36 }}>{t('doc.sr')}</th>
              <th style={head}>{t('doc.goods')}</th>
              <th style={{ ...head, width: 92 }}>{t('doc.crates')}</th>
              <th style={{ ...head, width: 36, borderLeft: `1.5px solid ${ink}` }}>
                {t('doc.sr')}
              </th>
              <th style={head}>{t('doc.goods')}</th>
              <th style={{ ...head, width: 92 }}>{t('doc.crates')}</th>
            </tr>
          </thead>
          <tbody>
            {page.left.map((l, i) => (
              <tr key={i}>
                {side(l, true)}
                {side(page.right[i] ?? null, false)}
              </tr>
            ))}
            {totalRow(
              t('doc.totalMilk'),
              grn.totals.milkCrates,
              t('doc.emptyCrates'),
              grn.emptyCratesSent,
            )}
            {totalRow(
              t('doc.productCrates'),
              grn.totals.productCrates,
              grn.totals.returnedCrates ? t('doc.returnedCrates') : '',
              grn.totals.returnedCrates || '',
            )}
            {totalRow(t('doc.netTotal'), grn.totals.netCrates)}
          </tbody>
        </table>

        {grn.returns.length ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 10 }}>
            <thead>
              <tr>
                <th style={{ ...head, textAlign: 'left' }} colSpan={3}>
                  {t('doc.returnsTitle', { supplier: grn.supplierName })}
                </th>
              </tr>
            </thead>
            <tbody>
              {grn.returns.map((r, i) => (
                <tr key={i}>
                  <td style={{ ...cell, border: `1px solid ${rule}` }}>{r.name}</td>
                  <td style={{ ...figure, border: `1px solid ${rule}`, width: 100 }}>
                    {bookQuantity(r.crates, r.pieces, pc)}
                  </td>
                  <td style={{ ...cell, border: `1px solid ${rule}`, color: muted }}>{r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}

        <div
          style={{
            marginTop: 10,
            border: `1.5px solid ${ink}`,
            minHeight: 48,
            padding: '5px 8px',
            fontSize: 12,
          }}
        >
          <b>{t('doc.remark')}</b>{' '}
          <span style={{ color: hand, fontWeight: 600, fontSize: 13 }}>{grn.remarks}</span>
          {grn.status === 'CANCELLED' && grn.cancelReason ? (
            <div style={{ color: danger, marginTop: 4 }}>
              {t('doc.cancelledBy', { name: grn.cancelledBy ?? '', reason: grn.cancelReason })}
            </div>
          ) : null}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            marginTop: 40,
            fontSize: 13,
          }}
        >
          {(
            [
              ['doc.areaIncharge', '', 'left'],
              ['doc.driver', grn.transporterName, 'center'],
              // DEC-075: the receiver's line, with the signature taken while recording.
              ['doc.receiver', grn.receiverSignedBy ?? grn.postedBy ?? grn.createdBy, 'right'],
            ] as const
          ).map(([label, name, align]) => (
            <div key={label} style={{ width: 220, textAlign: align }}>
              {label === 'doc.receiver' && grn.receiverSignature && grn.status !== 'CANCELLED' ? (
                <svg
                  viewBox={`0 0 ${SIGNATURE_BOX.width} ${SIGNATURE_BOX.height}`}
                  style={{ width: 120, height: 40, display: 'block', marginLeft: 'auto' }}
                  role="img"
                  aria-label={t('doc.receiver')}
                >
                  <path
                    d={grn.receiverSignature}
                    fill="none"
                    stroke="#1e3a8a"
                    strokeWidth={5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : null}
              <div style={{ color: muted, fontSize: 10, minHeight: 14 }}>{name}</div>
              <div>{t(label)}</div>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 10, fontSize: 9, color: muted, textAlign: 'center' }}>
          {grn.postedAt
            ? t('doc.footerPosted', {
                by: grn.createdBy,
                at: `${bookDate(grn.postedAt)} ${bookTime(grn.postedAt)}`,
              })
            : t('doc.footer', { by: grn.createdBy })}
        </div>
      </div>
    );
  },
);
