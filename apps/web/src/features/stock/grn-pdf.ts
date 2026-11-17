/**
 * The GRN as a one-page A4 PDF laid out like the dairy's paper GRN book
 * (DEC-064), in the language the user has chosen (DEC-065). The page itself
 * is drawn by book-pdf.ts, which the dispatch slip shares (DEC-071).
 */
import type { TFunction } from 'i18next';
import type { Grn } from '@dms/contracts';
import { COMPANY } from '@/lib/company';
import { downloadBookPdf, type BookSheet } from './book-pdf';
import { bookDate, bookTime, type GrnBookPage } from './grn-book';

type T = TFunction<'stock'>;

/** The book's labels from the stock catalogue, shared with the dispatch slip. */
export function bookLabels(t: T): BookSheet['labels'] {
  return {
    cin: t('doc.cin', { cin: COMPANY.cin }),
    contact: t('doc.contact', { email: COMPANY.email, phone: COMPANY.phone }),
    sr: t('doc.sr'),
    goods: t('doc.goods'),
    crates: t('doc.crates'),
    remark: t('doc.remark'),
    pc: t('doc.pc'),
    perCrate: (count) => t('doc.perCrate', { count }).trim(),
  };
}

export async function downloadGrnPdf(grn: Grn, page: GrnBookPage, t: T): Promise<void> {
  const remark = [
    grn.remarks ?? '',
    grn.status === 'CANCELLED' && grn.cancelReason
      ? t('doc.cancelledBy', { name: grn.cancelledBy ?? '', reason: grn.cancelReason })
      : '',
  ]
    .filter(Boolean)
    .join('  ·  ');
  await downloadBookPdf({
    number: grn.grnNumber,
    title: t('doc.title'),
    fileName: `${grn.grnNumber.replace(/\//g, '-')}.pdf`,
    labels: bookLabels(t),
    fields: {
      left: [
        [t('doc.transporter'), grn.transporterName],
        [t('doc.vehicle'), grn.vehicleNo],
        [t('doc.supplier'), grn.supplierName],
      ],
      right: [
        [t('doc.date'), bookDate(grn.receivedAt)],
        [t('doc.time'), bookTime(grn.receivedAt)],
        [t('doc.stockFor'), bookDate(`${grn.stockDate}T00:00:00+05:30`)],
      ],
    },
    page,
    // Milk, product and net on the left; empty crates on the right.
    totals: [
      [
        t('doc.totalMilk'),
        String(grn.totals.milkCrates),
        t('doc.emptyCrates'),
        String(grn.emptyCratesSent),
      ],
      [
        t('doc.productCrates'),
        String(grn.totals.productCrates),
        grn.totals.returnedCrates ? t('doc.returnedCrates') : '',
        grn.totals.returnedCrates ? String(grn.totals.returnedCrates) : '',
      ],
      [t('doc.netTotal'), String(grn.totals.netCrates), '', ''],
    ],
    // Goods returned to the supplier on this truck (not in the paper book; only when there are any).
    extra: {
      title: t('doc.returnsTitle', { supplier: grn.supplierName }),
      rows: grn.returns.map((r) => ({
        name: r.name,
        crates: r.crates,
        pieces: r.pieces,
        note: r.reason,
      })),
    },
    remark,
    signs: {
      left: [t('doc.areaIncharge'), ''],
      centre: [t('doc.driver'), grn.transporterName],
      // DEC-075: the receiver's line, with the signature taken while recording.
      right: [t('doc.receiver'), grn.receiverSignedBy ?? grn.postedBy ?? grn.createdBy],
    },
    signatures: grn.status !== 'CANCELLED' ? { right: grn.receiverSignature } : undefined,
    stamp: grn.status !== 'POSTED' ? t(`status.${grn.status}`) : null,
    footer: grn.postedAt
      ? t('doc.footerPosted', {
          by: grn.createdBy,
          at: `${bookDate(grn.postedAt)} ${bookTime(grn.postedAt)}`,
        })
      : t('doc.footer', { by: grn.createdBy }),
  });
}
