// Builds print-ready A4 QR cards for the judging demo.
//   node scripts/demo-cards.mjs --base https://your-site.example [--code <48 hex>] [--out <dir>]  (default: <repo>/demo-cards)
// Both card kinds carry the SAME passport link: scanning the "copied label" card is what
// triggers the repeat-scan warning on the radar. Open the HTML and print it, or save as PDF.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

const args = Object.fromEntries(process.argv.slice(2).reduce((all, value, index, list) =>
  value.startsWith('--') ? [...all, [value.slice(2), list[index + 1]]] : all, []));
const base = (args.base ?? '').replace(/\/+$/, '');
const code = (args.code ?? 'de'.repeat(24)).toLowerCase();
if (!/^https?:\/\/[^/\s]+$/.test(base)) {
  console.error('Pass the public site origin the judges\' phones can reach, e.g. --base https://honey.example');
  process.exit(1);
}
if (!/^[0-9a-f]{48}$/.test(code)) {
  console.error('--code must be 48 hex characters.');
  process.exit(1);
}
const url = `${base}/p/${code}`;
const out = args.out ? resolve(args.out) : fileURLToPath(new URL('../../demo-cards', import.meta.url));
const brand = (name) => readFileSync(fileURLToPath(new URL(`../public/brand/${name}`, import.meta.url)));
const font = (name) => `data:font/woff2;base64,${brand(name).toString('base64')}`;
const logo = `data:image/png;base64,${brand('naba-al-safa-original.png').toString('base64')}`;
const svg = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 2, color: { dark: '#2c1a13', light: '#ffffff' } });

const card = (kind) => {
  const copy = kind === 'copy';
  return `<article class="card ${kind}">
    <img class="logo" src="${logo}" alt="" width="46" height="46">
    <p class="tag">${copy ? 'الملصق المنسوخ' : 'العبوة الأصلية'}</p>
    <div class="qr" role="img" aria-label="رمز QR لجواز العسل">${svg}</div>
    <p class="how">امسح الرمز بكاميرا الجوال، ثم اضغط <b>«سجّل مسح العبوة»</b></p>
    <p class="note">${copy ? 'للتجربة فقط: نسخة من ملصق العبوة الأصلية' : 'نبع الصفا · عسل السدر الفلسطيني'}</p>
    <p class="url" dir="ltr">${url.replace(/^https?:\/\//, '')}</p>
  </article>`;
};

const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>بطاقات عرض جواز العسل</title>
<style>
@font-face { font-family: "Noto Naskh Arabic"; src: url(${font('noto-naskh-arabic.woff2')}) format("woff2"); font-weight: 400 700; }
@font-face { font-family: "Noto Sans Arabic"; src: url(${font('noto-sans-arabic.woff2')}) format("woff2"); font-weight: 100 900; }
@page { size: A4; margin: 10mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: "Noto Sans Arabic", Tahoma, sans-serif; color: #2c1a13; }
.sheet { display: grid; grid-template-columns: repeat(2, 90mm); grid-auto-rows: 133mm; gap: 8mm 10mm; justify-content: center; }
.card { border: .4mm dashed #97795e; border-radius: 4mm; padding: 5mm; display: flex; flex-direction: column; align-items: center; gap: 2.2mm; text-align: center; break-inside: avoid; }
.card.copy { border-color: #8d3429; background: #fdf3f1; }
.logo { width: 11mm; height: 11mm; object-fit: cover; border-radius: 2mm; }
.tag { margin: 0; font-family: "Noto Naskh Arabic", serif; font-size: 7mm; font-weight: 700; }
.card.copy .tag { color: #8d3429; }
.qr { width: 64mm; height: 64mm; background: #fff; border-radius: 2mm; }
.qr svg { width: 100%; height: 100%; display: block; }
.how { margin: 0; font-size: 3.6mm; line-height: 1.6; }
.note { margin: 0; font-size: 3.2mm; color: #655044; }
.url { margin: auto 0 0; font-size: 2.6mm; color: #655044; word-break: break-all; }
</style></head><body><main class="sheet">
${card('original')}${card('original')}${card('copy')}${card('copy')}
</main></body></html>`;
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/qr-cards.html`, html);
console.log(`Wrote ${out}/qr-cards.html for ${url}`);
