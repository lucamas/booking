// Modulo di tesseramento in PDF, da stampare e firmare: dati del socio, tessera venduta, ammissione e privacy.
import { INK, LEFT, MUT, RIGHT, WIDTH, eur, itD, openPdf } from './pdf.js';

// Testi del modulo cartaceo del circolo, riportati come sono: vanno cambiati solo con quelli forniti dal circolo.
const ADMIT = (club, year) => `Chiedo di essere ammesso, dopo aver preso visione e approvato lo Statuto sociale ed il regolamento interno, quale socio della ${club}, impegnandomi a corrispondere la quota tesseramento determinata per l'anno ${year} e dichiaro di attenermi alle norme statutarie vigenti.`;
const PRIVACY_HEAD = [['Informativa ai sensi del decreto legislativo 196/2003', 'bold'], ['(Codice in materia di protezione dei dati personali)', 'text'], ['e consenso al trattamento dei dati sensibili', 'bold']];
const PRIVACY = 'Ai sensi dell’articolo 13 del decreto legislativo 196/2003 recante il nuovo “Codice in materia di protezione dei dati personali”, si informa che i dati da lei forniti formeranno oggetto di trattamento nel rispetto della normativa sopra richiamata e degli obblighi di riservatezza. Tali dati verranno trattati per finalità istituzionali, quindi strettamente connesse e strumentali all’attività della associazione. Il trattamento dei dati avverrà mediante strumenti telematici e cartacei, idonei a garantire la sicurezza e la riservatezza. In relazione ai predetti trattamenti lei potrà esercitare i diritti di cui all’articolo 7 del decreto legislativo 196/2003, in particolare potrà ottenere, a cura del titolare o del responsabile della banca dati senza ritardo: • la cancellazione, la trasformazione in forma anonima o il blocco dei dati trattati in violazione di legge; • l’aggiornamento, la rettifica ovvero, qualora vi abbia interesse, l’integrazione dei dati; • di opporsi, in tutto o in parte, per motivi legittimi, al trattamento dei dati personali che lo riguardano, ancorché pertinenti allo scopo della raccolta; • di opporsi, in tutto o in parte, al trattamento dei dati personali che lo riguardano, previsto a fini di informazione commerciale o di invio di materiale pubblicitario o di vendita diretta ovvero per il compimento di ricerche di mercato o di comunicazione commerciale interattiva e di essere informato dal titolare, non oltre il momento in cui i dati sono comunicati o diffusi, della possibilità di esercitare gratuitamente tale diritto.';

/** co = dati dell'azienda dei soci, logo = PNG o null, m = tessera venduta, who = scheda della persona. */
export function memberForm({ co, logo, m, who }) {
  // Il tesseramento è annuale: l'anno è quello in cui scade la tessera, anche se è venduta a dicembre.
  const year = m.end.slice(0, 4), title = 'Tesseramento ' + year;
  let { doc, out, put, line, y } = openPdf({ title, co, logo });
  const rule = (x, y, w) => doc.moveTo(x, y).lineTo(x + w, y).lineWidth(0.7).strokeColor(INK).stroke();
  const sign = (label, x, y, w) => { put(label, x, y, { width: 200 }); const l = doc.widthOfString(label) + 6; rule(x + l, y + 12, w - l); };

  /** Una riga di caselle [etichetta, valore, larghezza in dodicesimi]. Ciò che manca nella scheda resta una riga da scrivere a penna. */
  const fields = cells => {
    let x = LEFT, low = y;
    for (const [label, value, n] of cells) {
      const w = WIDTH * n / 12 - 12; put(label, x, y, { size: 8, color: MUT, width: w });
      if (value) low = Math.max(low, put(value, x, y + 11, { size: 11, font: 'bold', width: w })); else rule(x, y + 24, w);
      x += WIDTH * n / 12;
    }
    y = Math.max(low, y + 25) + 7;
  };

  y = put(title, LEFT, y + 14, { size: 18, font: 'bold' }) + 8;
  fields([['Io sottoscritto/a', who.surname + ' ' + who.name, 7], ['Codice fiscale', who.cf, 5]]);
  fields([['Nato/a il', who.birth && itD(who.birth), 3], ['a', who.birth_place, 9]]);
  fields([['Residente in', who.address, 5], ['Comune di', who.city, 4], ['C.A.P.', who.cap, 1.5], ['Provincia', who.prov, 1.5]]);
  fields([['Telefono', who.phone, 4], ['Mail', who.email, 8]]);
  line(y + 2); y += 12;
  fields([['Tessera', m.name, 5], ['Valida dal', itD(m.start), 2.3], ['al', itD(m.end), 2.3], ['Quota versata', eur(m.price), 2.4]]);
  line(y + 2);

  y = put(ADMIT(co.name || 'associazione', year), LEFT, y + 14, { size: 10 }) + 26;
  sign('Data:', LEFT, y, 150); sign('Firma:', RIGHT - 230, y, 230); y += 34;
  sign('Per i minori, l\'esercente la patria potestà', LEFT, y, WIDTH - 242); sign('Firma:', RIGHT - 230, y, 230); y += 24;
  line(y);

  y += 12; for (const [s, font] of PRIVACY_HEAD) y = put(s, LEFT, y, { size: 10, font, align: 'center' });
  y = put(PRIVACY, LEFT, y + 8, { size: 9.5 }) + 26;
  sign('Firma:', RIGHT - 230, y, 230);
  doc.end();
  return out;
}
