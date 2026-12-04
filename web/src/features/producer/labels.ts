import { toDataURL } from 'qrcode';
import type { IssuedCodes } from '../../lib/api';

export function labelQr(url: string) {
  return toDataURL(url, { errorCorrectionLevel: 'M', margin: 4, scale: 6 });
}

export async function makeLabels(batchNumber: string, codes: IssuedCodes) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle('Honey Passport - ' + batchNumber);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const A4 = [595.28, 841.89] as const;
  const width = 134, height = 143, margin = 29, perPage = 20;
  function caption(text: string) {
    const canvas = document.createElement('canvas');
    canvas.width = 448;
    canvas.height = 54;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Label canvas unavailable');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'black';
    ctx.font = '27px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = /[\u0600-\u06ff]/.test(text) ? 'rtl' : 'ltr';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width - 20);
    return canvas.toDataURL('image/png');
  }
  const batchCaption = await pdf.embedPng(caption(batchNumber));
  for (let start = 0; start < codes.packages.length; start += perPage) {
    const page = pdf.addPage([...A4]);
    for (const [index, item] of codes.packages.slice(start, start + perPage).entries()) {
      const x = margin + (index % 4) * width;
      const y = A4[1] - margin - height * (1 + Math.floor(index / 4));
      page.drawRectangle({ x, y, width, height, borderWidth: 0.5, borderColor: rgb(.7,.7,.7) });
      const qr = await pdf.embedPng(await labelQr(item.passport_url));
      page.drawImage(qr, { x: x + 19, y: y + 34, width: 96, height: 96 });
      page.drawImage(batchCaption, { x: x + 11, y: y + 16, width: 112, height: 13.5 });
      const label = '#' + item.package_number;
      page.drawText(label, { x: x + (width - font.widthOfTextAtSize(label, 9))/2, y: y + 7, font, size: 9 });
    }
  }
  const bytes = await pdf.save();
  return new Blob([new Uint8Array(bytes)], {type:'application/pdf'});
}
