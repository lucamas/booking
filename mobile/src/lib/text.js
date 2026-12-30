import * as R from '../../../public/rules.js';

// Nomi scritti qui: le lingue installate cambiano da telefono a telefono.
const DAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const cap = s => s[0].toUpperCase() + s.slice(1);

export const shortDay = k => DAYS[R.day(k).getUTCDay()].slice(0, 3);
export const dayNo = k => R.day(k).getUTCDate();
export const month = k => MONTHS[R.day(k).getUTCMonth()].slice(0, 3);
/** Sabato 2 gennaio */
export const longDay = k => cap(`${DAYS[R.day(k).getUTCDay()]} ${dayNo(k)} ${MONTHS[R.day(k).getUTCMonth()]}`);
/** 02/01/2027 */
export const itDate = k => k.split('-').reverse().join('/');
export const span = b => `${R.hm(b.start)}-${R.hm(b.start + b.dur)}`;
/** Importi in centesimi: 40 €, 12,50 €, 1.200 € */
export function eur(c) {
  const n = Math.abs(c), int = String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+$)/g, '.');
  return `${c < 0 ? '−' : ''}${int}${n % 100 ? ',' + String(n % 100).padStart(2, '0') : ''} €`;
}
export const perHead = (tot, n) => n > 1 ? eur(R.split(tot, n)[0]) + ' a testa' : '';
/** Sport di una prenotazione, con singolo o doppio dove conta. */
export const sportText = b => R.SPORTS[b.sport].n + (R.SPORTS[b.sport].dbl && b.pl?.length ? ' ' + R.formatName(b.pl.length).toLowerCase() : '');
export const list = xs => xs.map((x, i) => i ? x.toLowerCase() : x).join(', ');
