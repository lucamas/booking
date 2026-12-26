// Base comune dei documenti in PDF: caratteri, colori e intestazione con logo e dati dell'azienda.
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import PDF from 'pdfkit';

// I caratteri che ha ogni PDF non bastano per i nomi stranieri, per esempio Ștefan: si usa quello dell'app, completo.
const FONTS = Object.fromEntries([['text', 400], ['bold', 600]].map(([k, n]) => [k, readFileSync(new URL(`./fonts/barlow-${n}.ttf`, import.meta.url))]));
export const INK = '#161a26', MUT = '#5a6070', BLUE = '#174a9c', LINE = '#d5d9e0', HEAD = '#e8edf6', RED = '#b3261e', GREEN = '#26733a';
export const LEFT = 48, RIGHT = 547, WIDTH = RIGHT - LEFT, BOTTOM = 800;
export const eur = c => (c / 100).toLocaleString('it-IT', { minimumFractionDigits: 2, useGrouping: 'always' }) + ' €', itD = d => d.split('-').reverse().join('/');
export const place = p => [p.address, [p.cap, p.city, p.prov && `(${p.prov})`].filter(Boolean).join(' ')].filter(Boolean).join(', ');

/** Con un PNG rovinato pdfkit resterebbe in attesa per sempre: prima si controlla che i punti si leggano. */
function readable(png) {
  try {
    const xs = [];
    for (let i = 8; i < png.length;) { const n = png.readUInt32BE(i); if (png.toString('latin1', i + 4, i + 8) === 'IDAT') xs.push(png.subarray(i + 8, i + 8 + n)); i += n + 12; }
    return xs.length > 0 && inflateSync(Buffer.concat(xs)).length > 0;
  } catch { return false; }
}

/** Un foglio A4 già intestato. co = dati dell'azienda, logo = PNG o null. out = promessa del PDF, da attendere dopo doc.end(); y = dove si comincia a scrivere. */
export function openPdf({ title, co, logo }) {
  const doc = new PDF({ size: 'A4', margins: { top: 40, left: LEFT, right: 595 - RIGHT, bottom: 0 }, info: { Title: title, Author: co.name || 'Circolo' } });
  const out = new Promise((ok, no) => { const xs = []; doc.on('data', x => xs.push(x)).on('end', () => ok(Buffer.concat(xs))).on('error', no); });
  for (const k in FONTS) doc.registerFont(k, FONTS[k]);
  /** Scrive e restituisce la y sotto il testo. */
  const put = (s, x, y, { size = 10, font = 'text', color = INK, ...o } = {}) => { doc.font(font).fontSize(size).fillColor(color).text(s, x, y, { width: WIDTH, ...o }); return doc.y; };
  const line = (y, color = LINE, w = 0.7) => doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(w).strokeColor(color).stroke();

  // Intestazione: il logo a sinistra, i dati dell'azienda a destra. Un logo che non si legge non ferma la stampa.
  let y = 40, low = y;
  if (logo && readable(logo)) try { doc.image(logo, LEFT, y, { fit: [170, 80] }); low = y + 80; } catch { /* senza logo */ }
  const at = { width: 300, align: 'right' }, x = RIGHT - at.width;
  y = put(co.name || 'Circolo', x, y, { ...at, size: 14, font: 'bold' });
  const ids = co.vat && co.vat === co.cf ? `C.F. e P. IVA ${co.cf}` : [co.cf && 'C.F. ' + co.cf, co.vat && 'P. IVA ' + co.vat].filter(Boolean).join(' · ');
  for (const s of [place(co), ids, co.rasd && 'Registro sportivo (RASD) ' + co.rasd, [co.phone && 'Tel. ' + co.phone, co.email].filter(Boolean).join(' · '), co.web]) if (s) y = put(s, x, y + 1, { ...at, size: 9, color: MUT });
  y = Math.max(y, low) + 14; line(y, BLUE, 2);
  return { doc, out, put, line, y };
}
