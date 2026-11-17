/**
 * One page of the dairy's paper book (the pink GRN book) as an A4 PDF, drawn
 * directly with jsPDF: sharp text and lines, one page. The GRN (DEC-064) and
 * the dispatch slip (DEC-071) both print on it; each fills in a BookSheet.
 *
 * Text the PDF's built-in fonts cannot draw (Hindi, DEC-065) is drawn by the
 * browser with the app's Hindi font and placed as a sharp image, measured the
 * same way, so lines, underlines and fitting still line up.
 */
import type { jsPDF } from 'jspdf';
import { COMPANY } from '@/lib/company';
import { bookQuantity, type GrnBookPage } from './grn-book';

type Pdf = jsPDF;

/** Everything one book page prints, already in the reader's language. */
export interface BookSheet {
  /** Printed under the logo (GRN/26-27/0001, AM261205-000012). */
  number: string;
  /** The underlined title (GRN BOOK, DISPATCH SLIP). */
  title: string;
  fileName: string;
  /** Labels the book prints. */
  labels: {
    cin: string;
    contact: string;
    sr: string;
    goods: string;
    crates: string;
    remark: string;
    pc: string;
    /** "× 1 crate = 28 units" beside a product's name. */
    perCrate: (count: number) => string;
  };
  /** The dotted lines under the title: three on the left, three on the right. */
  fields: { left: [string, string][]; right: [string, string][] };
  page: GrnBookPage;
  /** Rows under the lists: label and value on the left, label and value on the right. */
  totals: [string, string, string, string][];
  /** A titled list between the totals and the remark (goods returned on a GRN). */
  extra?: {
    title: string;
    rows: { name: string; crates: number; pieces: number; note: string }[];
  } | null;
  remark: string;
  /** Signatures at the foot: label and the name written above it. */
  signs: { left: [string, string]; centre: [string, string]; right: [string, string] };
  /**
   * Signatures drawn above the sign lines (the driver's in the centre, DEC-072;
   * the dispatcher's on the right, DEC-073): SVG path data, M and L commands,
   * in a 600 x 200 box.
   */
  signatures?: { centre?: string | null; right?: string | null };
  /** Marked faintly across the page (DRAFT, CANCELLED, NOT DISPATCHED); null for none. */
  stamp: string | null;
  footer: string;
}

const PAGE_W = 210;
const PAGE_H = 297;
const M = 10; // page margin, mm
const INK: [number, number, number] = [28, 25, 23];
const MUTED: [number, number, number] = [87, 83, 78];
const RULE: [number, number, number] = [120, 113, 108];
const HAND: [number, number, number] = [30, 58, 138]; // figures read like the book's pen entries

/** Text the standard PDF fonts can draw (Latin-1). */
const plain = (s: string) => [...s].every((ch) => ch.charCodeAt(0) <= 0xff);

async function loadPng(
  url: string,
  widthPx: number,
): Promise<{ data: string; ratio: number } | null> {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const ratio = img.naturalHeight / img.naturalWidth || 210 / 310;
    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = Math.round(widthPx * ratio);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { data: canvas.toDataURL('image/png'), ratio };
  } catch {
    return null;
  }
}

/** The app's Hindi font first (as on screen), then Windows' and Android's Hindi fonts. */
const RASTER_FONTS =
  '"Tiro Devanagari Hindi", "Nirmala UI", "Noto Sans Devanagari", Nunito, Arial, sans-serif';
const SCALE = 10; // canvas px per mm for drawn text

const rasterFont = (size: number, bold?: boolean) =>
  `${bold ? '700 ' : ''}${size * 0.3528 * SCALE}px ${RASTER_FONTS}`;

/** Width of text in mm, as it will be drawn. */
function measure(pdf: Pdf, text: string, size: number, bold?: boolean): number {
  if (!text) return 0;
  if (plain(text)) {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    return pdf.getTextWidth(text);
  }
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = rasterFont(size, bold);
  return ctx.measureText(text).width / SCALE;
}

/**
 * Writes text at (x, y baseline) and returns its width in mm. Text the PDF
 * fonts cannot draw is drawn by the browser (its fonts know Hindi) into an
 * image of the same size.
 */
