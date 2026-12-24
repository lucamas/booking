// Dati delle due aziende del circolo: caselle e controlli. Li usano sia il server sia le pagine.
import * as CF from './cf.js';

export const COMPANIES = {
  fiscale: { n: 'Azienda fiscale', d: 'Per le attività dei frequentatori, cioè di chi non è socio, e per tutti gli articoli venduti.' },
  soci: { n: 'Azienda non fiscale', d: 'Per le attività dei soci.' },
};
export const REGIMES = ['Ordinario', 'Legge 398/1991', 'Forfettario', 'Altro'];

const up = s => s.toUpperCase().replace(/\s/g, '');
const like = (re, m) => v => re.test(v) ? '' : m;
const email = like(/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>.]{2,}$/, 'Indirizzo email non valido.');
/** Undici cifre con quella di controllo: partita IVA e codice fiscale di società e associazioni. */
export const isVat = s => /^\d{11}$/.test(s) && s !== '00000000000'
  && [...s].reduce((n, c, i) => { const v = +c * (i % 2 ? 2 : 1); return n + (v > 9 ? v - 9 : v); }, 0) % 10 === 0;
/** Lettere e cifre di controllo dell'IBAN; quelli italiani hanno 27 caratteri. */
export const isIban = s => /^[A-Z]{2}\d{2}[A-Z\d]{11,30}$/.test(s) && (!s.startsWith('IT') || s.length === 27)
  && [...s.slice(4) + s.slice(0, 4)].reduce((n, c) => { const v = parseInt(c, 36); return (n * (v > 9 ? 100 : 10) + v) % 97; }, 0) === 1;

/** Una voce per casella: l etichetta, max caratteri, w larga, clean sistema ciò che è scritto, check dà il motivo del rifiuto. */
export const GROUPS = [
  ['Dati dell’azienda', {
    name: { l: 'Nome o ragione sociale', max: 120, w: 1 },
    form: { l: 'Forma giuridica', max: 60, ph: 'Per esempio: ASD, SSD a r.l., S.r.l.' },
    rep: { l: 'Legale rappresentante', max: 120 },
    vat: { l: 'Partita IVA', max: 20, clean: s => up(s).replace(/^IT/, ''), check: v => isVat(v) ? '' : 'Partita IVA non valida: ricontrolla le 11 cifre.' },
    cf: { l: 'Codice fiscale', max: 20, clean: up, check: v => isVat(v) || CF.valid(v) ? '' : 'Codice fiscale non valido: ricontrolla cifre e lettere.' },
    rea: { l: 'Numero REA', max: 20, ph: 'BG-123456', clean: s => up(s).replace(/^([A-Z]{2})-?(?=\d)/, '$1-'), check: like(/^[A-Z]{2}-\d{1,7}$/, 'Scrivi provincia e numero, per esempio BG-123456.') },
    capital: { l: 'Capitale sociale', max: 60, ph: '10.000 € i.v.' },
    rasd: { l: 'Numero nel registro sportivo (RASD)', max: 40 },
    body: { l: 'Federazione o ente di affiliazione', max: 120 },
  }],
  ['Sede legale', {
    address: { l: 'Via e numero civico', max: 120, w: 1 },
    cap: { l: 'CAP', max: 5, check: like(/^\d{5}$/, 'Il CAP ha 5 cifre.') },
    city: { l: 'Comune', max: 80 },
    prov: { l: 'Prov.', max: 2, clean: up, check: like(/^[A-Z]{2}$/, 'Servono due lettere, per esempio BG.') },
  }],
  ['Fatturazione', {
    sdi: { l: 'Codice SDI', max: 10, clean: up, check: like(/^[A-Z\d]{7}$/, 'Il codice SDI ha 7 caratteri, lettere e cifre.') },
    regime: { l: 'Regime fiscale', max: 40, list: REGIMES },
    pec: { l: 'PEC', max: 120, type: 'email', w: 1, check: email },
    bank: { l: 'Banca', max: 80, w: 1 },
    iban: { l: 'IBAN', max: 42, w: 1, clean: up, check: v => isIban(v) ? '' : 'IBAN non valido: ricontrolla lettere e cifre.', show: v => v.replace(/(.{4})(?=.)/g, '$1 ') },
  }],
  ['Contatti', {
    phone: { l: 'Telefono', max: 25, type: 'tel', check: like(/^\+?[\d\s./-]{5,}$/, 'Numero di telefono non valido.') },
    email: { l: 'Email', max: 120, type: 'email', check: email },
    web: { l: 'Sito web', max: 120, type: 'url', w: 1, ph: 'www.esempio.it', check: like(/^(https?:\/\/)?[^\s/:@<>"]+\.[^\s/:@<>".]{2,}(\/\S*)?$/i, 'Indirizzo del sito non valido, per esempio www.esempio.it.') },
  }],
  ['Stampe', {
    foot: { l: 'Testo in fondo alle stampe', max: 300, w: 1 },
  }],
];
export const FIELDS = Object.assign({}, ...GROUPS.map(g => g[1]));

/** Valore sistemato, pronto da salvare, oppure il motivo per cui non va bene. Una casella vuota va sempre bene. */
export function read(key, value) {
  if (!Object.hasOwn(FIELDS, key) || typeof value !== 'string') return { error: 'Dato non valido.' };
  const f = FIELDS[key], s = value.replace(/\s+/g, ' ').trim(), v = f.clean ? f.clean(s) : s;
  if (!v) return { v };
  if (v.length > f.max) return { error: `Testo troppo lungo: al massimo ${f.max} caratteri.` };
  if (f.list && !f.list.includes(v)) return { error: 'Scegli una voce dall’elenco.' };
  const error = f.check?.(v);
  return error ? { error } : { v };
}
/** Dimensione massima del logo salvato. La pagina rimpicciolisce l'immagine finché ci sta. */
export const LOGO_MAX = 1_000_000;
