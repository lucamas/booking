// Codice fiscale delle persone fisiche: calcolo e controllo. Lo usano sia il server sia le pagine.
const plain = s => String(s ?? '').replace(/ß/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[œŒ]/g, 'oe').replace(/[øØ]/g, 'o').replace(/[đĐð]/g, 'd').replace(/[łŁ]/g, 'l').replace(/ı/g, 'i')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
/** Parole di un nome senza accenti, per confronti e ricerche. */
export const words = s => plain(s).split(/[^A-Z0-9]+/).filter(Boolean);
// ---------- dati scritti sempre allo stesso modo ----------
const oneLine = s => s.normalize('NFC').replace(/\s+/g, ' ').trim();
/** Nome o cognome: maiuscola all'inizio di ogni parola, anche dopo apostrofo e trattino, e il resto minuscolo. */
export const properName = s => oneLine(s).replace(/[’‘`´]/g, "'").toLocaleLowerCase('it').replace(/(^|[ '-])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('it'));
/** Telefono senza spazi né altri segni. Il prefisso resta solo se è estero, così lo stesso numero è scritto in un modo solo. */
export const tel = s => s.replace(/[\s./()\p{Cf}-]/gu, '').replace(/^00(?=[1-9])/, '+').replace(/^\+39(?=\d{6})/, '');
export const mail = s => s.trim().toLowerCase();
const TIDY = { surname: properName, name: properName, phone: tel, email: mail };
/** Uscendo da una casella con i dati di una persona, il testo prende subito la forma in cui sarà salvato. */
export const tidyFields = root => root.addEventListener('change', e => {
  const t = e.target, f = TIDY[/^(?:(?:p|q|u|k|me)-)?(surname|name|phone|email)$/.exec(t.id)?.[1]], v = f && f(t.value);
  if (!f || v === t.value) return;
  t.value = v; t.dispatchEvent(new Event('input', { bubbles: true }));
}, true);
export const letters = s => plain(s).replace(/[^A-Z]/g, '');

const MONTHS = 'ABCDEHLMPRST';
const ODD = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23]; // valori di A-Z (e di 0-9) nei posti dispari
const OMO = 'LMNPQRSTUV'; // lettere che sostituiscono 0-9 quando due persone avrebbero lo stesso codice
const DIGITS = [6, 7, 9, 10, 12, 13, 14];

function three(s, first) {
  let c = letters(s).replace(/[AEIOU]/g, '');
  const v = letters(s).replace(/[^AEIOU]/g, '');
  if (first && c.length > 3) c = c[0] + c[2] + c[3];
  return (c + v + 'XXX').slice(0, 3);
}
/** Lettera di controllo dei primi 15 caratteri. */
export function check(s) {
  let n = 0;
  for (let i = 0; i < 15; i++) { const c = s[i], v = c >= 'A' ? c.charCodeAt(0) - 65 : +c; n += i % 2 ? v : ODD[v]; }
  return String.fromCharCode(65 + n % 26);
}
export const isBirth = (k, today) => typeof k === 'string' && /^(19|20)\d\d-\d\d-\d\d$/.test(k) && !isNaN(new Date(k + 'T12:00:00Z'))
  && new Date(k + 'T12:00:00Z').toISOString().slice(0, 10) === k && k <= today;

/** Codice calcolato dai dati, oppure '' se ne manca qualcuno. code = codice del comune o dello Stato di nascita. */
export function compute({ surname, name, sex, birth, code }) {
  if (!letters(surname) || !letters(name) || !['M', 'F'].includes(sex) || !birth || !code) return '';
  const [y, m, d] = birth.split('-').map(Number);
  const s = three(surname) + three(name, true) + String(y % 100).padStart(2, '0') + MONTHS[m - 1] + String(d + (sex === 'F' ? 40 : 0)).padStart(2, '0') + code;
  return s + check(s);
}
export const clean = s => String(s ?? '').toUpperCase().replace(/\s/g, '');
/** Forma e lettera di controllo corrette, omocodia compresa. */
export const valid = s => /^[A-Z]{6}[\dL-NP-V]{2}[A-EHLMPR-T][\dL-NP-V]{2}[A-Z][\dL-NP-V]{3}[A-Z]$/.test(s) && check(s) === s[15];
/** Vero se il codice deriva da quello calcolato, anche con le lettere dell'omocodia. */
export function matches(s, computed) {
  const a = [...s];
  for (const i of DIGITS) { const n = OMO.indexOf(a[i]); if (n >= 0) a[i] = String(n); }
  return valid(s) && a.slice(0, 15).join('') === computed.slice(0, 15);
}
/** Vero se il luogo esisteva in quella data. */
export const existed = (periods, date) => periods.some(([a, z]) => a <= date && (!z || date <= z));
/** Il testo su cui si cerca una persona (people.search). */
export const searchText = p => [...words(p.surname), ...words(p.name), p.cf, p.email.toUpperCase(), p.phone.replace(/\D/g, '')].join(' ');