function write(
  pdf: Pdf,
  text: string,
  x: number,
  y: number,
  opts: { size: number; bold?: boolean; align?: 'left' | 'center' | 'right'; color?: number[] } = {
    size: 9,
  },
) {
  if (!text) return 0;
  const color = opts.color ?? INK;
  pdf.setFont('helvetica', opts.bold ? 'bold' : 'normal');
  pdf.setFontSize(opts.size);
  pdf.setTextColor(color[0]!, color[1]!, color[2]!);
  if (plain(text)) {
    pdf.text(text, x, y, { align: opts.align ?? 'left' });
    return pdf.getTextWidth(text);
  }
  // Devanagari needs room above (matras) and below the line.
  const hMm = opts.size * 0.3528 * 1.7;
  const above = hMm * 0.66;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = rasterFont(opts.size, opts.bold);
  ctx.font = font;
  const wMm = ctx.measureText(text).width / SCALE;
  canvas.width = Math.ceil((wMm + 0.5) * SCALE);
  canvas.height = Math.ceil(hMm * SCALE);
  ctx.font = font;
  ctx.fillStyle = `rgb(${color.join(',')})`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, 0, above * SCALE);
  const left = opts.align === 'center' ? x - wMm / 2 : opts.align === 'right' ? x - wMm : x;
  pdf.addImage(
    canvas.toDataURL('image/png'),
    'PNG',
    left,
    y - above,
    canvas.width / SCALE,
    canvas.height / SCALE,
  );
  return wMm;
}

/** "LABEL ........value........" as on the book's lines. */
function dottedField(pdf: Pdf, label: string, value: string, x: number, x2: number, y: number) {
  const start = x + write(pdf, label, x, y, { size: 8.5, bold: true }) + 1.5;
  pdf.setDrawColor(...RULE);
  pdf.setLineWidth(0.25);
  pdf.setLineDashPattern([0.4, 0.8], 0);
  pdf.line(start, y + 0.8, x2, y + 0.8);
  pdf.setLineDashPattern([], 0);
  // Long values (a firm's name) are made smaller to stay on their line.
  let size = 10;
  while (size > 6.5 && measure(pdf, value, size, true) > x2 - start - 3) size -= 0.25;
  write(pdf, value, start + 2, y - 0.4, { size, bold: true, color: HAND });
}

