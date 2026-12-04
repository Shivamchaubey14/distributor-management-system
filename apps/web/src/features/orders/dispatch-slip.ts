/**
 * The dispatch slip (DEC-071): what one vehicle carries of one distributor's
 * order, on the same book page as the GRN (DEC-064), for the dispatcher to
 * hand over and the distributor to download. It lists what is on the vehicle
 * (on the book's left or right page by category, in catalogue order) in crates
 * and loose pieces; under the lists the milk, product and net crates, and an
 * EMPTY CRATE box written in by hand. No prices. In the reader's language
 * (DEC-065).
 */
import type { TFunction } from 'i18next';
import type { DispatchSlip } from '@dms/contracts';
import type { Language } from '@dms/domain';
import { localized } from '@dms/i18n';
import { downloadBookPdf } from '../stock/book-pdf';
import {
  bookDate,
  bookPage,
  bookTime,
  type BookLine,
  type GrnBookProduct,
} from '../stock/grn-book';
import { bookLabels } from '../stock/grn-pdf';

type Line = DispatchSlip['lines'][number];

const isMilk = (category: string) => category.trim().toLowerCase() === 'milk';

/** Crates of a line: a part crate still needs a crate (DEC-046). */
export const lineCrates = (l: { quantity: number; unitsPerCrate: number | null }) =>
  l.unitsPerCrate ? Math.ceil(l.quantity / l.unitsPerCrate) : 0;

/** Milk, product and net crates on the vehicle. */
export function slipCrates(slip: Pick<DispatchSlip, 'lines'>) {
  let milk = 0;
  let product = 0;
  for (const l of slip.lines) {
    if (isMilk(l.categoryName)) milk += lineCrates(l);
    else product += lineCrates(l);
  }
  return { milk, product, net: milk + product };
}

const nameOf = (l: Line, lang: Language) =>
  `${localized(l.nameEn, l.nameHi, lang)} ${l.packLabel}`.trim();

/** The products on the slip, in catalogue order, as the book lists them. */
export function slipProducts(slip: Pick<DispatchSlip, 'lines'>, lang: Language): GrnBookProduct[] {
  return [...slip.lines]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((l) => ({
      id: l.productId,
      name: nameOf(l, lang),
      categoryName: l.categoryName,
      unitsPerCrate: l.unitsPerCrate,
    }));
}

/** What is on the vehicle, line by line, in whole crates and loose pieces as the book writes it. */
export function slipLines(slip: Pick<DispatchSlip, 'lines'>, lang: Language): BookLine[] {
  return slip.lines.map((l) => ({
    productId: l.productId,
    name: nameOf(l, lang),
    crates: l.unitsPerCrate ? Math.floor(l.quantity / l.unitsPerCrate) : 0,
    pieces: l.unitsPerCrate ? l.quantity % l.unitsPerCrate : l.quantity,
  }));
}

/** Rows on the page at least, so a short slip still looks like the book's page. */
const MIN_ROWS = 14;

export async function downloadDispatchSlip(
  slip: DispatchSlip,
  lang: Language,
  t: TFunction<'adminOrders'>,
  tStock: TFunction<'stock'>,
): Promise<void> {
  const crates = slipCrates(slip);
  const page = bookPage(slipLines(slip, lang), slipProducts(slip, lang), MIN_ROWS);
  const distributor = `${slip.distributor.name}${slip.distributor.code ? ` (${slip.distributor.code})` : ''}`;
  const issued = `${bookDate(slip.issuedAt)} ${bookTime(slip.issuedAt)}`;

  await downloadBookPdf({
    number: slip.slipNumber,
    title: t('dispatch.slip.doc.title'),
    fileName: `${slip.slipNumber.replace(/\//g, '-')}.pdf`,
    labels: bookLabels(tStock),
    fields: {
      left: [
        [tStock('doc.transporter'), slip.transporterName],
        [tStock('doc.vehicle'), slip.vehicleNo],
        [t('dispatch.slip.doc.distributor'), distributor],
      ],
      right: [
        [tStock('doc.date'), bookDate(slip.issuedAt)],
        [tStock('doc.time'), bookTime(slip.issuedAt)],
        [t('dispatch.slip.doc.route'), slip.route?.name ?? ''],
      ],
    },
    page,
    // Empty crates come back on the vehicle: the box is filled in by hand, as in the book.
    totals: [
      [tStock('doc.totalMilk'), String(crates.milk), tStock('doc.emptyCrates'), ''],
      [tStock('doc.productCrates'), String(crates.product), '', ''],
      [tStock('doc.netTotal'), String(crates.net), '', ''],
    ],
    remark: [
      t('dispatch.slip.doc.remarkOrder', {
        order: slip.orderNumber ?? '',
        date: bookDate(`${slip.deliveryDate}T00:00:00+05:30`),
      }),
      slip.status === 'CANCELLED'
        ? t('dispatch.slip.doc.cancelledBy', {
            name: slip.cancelledBy ?? '',
            reason: slip.cancelReason ?? '',
          })
        : '',
    ]
      .filter(Boolean)
      .join('  ·  '),
    signs: {
      left: [tStock('doc.areaIncharge'), ''],
      centre: [tStock('doc.driver'), slip.transporterName],
      right: [tStock('doc.dispatcher'), slip.dispatcherSignedBy ?? slip.issuedBy],
    },
    signatures:
      slip.status === 'ISSUED'
        ? { centre: slip.driverSignature, right: slip.dispatcherSignature }
        : undefined,
    stamp: slip.status === 'CANCELLED' ? t('dispatch.slip.doc.stampCancelled') : null,
    footer: t('dispatch.slip.doc.footer', { by: slip.issuedBy, at: issued }),
  });
}
