/**
 * Saves part of the page as a PDF file (A4, portrait), as it looks on screen:
 * the browser draws it (so Hindi and the brand fonts come out right), then it
 * is placed on A4 pages. Both libraries load only when a PDF is asked for.
 */
export async function downloadElementAsPdf(el: HTMLElement, fileName: string): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);
  const canvas = await html2canvas(el, {
    scale: 2,
    backgroundColor: '#ffffff',
    useCORS: true,
    windowWidth: el.scrollWidth,
  });
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = 8;
  const w = pageW - margin * 2;
  // Height of one page's worth of the canvas, in canvas pixels.
  const sliceH = Math.floor((canvas.width * (pageH - margin * 2)) / w);
  for (let y = 0, page = 0; y < canvas.height; y += sliceH, page += 1) {
    const part = document.createElement('canvas');
    part.width = canvas.width;
    part.height = Math.min(sliceH, canvas.height - y);
    part.getContext('2d')!.drawImage(canvas, 0, -y);
    if (page > 0) pdf.addPage();
    pdf.addImage(
      part.toDataURL('image/jpeg', 0.92),
      'JPEG',
      margin,
      margin,
      w,
      (part.height * w) / canvas.width,
    );
  }
  pdf.save(fileName);
}
