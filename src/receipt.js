// Ricevuta in PDF dell'iscrizione a un corso: costi, scadenze e rate pagate.
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import PDF from 'pdfkit';
import { SPORTS } from '../public/rules.js';

// I caratteri che ha ogni PDF non bastano per i nomi stranieri, per esempio Ștefan: si usa quello dell'app, completo.
const FONTS = Object.fromEntries([['text', 400], ['bold', 600]].map(([k, n]) => [k, readFileSync(new URL(`./fonts/barlow-${n}.ttf`, import.meta.url))]));
const INK = '#161a26', MUT = '#5a6070', BLUE = '#174a9c', LINE = '#d5d9e0', HEAD = '#e8edf6', RED = '#b3261e', GREEN = '#26733a';
const LEFT = 48, RIGHT = 547, WIDTH = RIGHT - LEFT, BOTTOM = 800;
const eur = c => (c / 100).toLocaleString('it-IT', { minimumFractionDigits: 2, useGrouping: 'always' }) + ' €', itD = d => d.split('-').reverse().join('/');
const place = p => [p.address, [p.cap, p.city, p.prov && `(${p.prov})`].filter(Boolean).join(' ')].filter(Boolean).join(', ');

/** Con un PNG rovinato pdfkit resterebbe in attesa per sempre: prima si controlla che i punti si leggano. */
function readable(png) {
  try {
    const xs = [];
    for (let i = 8; i < png.length;) { const n = png.readUInt32BE(i); if (png.toString('latin1', i + 4, i + 8) === 'IDAT') xs.push(png.subarray(i + 8, i + 8 + n)); i += n + 12; }
    return xs.length > 0 && inflateSync(Buffer.concat(xs)).length > 0;
  } catch { return false; }
}

/** co = dati dell'azienda dei soci, logo = PNG o null, e = iscrizione con le rate (on = giorno in cui sono state pagate), who = scheda della persona o null, on = oggi. */
export function courseReceipt({ co, logo, e, who, on }) {
  const doc = new PDF({ size: 'A4', margins: { top: 40, left: LEFT, right: 595 - RIGHT, bottom: 0 }, info: { Title: `Ricevuta di iscrizione n. ${e.id}`, Author: co.name || 'Circolo' } });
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

  y = put('Ricevuta di iscrizione', LEFT, y + 18, { size: 20, font: 'bold' });
  y = put(`Iscrizione n. ${e.id} del ${itD(e.day)}. Situazione dei pagamenti al ${itD(on)}.`, LEFT, y + 2, { color: MUT });

  // Chi è iscritto e a cosa, uno accanto all'altro.
  const top = y + 18, col = WIDTH / 2 - 12, block = (title, name, rows, x) => {
    let y = put(title, x, top, { size: 9, font: 'bold', color: BLUE, width: col });
    y = put(name, x, y + 2, { size: 13, font: 'bold', width: col });
    for (const s of rows) if (s) y = put(s, x, y + 2, { width: col });
    return y;
  };
  y = Math.max(block('Iscritto', e.who ?? 'Persona eliminata dall’anagrafica', who ? [who.cf && 'Codice fiscale ' + who.cf, who.birth && 'Data di nascita ' + itD(who.birth), place(who)] : [], LEFT),
    block('Corso', e.title, [SPORTS[e.sport].n, e.name, `Dal ${itD(e.start)} al ${itD(e.end)}`, e.freq === 1 ? '1 volta alla settimana' : e.freq + ' volte alla settimana'], LEFT + col + 24)) + 22;

  const COLS = [['Rata', 0, 60], ['Scadenza', 60, 80], ['Importo', 140, 80, 'right'], ['Pagato', 220, 80, 'right'], ['Situazione', 324, WIDTH - 332]];
  const row = (cells, y, o = {}) => COLS.forEach(([, x, width, align = 'left'], i) => { const [s, more] = [cells[i]].flat(); put(s, LEFT + 8 + x, y, { width, align, lineBreak: i === 4, ...o, ...more }); });
  doc.rect(LEFT, y, WIDTH, 22).fill(HEAD); row(COLS.map(c => c[0]), y + 5, { font: 'bold', size: 9.5 }); y += 22;
  e.rates.forEach((r, i) => {
    const left = r.c - r.paid, how = !r.credit ? '' : r.credit === r.paid ? ' con il conto crediti' : `, di cui ${eur(r.credit)} con il conto crediti`, paid = r.on ? ' il ' + itD(r.on) : '';
    const state = left <= 0 ? [`Pagata${paid}${how}`, { color: GREEN }] : r.paid ? [`Pagata in parte${paid}${how}. Restano ${eur(left)}${r.due < on ? ', scaduti' : ''}`, r.due < on ? { color: RED } : {}] : r.due < on ? ['Scaduta, da pagare', { color: RED }] : ['Da pagare', {}];
    row([e.rates.length === 1 ? 'Unica' : i + 1 + 'ª', itD(r.due), eur(r.c), eur(r.paid), state], y + 6); y = Math.max(doc.y, y + 18) + 6; line(y);
  });

  const sum = e.rates.reduce((s, r) => s + r.c, 0), got = e.rates.reduce((s, r) => s + r.paid, 0); y += 12;
  for (const [l, n, o] of [['Costo del corso', sum], ['Pagato', got], ['Resta da pagare', sum - got, { font: 'bold', size: 13 }]]) { put(l, LEFT + 260, y, { width: 130, ...o }); put(eur(n), RIGHT - 118, y, { width: 110, align: 'right', ...o }); y = doc.y + 4; }

  // Accanto ai totali, così resta sopra il testo in fondo anche con dieci rate.
  y += 6; doc.moveTo(LEFT, y).lineTo(LEFT + 190, y).lineWidth(0.7).strokeColor(MUT).stroke(); put('Timbro e firma', LEFT, y + 4, { width: 190, align: 'center', size: 9, color: MUT });
  if (co.foot) { const o = { size: 8.5, color: MUT, align: 'center' }, h = doc.font('text').fontSize(o.size).heightOfString(co.foot, { width: WIDTH }); line(BOTTOM - h - 8); put(co.foot, LEFT, BOTTOM - h, o); }
  doc.end();
  return out;
}