export async function downloadBookPdf(sheet: BookSheet): Promise<void> {
  const { jsPDF } = await import('jspdf');
  // The Hindi font is only downloaded when Hindi is on screen; make sure it is ready.
  try {
    await document.fonts?.load(`20px "Tiro Devanagari Hindi"`, 'क');
  } catch {
    // Falls back to the system's Hindi font.
  }
  const { labels: L, page } = sheet;
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: sheet.number, subject: sheet.title, creator: COMPANY.name });
  pdf.setLineWidth(0.3);
  pdf.setDrawColor(...INK);

  // Outer border of the book page.
  pdf.setLineWidth(0.5);
  pdf.rect(M, M, PAGE_W - 2 * M, PAGE_H - 2 * M - 4);
  pdf.setLineWidth(0.25);

  // Letterhead: the dairy's own logo (as printed on the book) with the number
  // under it, company block centred.
  const logo = await loadPng('/brand/shwetdhara-milk-logo.png', 620);
  const logoW = 30;
  if (logo) pdf.addImage(logo.data, 'PNG', M + 4, M + 3, logoW, logoW * logo.ratio);
  write(pdf, sheet.number, M + 4, M + 3 + logoW * (logo?.ratio ?? 0.68) + 4.5, {
    size: 9.5,
    bold: true,
  });
  const cx = (M + 44 + PAGE_W - M) / 2;
  write(pdf, COMPANY.name, cx, M + 9, { size: 13, bold: true, align: 'center' });
  write(pdf, COMPANY.address, cx, M + 14, { size: 6.8, align: 'center', color: MUTED });
  write(pdf, L.cin, cx, M + 18, { size: 6.8, align: 'center', color: MUTED });
  write(pdf, L.contact, cx, M + 22, { size: 6.8, align: 'center', color: MUTED });
  const centre = PAGE_W / 2;
  const titleW = write(pdf, sheet.title, centre, M + 29, {
    size: 11.5,
    bold: true,
    align: 'center',
  });
  pdf.setDrawColor(...INK);
  pdf.line(centre - titleW / 2, M + 30, centre + titleW / 2, M + 30);

  // The dotted lines: transporter, vehicle… on the left; date, time… on the right.
  const fy = M + 40;
  const mid = PAGE_W / 2 + 18;
  sheet.fields.left.forEach(([label, value], i) =>
    dottedField(pdf, label, value, M + 4, mid - 8, fy + i * 6.5),
  );
  sheet.fields.right.forEach(([label, value], i) =>
    dottedField(pdf, label, value, mid, PAGE_W - M - 4, fy + i * 6.5),
  );

  // The two lists, side by side, each with its own Sr.No.
  const top = fy + 18;
  const x0 = M + 2;
  const half = (PAGE_W - 2 * M - 4) / 2;
  const cols = [9, half - 9 - 20, 20]; // Sr.No, goods, crates
  const headH = 6;
  const totalH = 5.4;
  const extraRows = sheet.extra?.rows ?? [];
  const extraH = extraRows.length ? 6 + extraRows.length * 4.6 + 2 : 0;
  const remarkH = 13;
  // A signature needs room above its line.
  const signH = sheet.signatures?.centre || sheet.signatures?.right ? 24 : 17;
  const bottom = PAGE_H - M - 4;
  const room =
    bottom - top - headH - sheet.totals.length * totalH - 2 - extraH - remarkH - 2 - signH;
  const rowH = Math.min(5.4, room / page.rows);
  const nameSize = rowH < 4.6 ? 7.2 : 7.8;

  const side = (x: number, rows: GrnBookPage['left']) => {
    pdf.setDrawColor(...INK);
    pdf.setFillColor(240, 238, 236);
    pdf.rect(x, top, half, headH, 'FD');
    let cx2 = x;
    const heads = [L.sr, L.goods, L.crates];
    cols.forEach((w, i) => {
      if (i) pdf.line(cx2, top, cx2, top + headH + rowH * page.rows);
      write(pdf, heads[i]!, cx2 + w / 2, top + 4, { size: 7.2, bold: true, align: 'center' });
      cx2 += w;
    });
    rows.forEach((r, i) => {
      const y = top + headH + i * rowH;
      pdf.setDrawColor(...RULE);
      pdf.line(x, y + rowH, x + half, y + rowH);
      if (!r) return;
      const base = y + rowH * 0.7;
      if (r.sr !== null)
        write(pdf, String(r.sr), x + cols[0]! / 2, base, { size: nameSize, align: 'center' });
      // "Full Cream Milk 6 L × 1 crate = 2 units", made smaller if it would not fit the row.
      const per = r.unitsPerCrate ? L.perCrate(r.unitsPerCrate) : '';
      const maxW = cols[1]! - 3;
      const bold = r.sr === null;
      let size = nameSize;
      while (size > 5.6 && measure(pdf, r.name, size, bold) + measure(pdf, per, size) + 1.8 > maxW)
        size -= 0.2;
      const nameW = write(pdf, r.name, x + cols[0]! + 1.5, base, { size, bold });
      // A fixed gap after the name; a leading space is not always kept by the PDF text.
      if (per) write(pdf, per, x + cols[0]! + 1.5 + nameW + 1.8, base, { size, color: MUTED });
      write(
        pdf,
        bookQuantity(r.crates, r.pieces, L.pc),
        x + cols[0]! + cols[1]! + cols[2]! / 2,
        base,
        { size: 9.5, bold: true, align: 'center', color: HAND },
      );
    });
    pdf.setDrawColor(...INK);
    pdf.rect(x, top, half, headH + rowH * page.rows);
  };
  side(x0, page.left);
  side(x0 + half, page.right);

  // Totals under the lists.
  const ty = top + headH + rowH * page.rows;
  sheet.totals.forEach(([l, lv, r, rv], i) => {
    const y = ty + i * totalH;
    pdf.setDrawColor(...INK);
    pdf.rect(x0, y, half, totalH);
    pdf.rect(x0 + half, y, half, totalH);
    pdf.line(x0 + half - cols[2]!, y, x0 + half - cols[2]!, y + totalH);
    pdf.line(x0 + 2 * half - cols[2]!, y, x0 + 2 * half - cols[2]!, y + totalH);
    const base = y + totalH * 0.72;
    write(pdf, l, x0 + half - cols[2]! - 2, base, { size: 8, bold: true, align: 'right' });
    write(pdf, lv, x0 + half - cols[2]! / 2, base, {
      size: 10,
      bold: true,
      align: 'center',
      color: HAND,
    });
    write(pdf, r, x0 + 2 * half - cols[2]! - 2, base, { size: 8, bold: true, align: 'right' });
    write(pdf, rv, x0 + 2 * half - cols[2]! / 2, base, {
      size: 10,
      bold: true,
      align: 'center',
      color: HAND,
    });
  });

  // A titled list (goods returned on a GRN), only when there is something in it.
  let y = ty + sheet.totals.length * totalH + 2;
  if (sheet.extra && extraRows.length) {
    write(pdf, sheet.extra.title, x0, y + 4, { size: 8, bold: true });
    y += 6;
    extraRows.forEach((r) => {
      pdf.setDrawColor(...RULE);
      pdf.rect(x0, y, 2 * half, 4.6);
      write(pdf, r.name, x0 + 2, y + 3.3, { size: 7.5 });
      write(pdf, bookQuantity(r.crates, r.pieces, L.pc), x0 + 95, y + 3.3, {
        size: 8.5,
        bold: true,
        align: 'center',
        color: HAND,
      });
      write(pdf, r.note, x0 + 110, y + 3.3, { size: 7.5, color: MUTED });
      y += 4.6;
    });
    y += 2;
  }

  // Remark.
  pdf.setDrawColor(...INK);
  pdf.rect(x0, y, 2 * half, remarkH);
  write(pdf, L.remark, x0 + 2, y + 4.5, { size: 8.5, bold: true });
  if (plain(sheet.remark)) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(...HAND);
    pdf.text(pdf.splitTextToSize(sheet.remark, 2 * half - 24).slice(0, 2), x0 + 20, y + 4.5);
  } else write(pdf, sheet.remark, x0 + 20, y + 4.5, { size: 9, color: HAND });

  // Signatures, as at the foot of the book page.
  const sy = bottom - 4;
  const signs: [[string, string], 'left' | 'center' | 'right', number][] = [
    [sheet.signs.left, 'left', x0 + 2],
    [sheet.signs.centre, 'center', PAGE_W / 2],
    [sheet.signs.right, 'right', x0 + 2 * half - 2],
  ];
  signs.forEach(([[label, name], align, x]) => {
    write(pdf, name, x, sy - 5, { size: 7, align, color: MUTED });
    write(pdf, label, x, sy, { size: 9, align });
  });
  if (sheet.signatures?.centre)
    drawSignature(pdf, sheet.signatures.centre, PAGE_W / 2, sy - 6.5, 30);
  // The right-hand name is right-aligned: the signature sits over it.
  if (sheet.signatures?.right)
    drawSignature(pdf, sheet.signatures.right, x0 + 2 * half - 2 - 15, sy - 6.5, 30);

  // Marked across the page so a draft is never mistaken for the real thing.
  if (sheet.stamp) {
    const stamp = sheet.stamp.toUpperCase();
    if (plain(stamp)) {
      const GState = (pdf as unknown as { GState: new (o: object) => unknown }).GState;
      pdf.saveGraphicsState();
      pdf.setGState(new GState({ opacity: 0.12 }) as never);
      pdf.setFont('helvetica', 'bold');
      // Long stamps (NOT DISPATCHED) are made smaller to stay on the page.
      pdf.setFontSize(stamp.length > 10 ? 56 : 80);
      pdf.setTextColor(185, 28, 28);
      pdf.text(stamp, PAGE_W / 2, PAGE_H / 2 + 20, { align: 'center', angle: 35 });
      pdf.restoreGraphicsState();
    } else {
      // A Hindi stamp is drawn by the browser, faint and turned, then laid over the page.
      const canvas = document.createElement('canvas');
      canvas.width = 1600;
      canvas.height = 1600;
      const ctx = canvas.getContext('2d')!;
      ctx.translate(800, 800);
      ctx.rotate(-35 * (Math.PI / 180));
      ctx.font = `700 ${stamp.length > 10 ? 160 : 240}px ${RASTER_FONTS}`;
      ctx.fillStyle = 'rgba(185, 28, 28, 0.12)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(stamp, 0, 0);
      pdf.addImage(
        canvas.toDataURL('image/png'),
        'PNG',
        PAGE_W / 2 - 80,
        PAGE_H / 2 - 80,
        160,
        160,
      );
    }
  }

  // Footer under the border.
  write(pdf, sheet.footer, PAGE_W / 2, PAGE_H - M + 1, {
    size: 6.5,
    align: 'center',
    color: MUTED,
  });

  pdf.save(sheet.fileName);
}

