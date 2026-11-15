/**
 * Excel downloads built in the browser (orders list, demand sheet). One look
 * for every workbook: a title and a subtitle, a frozen soft-orange header row
 * with filters, ₹ formatting for money and an optional bold total row.
 * ExcelJS is loaded only when someone downloads.
 */
export interface ExcelColumn {
  header: string;
  width: number;
  money?: boolean;
}

export async function saveExcel({
  fileName,
  sheetName,
  title,
  subtitle,
  columns,
  rows,
  total,
}: {
  fileName: string;
  sheetName: string;
  title: string;
  subtitle: string;
  columns: ExcelColumn[];
  rows: (string | number)[][];
  total?: (string | number)[];
}): Promise<void> {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(sheetName.slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 3 }],
  });
  sheet.addRow([title]).font = { bold: true, size: 14 };
  sheet.addRow([subtitle]).font = { color: { argb: 'FF6F6862' } };
  const head = sheet.addRow(columns.map((c) => c.header));
  head.font = { bold: true, color: { argb: 'FF963509' } };
  head.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF0E5' } };
    c.border = { bottom: { style: 'thin', color: { argb: 'FFFFBC8A' } } };
    // Headers may hold two lines (e.g. product name and SKU).
    c.alignment = { wrapText: true, vertical: 'middle' };
  });
  if (columns.some((c) => c.header.includes('\n'))) head.height = 32;
  const money = (row: { getCell: (i: number) => { numFmt: string } }) =>
    columns.forEach((c, i) => {
      if (c.money) row.getCell(i + 1).numFmt = '"₹"#,##,##0.00';
    });
  for (const r of rows) money(sheet.addRow(r));
  if (total) {
    const row = sheet.addRow(total);
    row.font = { bold: true };
    row.eachCell((c) => {
      c.border = { top: { style: 'thin', color: { argb: 'FFD6D0C9' } } };
    });
    money(row);
  }
  sheet.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: columns.length } };
  columns.forEach((c, i) => (sheet.getColumn(i + 1).width = c.width));

  await downloadWorkbook(book, fileName);
}

/** Saves a built workbook as a download in the browser. */
export async function downloadWorkbook(
  book: { xlsx: { writeBuffer: () => Promise<ArrayBuffer | Uint8Array> } },
  fileName: string,
): Promise<void> {
  const buffer = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(
    new Blob([buffer as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
