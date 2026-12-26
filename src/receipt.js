// Ricevuta in PDF dell'iscrizione a un corso: costi, scadenze e rate pagate.
import { SPORTS } from '../public/rules.js';
import { BLUE, BOTTOM, GREEN, HEAD, LEFT, MUT, RED, RIGHT, WIDTH, eur, itD, openPdf, place } from './pdf.js';

/** co = dati dell'azienda dei soci, logo = PNG o null, e = iscrizione con le rate (on = giorno in cui sono state pagate), who = scheda della persona o null, on = oggi. */
export function courseReceipt({ co, logo, e, who, on }) {
  let { doc, out, put, line, y } = openPdf({ title: `Ricevuta di iscrizione n. ${e.id}`, co, logo });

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

  if (co.foot) { const o = { size: 8.5, color: MUT, align: 'center' }, h = doc.font('text').fontSize(o.size).heightOfString(co.foot, { width: WIDTH }); line(BOTTOM - h - 8); put(co.foot, LEFT, BOTTOM - h, o); }
  doc.end();
  return out;
}