/** The strokes of a signature (SVG path data, M and L commands, absolute or relative). */
export function signatureStrokes(path: string): [number, number][][] {
  const strokes: [number, number][][] = [];
  let x = 0;
  let y = 0;
  for (const m of path.matchAll(/([MLml])([^MLml]*)/g)) {
    const nums = (m[2]!.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const rel = m[1] === 'm' || m[1] === 'l';
      x = rel ? x + nums[i]! : nums[i]!;
      y = rel ? y + nums[i + 1]! : nums[i + 1]!;
      // A move starts a stroke (and so does each first pair after M); further pairs draw lines.
      if ((m[1] === 'M' || m[1] === 'm') && i === 0) strokes.push([[x, y]]);
      else strokes[strokes.length - 1]?.push([x, y]);
    }
  }
  return strokes;
}

/** A signature in ink, `width` mm wide (a 3 : 1 box), centred on x with its foot at y. */
function drawSignature(pdf: Pdf, path: string, x: number, y: number, width: number) {
  const k = width / 600;
  const left = x - width / 2;
  const top = y - 200 * k;
  pdf.setDrawColor(...HAND);
  pdf.setLineWidth(0.35);
  pdf.setLineCap('round');
  pdf.setLineJoin('round');
  for (const stroke of signatureStrokes(path)) {
    if (stroke.length === 1) {
      const [px, py] = stroke[0]!;
      pdf.circle(left + px * k, top + py * k, 0.15, 'F');
      continue;
    }
    for (let i = 1; i < stroke.length; i++) {
      const [ax, ay] = stroke[i - 1]!;
      const [bx, by] = stroke[i]!;
      pdf.line(left + ax * k, top + ay * k, left + bx * k, top + by * k);
    }
  }
}
