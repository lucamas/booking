import { randomUUID, randomInt, createHash, timingSafeEqual } from 'node:crypto';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import * as R from '../public/rules.js';
import * as CF from '../public/cf.js';
import * as CO from '../public/company.js';
import * as A from './auth.js';
import { findPlaces, getPlace } from './places.js';
import { tx } from './db.js';
import { codeMail } from './mail.js';
import { courseReceipt } from './receipt.js';
import { memberForm } from './member-form.js';

export class Fail extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = m => new Fail(400, m);

// ---------- controlli sui dati in arrivo ----------
const pick = (v, list, what) => { if (!list.includes(v)) throw bad(`${what} non valido.`); return v; };
const int = (v, a, z, what) => { if (!Number.isInteger(v) || v < a || v > z) throw bad(`${what} non valido.`); return v; };
const date = v => { if (!R.isDate(v)) throw bad('Scegli un giorno valido.'); return v; };
const text = (v, max, empty) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s && empty) throw bad(empty);
  if (s.length > max) throw bad(`Testo troppo lungo: al massimo ${max} caratteri.`);
  return s;
};
const phone = v => { const s = text(v, 25, ''); if (s && !/^\+?[\d\s./-]{5,}$/.test(s)) throw bad('Numero di telefono non valido.'); return CF.tel(s); };
const password = v => { if (typeof v !== 'string' || v.length < 10 || v.length > 200) throw bad('La password deve avere almeno 10 caratteri.'); return v; };

const COLS = `id, court, sport, date, start_min AS start, dur, type, name, phone, cat, price, light, light_set, rate, pl, st, paid, series, user_id AS by, person_id AS person, coach_id AS coach, rev`;
const FIELDS = { court: 'court', sport: 'sport', date: 'date', start: 'start_min', dur: 'dur', type: 'type', name: 'name', phone: 'phone', cat: 'cat', price: 'price', light: 'light', light_set: 'light_set', rate: 'rate', pl: 'pl', st: 'st', paid: 'paid', person: 'person_id', coach: 'coach_id' };
const val = (k, v) => k === 'pl' ? JSON.stringify(v) : v;
const config = async (db, lock = '') => (await db.query(`SELECT data FROM config WHERE id = 1 ${lock}`)).rows[0].data;
/** Per chi prenota: finché non ha finito il gestore non può togliere il campo. Più prenotazioni insieme non si aspettano. */
const KEEP = 'FOR SHARE';
/** Posti di una prenotazione: il primo è di chi prenota, gli altri restano vuoti finché non si assegnano. p = persona in anagrafica. */
const players = (name, n) => Array.from({ length: n }, (_, i) => ({ n: i ? '' : name, paid: 0 }));

const log = (c, op, user, action, before, after) => c.query(
  'INSERT INTO audit (op, user_id, action, booking_id, before, after) VALUES ($1,$2,$3,$4,$5,$6)',
  [op, user.id, action, after?.id ?? null, before && JSON.stringify(before), after && JSON.stringify(after)]);

async function insert(c, op, user, b) {
  const ks = Object.keys(FIELDS).filter(k => k in b), cols = ks.map(k => FIELDS[k]).concat('series', 'user_id');
  const vs = ks.map(k => val(k, b[k])).concat(b.series ?? null, b.by ?? null);
  const row = (await c.query(`INSERT INTO bookings (${cols}) VALUES (${vs.map((_, i) => '$' + (i + 1))}) RETURNING ${COLS}`, vs)).rows[0];
  await log(c, op, user, 'inserita', null, row);
  return row;
}
async function change(c, op, user, action, old, patch) {
  const ks = Object.keys(patch), vs = ks.map(k => val(k, patch[k]));
  const row = (await c.query(`UPDATE bookings SET ${ks.map((k, i) => `${FIELDS[k]} = $${i + 2}`)}, rev = rev + 1 WHERE id = $1 RETURNING ${COLS}`, [old.id, ...vs])).rows[0];
  await log(c, op, user, action, old, row);
  return row;
}
/** Legge e blocca una prenotazione, rifiutando se nel frattempo qualcun altro l'ha cambiata. */
async function lockBooking(c, id, rev) {
  const b = (await c.query(`SELECT ${COLS} FROM bookings WHERE id = $1 FOR UPDATE`, [int(id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
  if (!b) throw new Fail(404, 'Prenotazione non trovata.');
  if (rev !== undefined && b.rev !== rev) throw new Fail(409, 'Qualcun altro ha appena modificato questa prenotazione. Controlla e riprova.');
  return b;
}
async function findClash(c, b, skip = 0) {
  return (await c.query(`SELECT ${COLS} FROM bookings WHERE court = $1 AND date = $2 AND start_min < $3 AND start_min + dur > $4
    AND st IN ('ok','assente') AND id <> $5 ORDER BY start_min LIMIT 1`, [b.court, b.date, b.start + b.dur, b.start, skip])).rows[0];
}
const clashText = (cfg, x) => `${R.courtName(cfg, x.court)} è già occupato dalle ${R.hm(x.start)} alle ${R.hm(x.start + x.dur)}: ${x.name}, ${R.SPORTS[x.sport].n.toLowerCase()}.`;

/** Perché non si può mettere lì una prenotazione: il circolo è chiuso. Una già fatta (old) può restare dov'è, per esempio se cambia solo il nome. */
const shutWhy = (cfg, f, old) => old && old.date === f.date && old.start === f.start && f.dur <= old.dur ? '' : R.shutProblem(cfg, f);
/** Prenotazioni ancora da giocare che cadono nelle chiusure date: restano in calendario, le sposta o annulla la segreteria. Ognuna ha in shut il codice della chiusura. */
async function inClosures(c, shuts) {
  const now = R.clock();
  return (await c.query(`SELECT s.id AS shut, b.id, b.court, b.sport, b.date, b.start_min AS start, b.dur, b.type, b.name
    FROM jsonb_to_recordset($1) AS s (id int, "from" date, "to" date, start int, "end" int)
      JOIN bookings b ON b.date BETWEEN s."from" AND s."to" AND b.start_min < coalesce(s."end", 1440) AND b.start_min + b.dur > coalesce(s.start, 0)
    WHERE b.st = 'ok' AND b.type <> ALL ($4) AND (b.date > $2 OR b.date = $2 AND b.start_min + b.dur > $3) ORDER BY b.date, b.start_min, b.id`, [JSON.stringify(shuts), now.date, now.min, R.NO_PLAY])).rows;
}

/**
 * dates = i giorni richiesti: l'orario deve andare bene in ognuno, perché nel weekend può essere diverso.
 * old = la prenotazione da modificare: può restare sul suo campo e con il suo sport, anche se il gestore nel frattempo li ha tolti.
 */
function readForm(cfg, q, dates, old) {
  const type = pick(q.type, Object.keys(R.TYPES), 'Tipo'), ct = R.court(cfg, q.court), here = !!old && old.court === ct?.id;
  if (!ct || ct.off && !here) throw bad('Questo campo non c’è più: scegline un altro.');
  let sport = q.sport;
  if (!ct.sp.includes(sport) && !(here && R.isPlay(type) && old.sport === sport)) {
    if (R.isPlay(type)) throw bad('Questo campo non è adatto allo sport scelto.');
    sport = ct.sp[0];
  }
  const f = { type, court: ct.id, sport, start: int(q.start, 0, 1410, 'Inizio'), dur: int(q.dur, 30, 1440, 'Durata') };
  for (const d of dates) {
    const why = R.timeProblem(cfg, { ...f, date: d });
    if (why) throw bad(why);
  }
  return f;
}
/**
 * La tariffa di ogni data dipende da chi prenota: socio se quel giorno ha una tessera valida, altrimenti esterno.
 * Senza scheda in anagrafica è esterno, ma una prenotazione già fatta tiene la sua finché il nome è lo stesso.
 */
async function tariffs(db, person, name, dates, old) {
  if (!person) return dates.map(() => old?.type === 'gioco' && !old.person && old.name === name ? old.cat : 'esterno');
  const cards = await cardsOf(db, person);
  return dates.map(d => R.catOn(cards, d));
}
/**
 * Prenotazioni continuative: ogni data del periodo che cade nei giorni della settimana scelti, per ogni campo, con il motivo se non è disponibile.
 * sig = impronta di ciò che verrà prenotato: chi conferma ottiene esattamente l'elenco che ha visto.
 */
async function planSeries(c, q, lock) {
  const cfg = await config(c, lock), type = pick(q.type, Object.keys(R.SERIES), 'Categoria'), g = type === 'gioco';
  const some = (v, ok, empty) => { if (!Array.isArray(v) || !v.length) throw bad(empty); if (!v.every(ok)) throw bad('Scelta non valida.'); return new Set(v); };
  const ids = some(q.courts, id => R.courts(cfg).some(x => x.id === id), 'Scegli almeno un campo.'), days = some(q.days, d => Number.isInteger(d) && d >= 0 && d <= 6, 'Scegli almeno un giorno della settimana.');
  if (!R.isDate(q.from) || !R.isDate(q.to)) throw bad('Scegli la data di inizio e quella di fine.');
  const { from, to } = q, start = int(q.start, 0, 1410, 'Ora di inizio'), end = int(q.end, 30, 1440, 'Ora di fine'), dur = end - start;
  if (from < R.today()) throw bad('La data di inizio è già passata.');
  if (to < from) throw bad('La data di fine deve essere dopo quella di inizio.');
  if (to > R.add(from, 366)) throw bad('Il periodo può durare al massimo un anno.');
  if (dur <= 0) throw bad('L’ora di fine deve essere dopo quella di inizio.');
  if (start % R.SLOT || dur % R.SLOT) throw bad('Gli orari vanno di 30 in 30 minuti.');
  // Tariffe concordate per sport, al posto di quella base: { sport: centesimi }.
  const rateOf = sport => g && Object.hasOwn(q.rates ?? {}, sport) ? int(q.rates[sport], 0, 1e6, 'Importo della tariffa') : null;
  const courts = R.courts(cfg).filter(x => ids.has(x.id)).map(({ id, sp }) => {
    const sport = R.isPlay(type) && sp.length > 1 ? pick(q.sport, sp, 'Sport') : sp[0], s = R.SPORTS[sport], min = cfg.sp[sport].dur;
    if (g && dur < min) throw bad(`La durata minima per ${s.n.toLowerCase()} è ${min} minuti.`);
    return { court: id, sport, np: !g ? 0 : s.dbl ? pick(q.np, s.pl, 'Numero di giocatori') : s.pl[0], rate: rateOf(sport) };
  });
  const who = g ? await booker(c, q) : null;
  if (g && !who) throw bad('Scegli dall’anagrafica chi prenota.');
  const name = g ? fullName(who) : text(q.title, 60, 'Scrivi il nome da mostrare sul tabellone.');
  const dates = []; for (let d = from; d <= to; d = R.add(d, 1)) if (days.has(R.day(d).getUTCDay())) dates.push(d);
  if (!dates.length) throw bad('In questo periodo non cade nessuno dei giorni scelti.');
  const n = dates.length * courts.length;
  if (n > R.SERIES_MAX) throw bad(`Sono ${n} prenotazioni: se ne possono fare al massimo ${R.SERIES_MAX} alla volta. Accorcia il periodo o scegli meno campi.`);
  const taken = (await c.query(`SELECT ${COLS} FROM bookings WHERE court = ANY ($1) AND date = ANY ($2::date[]) AND start_min < $3 AND start_min + dur > $4
    AND st IN ('ok','assente') ORDER BY start_min`, [[...ids], dates, end, start])).rows;
  const cards = await cardsOf(c, who?.id);
  const rows = dates.flatMap(date => {
    const shut = R.isClosed(cfg, date) ? 'Circolo chiuso.' : R.hoursProblem(cfg, { date, start, dur }) || (R.inShut(cfg, { date, start, dur }) ? `Circolo chiuso ${R.shutText(cfg, date)}.` : ''), cat = R.catOn(cards, date);
    return courts.map(x => {
      const why = shut || taken.filter(b => b.court === x.court && b.date === date).map(b => `${b.type === 'gioco' ? 'Già prenotato' : R.TYPES[b.type]}: ${b.name}, ${R.hm(b.start)}-${R.hm(b.start + b.dur)}`).join('; ');
      const light = g ? R.light(cfg, x.court, x.sport, start, dur) : 0, full = g ? R.fee(cfg, x.sport, cat, start, dur, x.np) + light : 0;
      return { date, ...x, cat, price: x.rate == null ? full : x.rate + light, light, full, why };
    });
  });
  const free = rows.filter(r => !r.why), base = { type, start, dur, name, person: who?.id ?? null, phone: who?.phone ?? '' };
  return { rows, free, base, sig: createHash('sha256').update(JSON.stringify([base, free])).digest('hex') };
}
/** Un campo si toglie, o perde uno sport, solo se non ci sono prenotazioni che ne hanno ancora bisogno. Se non è mai stato usato sparisce del tutto. */
async function freeCourt(c, cfg, { key, value }) {
  const del = key === 'court-del', id = del ? value : value.id, now = R.clock(), { sp } = R.court(cfg, id);
  const { n, on } = (await c.query(`SELECT count(*) AS n, min(date) AS on FROM bookings WHERE court = $1 AND st = 'ok' AND (date > $2 OR date = $2 AND start_min + dur > $3)
    AND ($4::text[] IS NULL OR type IN ('gioco','lezione','corso') AND sport <> ALL ($4))`, [id, now.date, now.min, del ? null : sp])).rows[0];
  if (n) throw new Fail(409, `${n === 1 ? 'C’è ancora 1 prenotazione' : `Ci sono ancora ${n} prenotazioni`} ${del ? 'su questo campo' : 'per lo sport che vuoi togliere'}, ${n === 1 ? 'il' : 'la prima il'} ${itD(on)}: prima ${n === 1 ? 'spostala o annullala' : 'spostale o annullale'}.`);
  if (!del || (await c.query('SELECT 1 FROM bookings WHERE court = $1 LIMIT 1', [id])).rows.length) return;
  cfg.courts = cfg.courts.filter(x => x.id !== id); delete cfg.about[id];
}
const cardsOf = async (db, person) => person ? (await db.query(`SELECT start_date AS s, end_date AS e FROM memberships WHERE person_id = $1 AND st = 'ok'`, [person])).rows : [];

// ---------- incassi: ognuno è di una delle due aziende ----------
/** Per la quota del campo: azienda dei soci se chi paga è socio il giorno della partita, altrimenti quella fiscale. */
async function companyOf(c, b, i) {
  const { person, cat } = R.payer(b, i);
  return (person ? R.catOn(await cardsOf(c, person), b.date) : cat) === 'socio' ? 'soci' : 'fiscale';
}
/** art = parte di amount che riguarda gli articoli. */
async function cashIn(c, me, b, i, amount, company, art = 0) {
  const old = (await c.query('SELECT amount, company, fisc FROM payments WHERE booking_id = $1 AND player = $2', [b.id, i])).rows;
  const put = (n, fisc, art) => n && c.query('INSERT INTO payments (booking_id, player, amount, user_id, company, fisc, art) VALUES ($1,$2,$3,$4,$5,$6,$7)', [b.id, i, n, me.id, company, fisc, art]);
  if (amount > 0) return put(amount, company === 'fiscale' && (await config(c)).doc.on, art);
  // Si restituisce prima ciò che voleva lo scontrino; il resto è di quando il registratore non c'era.
  const f = Math.min(-amount, Math.max(0, old.reduce((s, r) => s + (r.fisc && r.company === company ? r.amount : 0), 0)));
  await put(-f, true, art); await put(amount + f, false, f ? 0 : art);
}
/**
 * Sistema gli incassi del posto i con ciò che risulta pagato ora in denaro. La quota del campo, luce compresa, è di chi paga (companyOf);
 * gli articoli sono sempre dell'azienda fiscale. Ciò che è già in cassa si sposta solo se è di troppo per la sua azienda.
 * was = quanto era pagato prima. moved = è cambiato chi paga: la quota segue la sua categoria, altrimenti resta a chi l'aveva incassata.
 */
async function settle(c, me, b, i, was, moved = false) {
  const p = b.pl[i], to = await companyOf(c, b, i), cash = p.paid - (p.cr ?? 0), art = R.artPaid(b, i), court = p.paid - art;
  const has = { soci: 0, fiscale: 0 };
  let hadArt = 0; // quanto dell'incassato era per gli articoli
  for (const r of (await c.query('SELECT company, sum(amount) AS sum, sum(art) AS art FROM payments WHERE booking_id = $1 AND player = $2 GROUP BY company', [b.id, i])).rows) { has[r.company] = r.sum; hadArt += r.art; }
  const soci = moved && to !== 'soci' ? 0 : Math.min(has.soci, court, cash), fiscale = Math.min(has.fiscale, to === 'soci' ? art : cash, cash - soci), left = cash - soci - fiscale;
  // Il nuovo denaro copre prima la quota che manca, poi gli articoli.
  const forArt = to === 'soci' ? Math.min(left, art - fiscale, Math.max(0, art - R.artPaid(b, i, was))) : left;
  const forCourt = Math.min(left - forArt, Math.max(0, court - soci)), now = { soci: soci + forCourt, fiscale: fiscale + left - forCourt };
  // Di un socio all'azienda fiscale restano solo gli articoli. Per gli altri conta cosa copre il nuovo denaro, o quali articoli non sono più pagati.
  const diff = now.fiscale - has.fiscale, forArts = to === 'soci' ? now.fiscale - hadArt
    : diff > 0 ? Math.min(diff, Math.max(0, art - R.artPaid(b, i, was))) : Math.max(diff, Math.min(0, art - hadArt));
  for (const k of ['soci', 'fiscale']) if (now[k] !== has[k]) await cashIn(c, me, b, i, now[k] - has[k], k, k === 'fiscale' ? forArts : 0);
}
/** Se cambia chi paga un posto già pagato, la quota passa all'azienda giusta: il totale della cassa resta uguale. */
async function moveCash(c, me, old, b) {
  const who = (x, i) => JSON.stringify([R.payer(x, i), x.date]);
  for (const [i, p] of b.pl.entries()) if (p.paid && old.pl[i] && who(old, i) !== who(b, i)) await settle(c, me, b, i, p.paid, true);
}
/** Giocatori ammessi per lo sport. Una prenotazione già fatta può tenere il numero che aveva. */
const readNp = (q, sport, old) => old?.type === 'gioco' && old.sport === sport && old.pl.length && q.np === old.pl.length ? q.np : pick(q.np, R.SPORTS[sport].pl, 'Numero di giocatori');

// ---------- lezioni ----------
const COACH = 'id, surname, name, sports, active';
const oneLine = v => typeof v === 'string' ? v.replace(/\s+/g, ' ') : v;
function readCoach(q) {
  const k = { surname: CF.properName(text(oneLine(q.surname), 60, 'Scrivi il cognome.')), name: CF.properName(text(oneLine(q.name), 60, 'Scrivi il nome.')) };
  if (!Array.isArray(q.sports) || !q.sports.length) throw bad('Scegli almeno una disciplina.');
  for (const s of q.sports) pick(s, Object.keys(R.SPORTS), 'Disciplina');
  return { ...k, sports: Object.keys(R.SPORTS).filter(s => q.sports.includes(s)) };
}
const logCoach = (c, me, action, before, after) => c.query('INSERT INTO audit (op, user_id, action, before, after) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), me.id, action, before && { coach: before }, after && { coach: after }]);
/** Controlla che il maestro tenga lezioni di quello sport e sia libero. Una lezione già fatta può tenere il suo, anche se non è più in elenco. */
async function checkCoach(c, id, b, old) {
  const k = (await c.query(`SELECT ${COACH} FROM coaches WHERE id = $1 FOR SHARE`, [int(id, 1, 2 ** 31 - 1, 'Maestro')])).rows[0];
  const his = old?.type === 'lezione' && old.sport === b.sport && old.coach === id;
  if (!k || !his && !(k.active && k.sports.includes(b.sport))) throw new Fail(409, `Questo maestro non tiene lezioni di ${R.SPORTS[b.sport].n.toLowerCase()}: scegline un altro.`);
  const x = (await c.query(`SELECT ${COLS} FROM bookings WHERE coach_id = $1 AND date = $2 AND start_min < $3 AND start_min + dur > $4
    AND st IN ('ok','assente') AND id <> $5 ORDER BY start_min LIMIT 1`, [id, b.date, b.start + b.dur, b.start, old?.id ?? 0])).rows[0];
  if (x) throw new Fail(409, `${fullName(k)} ha già una lezione dalle ${R.hm(x.start)} alle ${R.hm(x.start + x.dur)}, ${x.court === b.court ? 'su questo campo' : 'su un altro campo'}.`);
  return k;
}
/**
 * Chi prende la lezione: [{n, p, phone, cat, c}], dove c è quanto paga secondo la sua categoria in quel giorno.
 * ids = persone in anagrafica, null se non ancora scelte. La tariffa già concordata resta, se non cambia nulla che la determina.
 */
async function lessonSeats(c, cfg, b, ids, old) {
  const np = ids.length, seen = ids.filter(Boolean), was = old?.type === 'lezione' && old.sport === b.sport && old.dur === b.dur && old.pl.length === np ? old : null;
  const sport = R.SPORTS[b.sport].n.toLowerCase(), many = np > 1 ? `${np} persone` : 'una persona';
  if (new Set(seen).size < seen.length) throw bad('La stessa persona è inserita due volte.');
  if (!was && !R.hasLesson(cfg, b.sport, np)) throw new Fail(409, `Le lezioni di ${sport} per ${many} non hanno una tariffa: non si possono prenotare.`);
  const out = [];
  for (const id of ids) {
    if (!id) { out.push(null); continue; }
    const p = (await c.query('SELECT id, surname, name, phone FROM people WHERE id = $1 FOR SHARE', [int(id, 1, 2 ** 31 - 1, 'Persona')])).rows[0], had = old?.pl.find(x => x.p === id);
    if (!p && !had) throw new Fail(409, 'Una delle persone scelte non è più in anagrafica.');
    const n = p ? fullName(p) : had.n, cat = R.catOn(await cardsOf(c, id), b.date), seat = was?.pl.find(x => x.p === id && x.cat === cat);
    const cost = seat ? seat.c : R.lessonFee(cfg, b.sport, cat, np, b.dur);
    if (!cost) throw new Fail(409, `${n} è ${R.CATS[cat]}: le lezioni di ${sport} per ${many} non hanno una tariffa per questa categoria.`);
    out.push({ n, p: id, phone: p?.phone ?? '', cat, c: cost });
  }
  return out;
}
const seatIds = q => { if (!Array.isArray(q.pl) || !q.pl.length || q.pl.length > R.LESSON_MAX) throw bad(`Una lezione è per 1-${R.LESSON_MAX} persone.`); return q.pl.map(x => x?.p || null); };
/** Il nome sulla prenotazione: il primo allievo inserito, oppure il maestro finché non ce ne sono. */
const lessonName = (pl, coach) => pl.find(p => p.n)?.n ?? coach;
const lessonPrice = pl => pl.reduce((s, p) => s + p.c, 0);
/** Posto senza allievo. Non si può liberare se c'è qualcosa di pagato o da pagare a suo nome. */
function emptySeat(was) {
  if (was?.paid) throw new Fail(409, `${was.n || 'Chi vuoi togliere'} ha già pagato: prima segna la quota come non pagata.`);
  if (was?.art) throw new Fail(409, `${was.n || 'Chi vuoi togliere'} ha articoli sul conto: prima toglili.`);
  return { n: '', paid: 0, c: 0 };
}
/** Campi di una lezione. Gli allievi si possono aggiungere dopo. Chi è al primo posto fa da intestatario, come chi prenota nelle altre prenotazioni. Ciò che era già sul posto, pagamenti e articoli, resta. */
async function readLesson(c, cfg, b, q, old) {
  const ids = seatIds(q);
  if (!q.coach) throw bad('Scegli il maestro.');
  const k = await checkCoach(c, q.coach, b, old), seats = await lessonSeats(c, cfg, b, ids, old), [one] = seats;
  const here = one && (await c.query('SELECT 1 FROM people WHERE id = $1', [one.p])).rows.length;
  const pl = seats.map((x, i) => {
    if (!x) return emptySeat(old?.pl[i]);
    const { phone, ...seat } = x;
    return { paid: 0, ...old?.pl[i], ...seat };
  });
  return { coach: q.coach, name: lessonName(pl, fullName(k)), person: here ? one.p : null, phone: one?.phone ?? '', cat: one?.cat ?? 'esterno', price: lessonPrice(pl), light: 0, pl };
}

// ---------- utenti ----------
export const LOGIN = /^[a-z0-9._@+-]{3,80}$/;
const USER = `id, login, name, phone, role, super, must_change, active, person_id AS person,
  (SELECT p.surname || ' ' || p.name FROM people p WHERE p.id = users.person_id) AS who,
  (SELECT max(end_date) FROM memberships m WHERE m.person_id = users.person_id AND m.st = 'ok' AND (now() AT TIME ZONE '${R.TZ}')::date BETWEEN start_date AND end_date) AS card`;
/** Chi si è registrato e non ha ancora prenotato: il circolo non lo vede. */
const HIDDEN = '(profile IS NOT NULL AND person_id IS NULL AND NOT asked)';
const readUser = q => ({
  name: CF.properName(text(q.name, 60, 'Scrivi nome e cognome.')), phone: phone(q.phone),
  role: pick(q.role, Object.keys(R.ROLES), 'Ruolo'),
  person: q.role === 'giocatore' && q.person != null ? int(q.person, 1, 2 ** 31 - 1, 'Persona') : null,
});
/** La segreteria gestisce solo i giocatori; gli accessi del personale li gestisce il gestore. */
const mayManage = (me, role) => { if (role !== 'giocatore' && me.role !== 'gestore') throw new Fail(403, 'Solo il gestore può gestire gli accessi del personale.'); };
async function lockUser(c, me, id) {
  const u = (await c.query(`SELECT ${USER} FROM users WHERE id = $1 AND NOT ${HIDDEN} FOR UPDATE`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
  if (!u) throw new Fail(404, 'Accesso non trovato.');
  mayManage(me, u.role);
  // Altrimenti un gestore potrebbe darsi una nuova password di TheClub ed entrare al suo posto.
  if (u.super && !me.super) throw new Fail(403, 'Questo accesso è di chi gestisce TheClub: non si può modificare da qui.');
  return u;
}

// ---------- persone ----------
// La categoria non si scrive nella scheda: è socio chi ha una tessera valida oggi (card = fino a quando), altrimenti frequentatore.
const TODAY = `(now() AT TIME ZONE '${R.TZ}')::date`;
const cardUntil = when => `(SELECT max(end_date) FROM memberships m WHERE m.person_id = people.id AND m.st = 'ok' AND ${when})`;
const PERSON = `id, surname, name, sex, birth, birth_code, birth_place, cf, address, cap, city, prov, email, phone, rev,
  ${cardUntil(`${TODAY} BETWEEN start_date AND end_date`)} AS card, ${cardUntil(`end_date >= ${TODAY}`)} AS card_last,
  EXISTS (SELECT 1 FROM card_types t WHERE t.active AND t.expires > ${cardUntil(`end_date >= ${TODAY}`)}) AS renew, -- c'è in vendita una tessera che dura più della sua
  (SELECT coalesce(sum(amount), 0) FROM credit_moves k WHERE k.person_id = people.id) AS credit`;
const fullName = p => p.surname + ' ' + p.name;
/** Chi prenota, se scelto dall'anagrafica: il nome è quello della scheda. */
async function booker(c, q) {
  if (q.type !== 'gioco' || q.person == null) return null;
  const p = (await c.query('SELECT id, surname, name, phone FROM people WHERE id = $1 FOR SHARE', [int(q.person, 1, 2 ** 31 - 1, 'Persona')])).rows[0];
  if (!p) throw new Fail(409, 'La persona scelta non è più in anagrafica: riscrivi il nome.');
  return p;
}
const person = r => { const { birth_code: code, birth_place: label, ...p } = r; return { ...p, birth: p.birth ?? '', place: code ? getPlace(code, label) ?? { code, label, t: [] } : null }; };
function readPerson(q) {
  const one = v => typeof v === 'string' ? v.replace(/\s+/g, ' ') : v;
  const p = { surname: CF.properName(text(one(q.surname), 60, 'Scrivi il cognome.')), name: CF.properName(text(one(q.name), 60, 'Scrivi il nome.')), sex: pick(q.sex ?? '', ['', 'M', 'F'], 'Sesso') };
  if (!CF.letters(p.surname) || !CF.letters(p.name)) throw bad('Scrivi nome e cognome in lettere.');
  p.birth = q.birth || null;
  if (p.birth && !CF.isBirth(p.birth, R.today())) throw bad('Data di nascita non valida.');
  const pl = q.place ? getPlace(q.place.code, q.place.label) : null;
  if (q.place && !pl) throw bad('Scegli il luogo di nascita dall’elenco.');
  p.birth_code = pl?.code ?? ''; p.birth_place = pl?.label ?? '';
  p.address = text(one(q.address), 120, ''); p.city = text(one(q.city), 80, '');
  p.cap = text(q.cap, 12, ''); p.prov = text(q.prov, 2, '').toUpperCase();
  if (p.prov && !/^[A-Z]{2}$/.test(p.prov)) throw bad('Per la provincia servono due lettere, per esempio BG.');
  p.email = CF.mail(text(q.email, 120, ''));
  if (p.email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>.]{2,}$/.test(p.email)) throw bad('Indirizzo email non valido.');
  // Obbligatorio per chi si inserisce o si modifica; le schede più vecchie possono non averlo.
  text(q.phone, 25, 'Scrivi il telefono.'); p.phone = phone(q.phone);
  // Vuoto = da calcolare. Scritto a mano = quello della tessera, che in caso di omocodia è diverso.
  p.cf = CF.clean(q.cf) || CF.compute({ ...p, code: p.birth_code });
  if (p.cf && !CF.valid(p.cf)) throw bad('Il codice fiscale non è valido: ricontrolla lettere e numeri.');
  p.search = CF.searchText(p);
  return p;
}
async function sameCf(c, p, id = 0) {
  const x = p.cf && (await c.query('SELECT surname, name FROM people WHERE cf = $1 AND id <> $2', [p.cf, id])).rows[0];
  if (x) throw new Fail(409, `Questo codice fiscale è già di ${x.surname} ${x.name}.`);
}
/** Una richiesta alla volta per lo stesso indirizzo: due schede salvate insieme non possono averlo entrambe. */
const lockMail = (c, email) => c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['email ' + email.toLowerCase()]);
/** L'email è di una persona sola, perché è il nome utente di chi si registra. Schede vecchie con la stessa email restano finché qualcuno non la cambia: per questo non c'è un indice unico. */
async function sameMail(c, p, id = 0) {
  if (!p.email) return;
  await lockMail(c, p.email);
  const x = (await c.query('SELECT surname, name FROM people WHERE lower(email) = lower($1) AND id <> $2 ORDER BY id LIMIT 1', [p.email, id])).rows[0];
  if (x) throw new Fail(409, `Questa email è già di ${x.surname} ${x.name}: ogni persona deve avere la sua.`);
}
async function lockPerson(c, id, rev) {
  const p = (await c.query('SELECT id, rev, surname, name, phone, email FROM people WHERE id = $1 FOR UPDATE', [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
  if (!p) throw new Fail(404, 'Persona non trovata.');
  if (p.rev !== rev) throw new Fail(409, 'Qualcun altro ha appena modificato questa persona. Chiudi e riaprila.');
  return p;
}
/** Un numero che esiste come formato, italiano o estero con prefisso, scritto sempre allo stesso modo. Che sia di chi lo scrive non si verifica. */
function realPhone(v) {
  const n = parsePhoneNumberFromString(v, 'IT');
  if (!n?.isValid()) throw bad('Il numero di telefono non è corretto: ricontrolla le cifre. Se è estero, scrivilo con il prefisso, per esempio +41.');
  return n.countryCallingCode === '39' ? n.formatNational() : n.formatInternational();
}
/** I dati che un giocatore scrive da solo: gli stessi obbligatori per una tessera. */
function readOwn(q) {
  // Il codice fiscale è sempre quello calcolato dai dati.
  const { cf, ...form } = q;
  if (typeof q.phone === 'string' && q.phone.trim()) form.phone = realPhone(text(q.phone, 25, ''));
  const p = readPerson(form);
  if (!p.sex) throw bad('Scegli il sesso: serve per il codice fiscale.');
  const miss = R.missingData({ ...p, place: p.birth_code }).map(x => x[1]);
  if (miss.length) throw bad(`Manca ancora: ${miss.join(', ')}.`);
  return p;
}
/** Dati di chi si registra: ai suoi si aggiunge l'email, che è il nome utente. */
/** Sport che interessano a un giocatore, senza doppioni e sempre nello stesso ordine. Nessuno = tutti. */
function readLikes(v) {
  if (!Array.isArray(v) || v.some(k => !Object.hasOwn(R.SPORTS, k))) throw bad('Sport non valido.');
  return Object.keys(R.SPORTS).filter(k => v.includes(k));
}
function readSignup(q) {
  text(q.email, 80, 'Scrivi l’email.');
  const p = readOwn(q), login = p.email.toLowerCase();
  if (!LOGIN.test(login)) throw bad('Questo indirizzo email non si può usare come nome utente: scrivine un altro.');
  return { p, login, pass: password(q.password), likes: readLikes(q.sports ?? []) };
}
/** L'accesso con questa email: null se non c'è. Chi non ha ancora prenotato si può registrare di nuovo, per esempio se ha sbagliato i dati: la segreteria non lo vede e non può aiutarlo. */
async function sameLogin(db, login) {
  const u = (await db.query(`SELECT id, ${HIDDEN} AS hidden FROM users WHERE login = $1`, [login])).rows[0];
  if (u && !u.hidden) throw new Fail(409, 'C’è già un accesso con questa email. Torna ad Accedi: se hai dimenticato la password puoi sceglierne una nuova.');
  return u;
}
/** Stesso nome e cognome, senza badare a maiuscole, accenti, spazi e ordine. */
function sameName(x, p) {
  const [s, n, a, b] = [x.surname, x.name, p.surname, p.name].map(v => CF.words(v).join(''));
  return s + n === a + b || s + n === b + a;
}
/**
 * La scheda che il circolo ha già di questa persona: x se è sicura, ask se bisogna chiedere all'utente se è la sua, doubt se deve pensarci la segreteria (other: l'email è nella scheda di un'altra persona). Conta l'email, già confermata con il codice:
 * codice fiscale, nome e telefono li può conoscere anche qualcun altro, quindi da soli non bastano a collegare. Senza una scheda con la sua email ne nasce una nuova, anche se è un doppione: lo sistema la segreteria, senza fermare chi prenota.
 */
async function findCard(db, p) {
  const login = p.email.toLowerCase();
  if (!login) return {}; // chi entra con un nome utente non ha un'email confermata
  const near = (await db.query(`SELECT *, EXISTS (SELECT 1 FROM users u WHERE u.person_id = people.id) AS taken FROM people
    WHERE cf = $1 OR lower(email) = $2 ORDER BY id FOR UPDATE`, [p.cf, login])).rows;
  const [x, ...more] = near.filter(y => y.email.toLowerCase() === login);
  if (!x) return {};
  // Con un altro codice fiscale è un'altra persona che usa la stessa email. Gli altri dati diversi li corregge l'utente.
  if (x.cf && x.cf !== p.cf && !CF.matches(x.cf, p.cf)) return { doubt: true, other: true };
  if (more.length || x.taken || near.some(y => y !== x && y.cf === p.cf)) return { doubt: true };
  // Il codice fiscale manca, come per quasi tutti i frequentatori: con un altro nome può essere un'altra persona, o la stessa scritta in modo diverso.
  return x.cf || sameName(x, p) ? { x } : { ask: x };
}
/** Scrive nella scheda x i dati dell'utente: dove sono diversi valgono i suoi. Quello che in p è vuoto resta com'era. */
async function takeData(c, me, x, p) {
  const now = Object.fromEntries(Object.entries(p).filter(([, v]) => v));
  if (x.cf && now.cf && CF.matches(x.cf, now.cf)) now.cf = x.cf; // quello della tessera, che in caso di omocodia non è quello calcolato
  now.search = CF.searchText({ ...x, ...now });
  const row = (await c.query(`UPDATE people SET ${Object.keys(now).map((k, i) => `${k} = $${i + 2}`)}, rev = rev + 1 WHERE id = $1 RETURNING *`, [x.id, ...Object.values(now)])).rows[0];
  await updateBookings(c, me, x, row);
  return row;
}
/**
 * Alla prima prenotazione i dati di chi si è registrato passano al circolo: nasce la sua scheda, o si aggiorna quella che c'è già.
 * share = ha letto l'avviso sulla condivisione dei dati; mine = ha risposto che la scheda con la sua email è sua (true) o di un altro (false). Restituisce il codice della scheda.
 */
async function joinClub(c, me, share, mine) {
  const u = (await c.query('SELECT person_id, profile AS p FROM users WHERE id = $1 FOR UPDATE', [me.id])).rows[0], { p } = u; // riletto: due prenotazioni insieme non creano due schede
  if (!p && u.person_id) return u.person_id;
  // Un accesso creato dalla segreteria, o rimasto senza la sua scheda: anche lui dà i suoi dati al circolo prima di prenotare.
  if (!p) throw Object.assign(new Fail(409, 'Prima di prenotare compila i tuoi dati.'), { data: { need: true } });
  if (share !== true) throw new Fail(409, 'Ricarica la pagina: prima di confermare va letto l’avviso sui tuoi dati.');
  // Chi si è registrato prima di questa regola può averli scritti in un altro modo.
  Object.assign(p, { surname: CF.properName(p.surname), name: CF.properName(p.name), phone: CF.tel(p.phone), email: CF.mail(p.email) }); p.search = CF.searchText(p);
  const own = { ...p }; // la copia che resta a TheClub, prima di togliere ciò che il circolo non può avere due volte
  await c.query(`SELECT pg_advisory_xact_lock(hashtext('register'))`);
  await lockMail(c, p.email);
  let x, row;
  if (u.person_id) {
    // Collegata già alla registrazione, o dalla segreteria: ciò che è di un'altra scheda non si aggiunge.
    x = (await c.query('SELECT * FROM people WHERE id = $1 FOR UPDATE', [u.person_id])).rows[0];
    const used = async (k, v) => v && (await c.query(`SELECT 1 FROM people WHERE lower(${k}) = lower($1) AND id <> $2`, [v, x.id])).rows.length;
    for (const k of ['cf', 'email']) if (await used(k, p[k])) p[k] = '';
  } else {
    const r = await findCard(c, p);
    // La domanda non dice il nome scritto nella scheda.
    if (r.ask && typeof mine !== 'boolean') throw Object.assign(new Fail(409, 'In questo circolo c’è già una scheda con la tua email, ma con un nome diverso. Sei tu?'), { data: { ask: true } });
    if (r.doubt || r.ask && !mine) throw Object.assign(new Fail(409, r.other || r.ask ? 'Questa email è già usata in questo circolo per un’altra persona. Rivolgiti alla segreteria per sistemarla.'
      : 'Risulti già nell’anagrafica del circolo: chiedi alla segreteria di collegare il tuo accesso, poi potrai prenotare.'), { asked: true });
    x = r.x || r.ask;
  }
  if (x) row = await takeData(c, me, x, p);
  else {
    // Il codice fiscale è di una scheda sola: se è già in un'altra, la nuova nasce senza.
    if (p.cf && (await c.query('SELECT 1 FROM people WHERE cf = $1', [p.cf])).rows.length) { p.cf = ''; p.search = CF.searchText(p); }
    const ks = Object.keys(p); row = (await c.query(`INSERT INTO people (${ks}) VALUES (${ks.map((_, i) => '$' + (i + 1))}) RETURNING *`, Object.values(p))).rows[0];
  }
  await c.query('UPDATE users SET person_id = $2, phone = $3, profile = NULL, data = $4, asked = false WHERE id = $1', [me.id, row.id, row.phone, own]);
  await logPerson(c, me, x ? 'dati condivisi alla prima prenotazione' : 'persona inserita alla prima prenotazione', row.id);
  return row.id;
}
const CODE_MINUTES = 15, CODE_TRIES = 5;
/** what = a cosa serve il codice: quello di una registrazione non cambia una password, e viceversa. */
const codeHash = (what, login, code) => createHash('sha256').update(what + ' ' + login + ' ' + code).digest('hex');
/** Manda un codice nuovo all'indirizzo. Vale solo l'ultimo. */
async function mailCode(pool, mail, what, { login, to, name }) {
  const code = String(randomInt(1e6)).padStart(6, '0');
  await pool.query('DELETE FROM email_codes WHERE expires_at < now()');
  await pool.query(`INSERT INTO email_codes (email, hash, expires_at) VALUES ($1, $2, now() + interval '${CODE_MINUTES} minutes')
    ON CONFLICT (email) DO UPDATE SET hash = excluded.hash, tries = 0, expires_at = excluded.expires_at`, [login, codeHash(what, login, code)]);
  try {
    await mail({ to, from: 'TheClub', ...codeMail({ what, name, code, minutes: CODE_MINUTES }) });
  } catch (e) {
    console.error('Email non inviata:', e.message);
    throw new Fail(502, 'Non siamo riusciti a inviare il codice. Controlla l’indirizzo email e riprova tra poco.');
  }
}
async function checkCode(pool, what, login, code) {
  // Il tentativo si conta prima del confronto, così le richieste in parallelo non aggirano il limite.
  const sent = (await pool.query(`UPDATE email_codes SET tries = tries + 1 WHERE email = $1 AND expires_at > now() AND tries < ${CODE_TRIES} RETURNING hash`, [login])).rows[0];
  if (!sent) throw new Fail(409, 'Il codice è scaduto o è stato sbagliato troppe volte: fattene inviare un altro.');
  if (!timingSafeEqual(Buffer.from(sent.hash, 'hex'), Buffer.from(codeHash(what, login, String(code ?? '').replace(/\s/g, '')), 'hex'))) throw bad('Il codice non è corretto.');
}
/** Primo passo della registrazione: controlla i dati e manda un codice all'email. Dei dati non si conserva nulla. limit = controllo sugli invii allo stesso indirizzo. */
export async function sendCode(pool, mail, q, limit) {
  if (!mail) throw new Fail(503, 'La registrazione online non è ancora attiva: chiedi l’accesso alla segreteria.');
  const { p, login } = readSignup(q);
  await sameLogin(pool, login);
  limit(login);
  await mailCode(pool, mail, 'registrazione', { login, to: p.email, name: p.name });
  return {};
}
/** Secondo passo: con il codice giusto nasce l'accesso, con i dati solo in TheClub. Se il circolo ha già la sua scheda si collega subito, per trovare tariffa e credito; i dati nuovi però aspettano la prima prenotazione. */
export async function register(pool, q) {
  const { p, login, pass: plain, likes } = readSignup(q);
  await checkCode(pool, 'registrazione', login, q.code);
  const pass = await A.hash(plain);
  return tx(pool, async c => {
    // Una registrazione alla volta: due invii insieme non prendono la stessa scheda.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('register'))`);
    await lockMail(c, login);
    const again = await sameLogin(c, login), { x } = await findCard(c, p);
    if (again) await c.query('DELETE FROM sessions WHERE user_id = $1', [again.id]);
    const u = (await c.query(`INSERT INTO users (login, name, phone, role, person_id, profile, data, pass, sports, must_change) VALUES ($1,$2,$3,'giocatore',$4,$5,$5,$6,$7,false)
      ON CONFLICT (login) DO UPDATE SET name = excluded.name, phone = excluded.phone, person_id = excluded.person_id, profile = excluded.profile, data = excluded.data, pass = excluded.pass, sports = excluded.sports, must_change = false, active = true WHERE users.id = ${again?.id ?? 0} RETURNING *`,
      [login, `${p.name} ${p.surname}`.slice(0, 60), x ? x.phone : p.phone, x?.id ?? null, p, pass, likes])).rows[0];
    if (!u) throw new Fail(409, 'C’è già un accesso con questa email.');
    await c.query('DELETE FROM email_codes WHERE email = $1', [login]);
    if (x) await logPerson(c, u, 'persona già in anagrafica, registrata da sola', x.id);
    return { user: u, cookie: await A.openSession(c, u.id) };
  });
}
/** L'email di chi ha dimenticato la password: vale per tutti i ruoli, se è anche il nome utente. */
function readMail(q) {
  const login = text(q.email, 80, 'Scrivi l’email.').toLowerCase();
  if (!login.includes('@')) throw bad('Scrivi l’email. Se entri con un nome utente, una nuova password la può dare solo il circolo.');
  return login;
}
/** Password dimenticata, primo passo: manda un codice. Se l'accesso non c'è la risposta è la stessa, per non rivelare chi è iscritto. */
export async function forgot(pool, mail, q, limit) {
  if (!mail) throw new Fail(503, 'Il recupero via email non è ancora attivo: chiedi una nuova password alla segreteria.');
  const login = readMail(q);
  limit(login);
  const u = (await pool.query('SELECT name FROM users WHERE login = $1 AND active', [login])).rows[0];
  if (u) await mailCode(pool, mail, 'password', { login, to: login, name: u.name });
  return {};
}
/** Secondo passo: con il codice giusto vale la password nuova, e chi era entrato con quella vecchia deve rifarlo. */
export async function recover(pool, q) {
  const login = readMail(q), plain = password(q.password);
  await checkCode(pool, 'password', login, q.code);
  const pass = await A.hash(plain);
  return tx(pool, async c => {
    const u = (await c.query('UPDATE users SET pass = $2, must_change = false WHERE login = $1 AND active RETURNING *', [login, pass])).rows[0];
    if (!u) throw new Fail(409, 'Questo accesso non è più attivo: chiedi alla segreteria.');
    await c.query('DELETE FROM sessions WHERE user_id = $1', [u.id]);
    await c.query('DELETE FROM email_codes WHERE email = $1', [login]);
    return { user: u, cookie: await A.openSession(c, u.id) };
  });
}
export const places = q => ({ places: findPlaces(text(q.q, 80, ''), CF.isBirth(q.birth, R.today()) ? q.birth : '') });
/** Nome e telefono corretti nella scheda valgono anche per le prenotazioni da oggi in poi; quelle passate restano com'erano. */
async function updateBookings(c, me, old, row) {
  const was = fullName(old), now = fullName(row);
  if (was === now && old.phone === row.phone) return;
  const same = v => CF.tel(v) === CF.tel(old.phone); // lo stesso numero può essere stato scritto con gli spazi
  const op = randomUUID(), bs = (await c.query(`SELECT ${COLS} FROM bookings WHERE (person_id = $1 OR pl @> $3) AND date >= $2 AND st = 'ok' ORDER BY id FOR UPDATE`, [old.id, R.today(), JSON.stringify([{ p: old.id }])])).rows;
  for (const b of bs) {
    const his = b.person === old.id, pl = b.pl.map((x, i) => (i ? x.p === old.id : his) ? { ...x, n: now } : x);
    await change(c, op, me, 'scheda aggiornata', b, his ? { name: now, phone: same(b.phone) ? row.phone : b.phone, pl } : b.type === 'lezione' ? { name: lessonName(pl, b.name), pl } : { pl });
  }
}
/** Modifica una scheda; q contiene tutti i dati e la revisione vista da chi scrive. */
async function savePerson(c, me, id, q) {
  const old = await lockPerson(c, id, q.rev), p = readPerson(q);
  await sameCf(c, p, old.id);
  if (p.email.toLowerCase() !== old.email.toLowerCase()) await sameMail(c, p, old.id);
  const row = (await c.query(`UPDATE people SET ${Object.keys(p).map((k, i) => `${k} = $${i + 2}`)}, rev = rev + 1 WHERE id = $1 RETURNING ${PERSON}`, [old.id, ...Object.values(p)])).rows[0];
  await updateBookings(c, me, old, row);
  await logPerson(c, me, 'persona modificata', row.id);
  return row;
}
// ---------- unione di due schede della stessa persona ----------
/** Dove è indicata una persona, oltre a users e bookings: unendo due schede passa tutto a quella che resta. */
export const OWNED = ['memberships', 'sales', 'credit_moves', 'enrolments', 'course_enrolments'];
/** Ciò che unendo due schede si sceglie dall'una o dall'altra, con le sue colonne in people. */
const MERGE = { name: ['surname', 'name'], sex: ['sex'], birth: ['birth'], place: ['birth_code', 'birth_place'], cf: ['cf'], phone: ['phone'], email: ['email'], address: ['address', 'cap', 'city', 'prov'] };
/** Le due schede, nell'ordine chiesto. */
async function readPair(c, id, other, lock = '') {
  const ids = [int(+id, 1, 2 ** 31 - 1, 'Codice'), int(other, 1, 2 ** 31 - 1, 'Persona')];
  if (ids[0] === ids[1]) throw bad('Scegli un’altra scheda: questa è la stessa.');
  if (lock) await c.query('SELECT id FROM people WHERE id = ANY ($1) ORDER BY id FOR UPDATE', [ids]);
  const rows = (await c.query(`SELECT ${PERSON}, (SELECT login FROM users u WHERE u.person_id = people.id) AS login,
    (SELECT count(*) FROM bookings b WHERE b.st <> 'annullata' AND (b.person_id = people.id OR b.pl @> jsonb_build_array(jsonb_build_object('p', people.id)))) AS games FROM people WHERE id = ANY ($1)`, [ids])).rows;
  const pair = ids.map(i => rows.find(r => r.id === i));
  if (pair.includes(undefined)) throw new Fail(404, 'Una delle due schede non c’è più.');
  return pair;
}
/** Perché le due schede non si possono unire, oppure ''. Solo tra frequentatori: nessuna delle due con una tessera valida oggi o più avanti. */
async function mergeProblem(c, [a, b]) {
  const m = [a, b].find(p => p.card_last);
  if (m) return `${fullName(m)} ha una tessera fino al ${itD(m.card_last)}: si possono unire solo le schede di due frequentatori.`;
  const one = async (sql, ...v) => (await c.query(sql, [a.id, b.id, ...v])).rows[0];
  const g = await one(`SELECT date, start_min AS start FROM bookings WHERE date >= $3 AND st IN ('ok','assente') AND (person_id = $1 OR pl @> $4) AND (person_id = $2 OR pl @> $5) ORDER BY date, start_min LIMIT 1`,
    R.today(), JSON.stringify([{ p: a.id }]), JSON.stringify([{ p: b.id }]));
  if (g) return `Sono tutti e due nella prenotazione del ${itD(g.date)} alle ${R.hm(g.start)}. Se sono la stessa persona, prima togli uno dei due nomi.`;
  const e = await one(`SELECT k.name FROM enrolments x JOIN enrolments y ON y.activity_id = x.activity_id AND y.person_id = $2 AND y.st = 'ok' JOIN activities k ON k.id = x.activity_id WHERE x.person_id = $1 AND x.st = 'ok' LIMIT 1`)
    ?? await one(`SELECT k.name FROM course_enrolments x JOIN course_enrolments y ON y.course_id = x.course_id AND y.person_id = $2 AND y.st = 'ok' AND y.start_date <= x.end_date AND y.end_date >= x.start_date JOIN courses k ON k.id = x.course_id WHERE x.person_id = $1 AND x.st = 'ok' LIMIT 1`);
  if (e) return `Sono iscritti tutti e due a “${e.name}”: prima annulla una delle due iscrizioni.`;
  const t = await one(`SELECT 1 FROM memberships x JOIN memberships y ON y.person_id = $2 AND y.st = 'ok' AND y.start_date <= x.end_date AND y.end_date >= x.start_date WHERE x.person_id = $1 AND x.st = 'ok' LIMIT 1`);
  return t ? 'In passato hanno avuto tutti e due una tessera nello stesso periodo: non si possono unire.' : '';
}
/** Resta la scheda a, che prende tutto ciò che è di b. q.take = i dati da prendere da b; quelli che ad a mancano arrivano comunque. q.login = quale accesso resta, se ce l'hanno entrambe. */
async function mergePeople(c, me, id, q) {
  const [a, b] = await readPair(c, id, q.other, 'FOR UPDATE');
  if (a.rev !== q.rev || b.rev !== q.other_rev) throw new Fail(409, 'Qualcun altro ha appena modificato una delle due schede. Chiudi e ricomincia.');
  const no = await mergeProblem(c, [a, b]); if (no) throw new Fail(409, no);
  if (!Array.isArray(q.take)) throw bad('Dati da tenere non validi.');
  for (const k of q.take) pick(k, Object.keys(MERGE), 'Dato da tenere');
  const p = {};
  for (const [k, cols] of Object.entries(MERGE)) {
    const from = cols.some(x => b[x]) && (q.take.includes(k) || !cols.some(x => a[x])) ? b : a;
    for (const x of cols) p[x] = from[x];
  }
  p.search = CF.searchText(p);
  // Nomi e telefono sulle prenotazioni da oggi in poi; poi tutte, anche quelle passate, passano alla scheda che resta.
  for (const x of [a, b]) await updateBookings(c, me, x, p);
  const op = randomUUID();
  for (const x of (await c.query(`SELECT ${COLS} FROM bookings WHERE person_id = $1 OR pl @> $2 ORDER BY id FOR UPDATE`, [b.id, JSON.stringify([{ p: b.id }])])).rows)
    await change(c, op, me, 'schede unite', x, { person: x.person === b.id ? a.id : x.person, pl: x.pl.map(y => y.p === b.id ? { ...y, p: a.id } : y) });
  for (const t of OWNED) await c.query(`UPDATE ${t} SET person_id = $1 WHERE person_id = $2`, [a.id, b.id]);
  // Una persona ha un accesso solo: l'altro si disattiva, e le sue prenotazioni passano a quello che resta, che così le vede e le può disdire.
  const us = (await c.query('SELECT id, person_id AS person, login FROM users WHERE person_id = ANY ($1) ORDER BY id FOR UPDATE', [[a.id, b.id]])).rows;
  if (us.length > 1) {
    const keep = us.find(u => u.login === q.login), drop = us.find(u => u !== keep);
    if (!keep) throw bad('Scegli quale accesso tenere.');
    await c.query('UPDATE users SET person_id = NULL, profile = NULL, active = false WHERE id = $1', [drop.id]);
    await c.query('DELETE FROM sessions WHERE user_id = $1', [drop.id]);
    await c.query('UPDATE bookings SET user_id = $1 WHERE user_id = $2', [keep.id, drop.id]);
  }
  await c.query('UPDATE users SET person_id = $1 WHERE person_id = $2', [a.id, b.id]);
  await c.query('DELETE FROM people WHERE id = $1', [b.id]); // prima della modifica: il codice fiscale è di una scheda sola
  const row = (await c.query(`UPDATE people SET ${Object.keys(p).map((k, i) => `${k} = $${i + 2}`)}, rev = rev + 1 WHERE id = $1 RETURNING ${PERSON}`, [a.id, ...Object.values(p)])).rows[0];
  await c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [op, me.id, 'schede unite', { person: a.id, merged: b.id }]);
  return row;
}
/**
 * I dati di un giocatore. Finché non passano al circolo sono solo in TheClub (own), e li cambia tutti lui; poi sono quelli della sua scheda.
 * Un accesso senza dati né scheda, per esempio creato dalla segreteria o rimasto dopo aver eliminato la scheda, li può scrivere da zero.
 */
async function myData(db, me, lock = '') {
  const u = (await db.query(`SELECT person_id, profile, phone FROM users WHERE id = $1 ${lock}`, [me.id])).rows[0];
  if (u.profile) return { ...u.profile, own: true };
  const r = u.person_id && (await db.query(`SELECT ${PERSON} FROM people WHERE id = $1`, [u.person_id])).rows[0];
  // L'email è il nome utente: un'altra non sarebbe confermata.
  return r || { surname: '', name: '', sex: '', birth: '', birth_code: '', birth_place: '', cf: '', address: '', cap: '', city: '', prov: '', phone: u.phone, email: me.login.includes('@') ? me.login : '', own: true };
}
/** L'accesso di questa persona sta per restare senza scheda: i dati che ha dato a TheClub tornano da condividere, così alla prossima prenotazione rilegge l'avviso ma non li riscrive. Il circolo continua a vedere l'accesso (asked). */
const giveBack = (c, person) => c.query('UPDATE users SET profile = data, asked = true WHERE person_id = $1 AND profile IS NULL AND data IS NOT NULL', [person]);
/** Ciò che un giocatore vede della propria scheda. */
const mine = r => { const { surname, name, birth, birth_place, cf, email, phone, address, cap, city, prov, rev = 0 } = r; return { surname, name, birth, birth_place, cf, email, phone, address, cap, city, prov, rev, ...r.own && { own: true, sex: r.sex, place: person(r).place } }; };
/** Parole cercate, da confrontare con people.search. */
function likes(q) {
  const ws = text(q, 120, '').split(/\s+/).filter(Boolean).slice(0, 8);
  // Un numero di telefono si trova anche scritto con spazi o trattini.
  const digits = CF.tel(ws.join('')).replace(/^\+/, ''), keys = /^\d{5,}$/.test(digits) ? [digits] : ws.flatMap(w => w.includes('@') ? [w.toUpperCase()] : CF.words(w));
  return keys.map(k => '%' + k.replace(/[\\%_]/g, '\\$&') + '%');
}
/** Nel registro resta chi ha fatto cosa, non i dati personali: così eliminare una persona li elimina davvero. */
const logPerson = (c, me, action, id) => c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [randomUUID(), me.id, action, { person: id }]);

// ---------- articoli in vendita ----------
const readArticle = q => ({ name: text(typeof q.name === 'string' ? q.name.replace(/\s+/g, ' ') : '', 40, 'Scrivi il nome dell’articolo.'), price: int(q.price, 1, 1e6, 'Prezzo') });
const logArticle = (c, me, action, before, after) => c.query('INSERT INTO audit (op, user_id, action, before, after) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), me.id, action, before && { article: before }, after && { article: after }]);
/** Aggiunge ad art gli articoli richiesti, con nome e prezzo di adesso. Restituisce cosa è stato venduto, per il registro. */
async function addItems(c, items, art) {
  const sold = [];
  if (!Array.isArray(items) || !items.length || items.length > 100) throw bad('Scegli almeno un articolo.');
  for (const it of items) {
    const n = int(it?.q, 1, 99, 'Numero di articoli'), x = (await c.query('SELECT * FROM articles WHERE id = $1 FOR SHARE', [int(it.id, 1, 2 ** 31 - 1, 'Articolo')])).rows[0];
    // Chi ha visto un altro prezzo deve ricontrollare prima di addebitare.
    if (!x || x.price !== it.price) throw new Fail(409, 'L’elenco degli articoli è appena cambiato: ricontrolla e riprova.');
    const same = art.find(y => y.a === x.id && y.n === x.name && y.c === x.price);
    if (same) same.q += n; else art.push({ a: x.id, n: x.name, c: x.price, q: n });
    sold.push(`${n} ${x.name}`);
  }
  return sold.join(', ');
}

// ---------- scontrini ----------
/** Incassi dell'azienda fiscale non ancora su uno scontrino. */
const TODO = "company = 'fiscale' AND fisc AND receipt_id IS NULL";
/** Per una vendita o una ricarica: quanto resta da mettere su uno scontrino, e quello già fatto. */
const DOC = (col, id) => `(SELECT coalesce(sum(amount), 0) FROM payments y WHERE y.${col} = ${id} AND ${TODO}) AS todo,
  (SELECT jsonb_build_object('id', r.id, 'z', r.z, 'n', r.n, 'st', r.st) FROM receipts r WHERE r.${col} = ${id} AND r.st <> 'annullato' ORDER BY r.id DESC LIMIT 1) AS doc`;
const RECEIPT = 'r.id, r.booking_id AS booking, r.sale_id AS sale, r.credit_id AS credit, r.enrolment_id AS enrol, r.lines, r.total, r.card, r.st, r.serial, r.z, r.n, r.date, r.at';
const logDoc = (c, me, action, r) => c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [randomUUID(), me.id, action, { receipt: r.id }]);
async function lockDoc(c, id, ...st) {
  const r = (await c.query(`SELECT ${RECEIPT} FROM receipts r WHERE id = $1 FOR UPDATE`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
  if (!r) throw new Fail(404, 'Scontrino non trovato.');
  if (!st.includes(r.st)) throw new Fail(409, 'Qualcun altro ha appena aggiornato questo scontrino. Controlla e riprova.');
  return r;
}
/** Voci di una prenotazione per i posti indicati: sum = quanto va sullo scontrino per ognuno. Prima la quota, poi gli articoli, come negli incassi. */
async function seatLines(c, cfg, b, sums) {
  const les = b.type === 'lezione', out = [], done = (await c.query("SELECT lines FROM receipts WHERE booking_id = $1 AND st <> 'annullato'", [b.id])).rows.flatMap(r => r.lines);
  for (const [i, sum] of sums) {
    const net = (await c.query("SELECT sum(amount) AS n FROM payments WHERE booking_id = $1 AND player = $2 AND company = 'fiscale'", [b.id, i])).rows[0].n, seat = b.pl[i];
    const had = done.filter(l => l.i === i && l.k === 'articoli').reduce((s, l) => s + l.c * l.q, 0), art = Math.max(0, Math.min(sum, Math.min(net, R.artPaid(b, i)) - had));
    const day = `${b.date.slice(8)}/${b.date.slice(5, 7)}`;
    if (sum > art) out.push({ i, k: les ? 'lezioni' : 'campo', t: `${les ? 'Lezione' : 'Quota campo'} ${R.SPORTS[b.sport].n.toLowerCase()} ${day} ${R.hm(b.start)}`, q: 1, c: sum - art });
    if (art && !had && art === R.artSum(seat)) out.push(...seat.art.map(x => ({ i, k: 'articoli', t: x.n, q: x.q, c: x.c })));
    else if (art) out.push({ i, k: 'articoli', t: 'Articoli', q: 1, c: art });
  }
  return out;
}

// ---------- corsi ----------
const COURSE = 'k.id, k.name, k.sport, k.start_date AS start, k.end_date AS "end", k.freqs, k.lengths, k.active';
const readCourse = q => { const r = R.checkCourse(q); if (r.error) throw bad(r.error); const c = r.course; return [c.name, c.sport, c.start, c.end, c.freqs, JSON.stringify(c.lengths), c.active]; };
const logCourse = (c, me, action, before, after) => c.query('INSERT INTO audit (op, user_id, action, before, after) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), me.id, action, before && { course: before }, after && { course: after }]);
/** Una rata r: quanto è pagato in tutto e quanto di questo con il credito. */
const RATE_CREDIT = '(SELECT coalesce(-sum(amount), 0)::int FROM credit_moves m WHERE m.rate_id = r.id)';
const RATE_PAID = `((SELECT coalesce(sum(amount), 0)::int FROM payments y WHERE y.rate_id = r.id) + ${RATE_CREDIT})`;
/** Iscritti (n), quanto è stato incassato (cash, anche da chi si è ritirato), quanto manca (due) e quanto di questo è scaduto (late). ever = ha mai avuto iscrizioni. */
const COURSES = `SELECT ${COURSE}, t.* FROM courses k LEFT JOIN LATERAL (SELECT count(DISTINCT e.id) FILTER (WHERE e.st = 'ok') AS n, count(e.id) > 0 AS ever, coalesce(sum(p.paid), 0)::int AS cash,
  coalesce(sum(r.amount - p.paid) FILTER (WHERE e.st = 'ok'), 0)::int AS due, coalesce(sum(r.amount - p.paid) FILTER (WHERE e.st = 'ok' AND r.due < ${TODAY}), 0)::int AS late
  FROM course_enrolments e LEFT JOIN course_rates r ON r.enrolment_id = e.id LEFT JOIN LATERAL (SELECT ${RATE_PAID} AS paid) p ON true WHERE e.course_id = k.id) t ON true`;
/** Iscrizioni con le loro rate, in ordine: rates = [{id, due, c, paid, credit}]. */
const PUPILS = `SELECT e.id, e.course_id AS course, k.name AS title, e.person_id AS person, e.name, e.start_date AS start, e.end_date AS "end", e.freq, e.st, e.created_at AS at,
  people.surname || ' ' || people.name AS who, people.phone, ${cardUntil(`${TODAY} BETWEEN start_date AND end_date`)} AS card,
  (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'due', r.due, 'c', r.amount, 'paid', ${RATE_PAID}, 'credit', ${RATE_CREDIT}) ORDER BY r.id) FROM course_rates r WHERE r.enrolment_id = e.id) AS rates
  FROM course_enrolments e JOIN courses k ON k.id = e.course_id LEFT JOIN people ON people.id = e.person_id`;
const pupil = async (c, id) => {
  const e = (await c.query(`${PUPILS} WHERE e.id = $1`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
  if (!e) throw new Fail(404, 'Iscrizione non trovata.');
  return e;
};
/** Come lockEnrol: due incassi insieme non possono contare due volte. */
async function lockPupil(c, id) {
  await c.query('SELECT 1 FROM course_enrolments WHERE id = $1 FOR UPDATE', [int(+id, 1, 2 ** 31 - 1, 'Codice')]);
  const e = await pupil(c, id);
  if (e.st !== 'ok') throw new Fail(409, 'Questa iscrizione è già stata annullata.');
  return e;
}
const logPupil = (c, me, action, e) => c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [randomUUID(), me.id, action, { course: e.course, enrolment: e.id, person: e.person }]);
/** Incassa ciò che manca delle rate indicate, sempre per l'azienda dei soci. Con il credito si paga fin dove basta. */
async function payRates(c, me, e, rates, credit) {
  let purse = credit && e.person ? (await lockPurse(c, [e.person]))[e.person] ?? 0 : 0;
  if (credit && purse <= 0) throw new Fail(409, 'Sul conto non c’è credito da usare per questo corso.');
  for (const r of rates) {
    const n = credit ? Math.min(purse, r.c - r.paid) : r.c - r.paid;
    if (n <= 0) continue;
    if (credit) { await moveCredit(c, me, e.person, -n, { rate: r.id }); purse -= n; }
    else await c.query("INSERT INTO payments (rate_id, amount, user_id, company) VALUES ($1,$2,$3,'soci')", [r.id, n, me.id]);
  }
}
/** Restituisce le rate indicate com'erano state pagate. lost = credito che non torna a nessuno, perché la persona è stata eliminata. */
async function refundRates(c, me, e, rates) {
  let back = 0, credit = 0;
  for (const r of rates) {
    const cash = r.paid - r.credit; back += cash; credit += r.credit;
    if (r.credit) await moveCredit(c, me, e.person, r.credit, { rate: r.id });
    if (cash) await c.query("INSERT INTO payments (rate_id, amount, user_id, company) VALUES ($1,$2,$3,'soci')", [r.id, -cash, me.id]);
  }
  return { back, credit, lost: e.person ? 0 : credit };
}

// ---------- attività sociali ----------
const ACTIVITY = 'a.id, a.name, a.start_date AS start, a.end_date AS "end", a.price, a.members, a.active';
/** Quanto è stato pagato con il credito per l'iscrizione e. */
const ENROL_CREDIT = '(SELECT coalesce(-sum(amount), 0) FROM credit_moves k WHERE k.enrolment_id = e.id)';
const ENROL_PAID = `((SELECT coalesce(sum(amount), 0) FROM payments y WHERE y.enrolment_id = e.id) + ${ENROL_CREDIT})`;
/** Con quanti sono iscritti (n), quanto hanno pagato in tutto (cash) e quanto manca (due). */
const ACTIVITIES = `SELECT ${ACTIVITY}, count(e.id) AS n, coalesce(sum(y.paid), 0)::int AS cash, coalesce(sum(e.price - y.paid), 0)::int AS due FROM activities a
  LEFT JOIN enrolments e ON e.activity_id = a.id AND e.st = 'ok' LEFT JOIN LATERAL (SELECT ${ENROL_PAID} AS paid) y ON true`;
const ENROL = `e.id, e.activity_id AS activity, e.person_id AS person, e.price, e.st, e.created_at AS at, ${ENROL_PAID} AS paid, ${ENROL_CREDIT} AS credit, ${DOC('enrolment_id', 'e.id')}`;
function readActivity(q) {
  const a = { name: text(oneLine(q.name), 60, 'Scrivi il nome dell’attività.'), start: q.start ? date(q.start) : null, end: q.end ? date(q.end) : null, price: int(q.price, 0, 1e6, 'Costo'), members: q.members === true, active: q.active !== false };
  if (a.end && !a.start) throw bad('Scegli anche la data di inizio.');
  if (a.end && a.end < a.start) throw bad('La data di fine deve essere dopo quella di inizio.');
  if (a.end === a.start) a.end = null;
  return a;
}
const logActivity = (c, me, action, before, after) => c.query('INSERT INTO audit (op, user_id, action, before, after) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), me.id, action, before && { activity: before }, after && { activity: after }]);
const logEnrol = (c, me, action, e) => c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [randomUUID(), me.id, action, { enrolment: e.id, activity: e.activity, person: e.person }]);
/** Blocca l'iscrizione e poi la legge: due incassi insieme non possono contare due volte. */
async function lockEnrol(c, id) {
  await c.query('SELECT 1 FROM enrolments WHERE id = $1 FOR UPDATE', [int(+id, 1, 2 ** 31 - 1, 'Codice')]);
  const e = (await c.query(`SELECT ${ENROL} FROM enrolments e WHERE e.id = $1`, [+id])).rows[0];
  if (!e) throw new Fail(404, 'Iscrizione non trovata.');
  if (e.st !== 'ok') throw new Fail(409, 'Questa iscrizione è già stata annullata.');
  return e;
}
/**
 * Incassa ciò che manca. In denaro, come le ricariche: azienda dei soci se chi paga è socio oggi, altrimenti fiscale.
 * Con il credito si paga fin dove basta: il resto rimane da pagare.
 */
async function payEnrol(c, me, e, credit) {
  const left = e.price - e.paid;
  if (credit) {
    const n = e.person ? Math.min(left, (await lockPurse(c, [e.person]))[e.person] ?? 0) : 0;
    if (n <= 0) throw new Fail(409, 'Sul conto non c’è credito da usare per questa iscrizione.');
    return moveCredit(c, me, e.person, -n, { enrol: e.id });
  }
  const company = R.catOn(await cardsOf(c, e.person), R.today()) === 'socio' ? 'soci' : 'fiscale';
  await c.query('INSERT INTO payments (enrolment_id, amount, user_id, company, fisc) VALUES ($1,$2,$3,$4,$5)', [e.id, left, me.id, company, company === 'fiscale' && (await config(c)).doc.on]);
}
/** Restituisce tutto: il credito sul conto, il denaro dall'azienda che l'aveva incassato. Dice quanto credito va perso perché la persona è stata eliminata. */
async function refundEnrol(c, me, e) {
  if (e.credit) await moveCredit(c, me, e.person, e.credit, { enrol: e.id });
  await c.query(`INSERT INTO payments (enrolment_id, amount, user_id, company, fisc)
    SELECT enrolment_id, -sum(amount), $2, company, fisc FROM payments WHERE enrolment_id = $1 GROUP BY enrolment_id, company, fisc HAVING sum(amount) <> 0`, [e.id, me.id]);
  return e.person ? 0 : e.credit;
}
const enrolNow = async (c, id) => (await c.query(`SELECT ${ENROL} FROM enrolments e WHERE e.id = $1`, [id])).rows[0];

// ---------- vendite del Proshop ----------
const SALE = `s.id, s.person_id AS person, s.items, s.total, s.company, s.st, s.at, (SELECT coalesce(-sum(amount), 0) FROM credit_moves k WHERE k.sale_id = s.id) AS credit, ${DOC('sale_id', 's.id')}`;
const paySale = (c, me, s, amount, fisc) => amount && c.query('INSERT INTO payments (sale_id, amount, user_id, company, fisc) VALUES ($1,$2,$3,$4,$5)', [s.id, amount, me.id, s.company, fisc]);
const logSale = (c, me, action, s) => c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [randomUUID(), me.id, action, { sale: s.id, person: s.person }]);

// ---------- conto crediti ----------
/** Il credito si carica solo a chi è socio oggi. Quello di chi non lo è più resta suo, e si può ancora spendere. */
async function onlyMember(c, person) {
  if (R.catOn(await cardsOf(c, person), R.today()) !== 'socio') throw new Fail(409, 'Il conto crediti è solo per i soci: questa persona oggi non ha una tessera valida.');
}
const CREDIT = `k.id, k.person_id AS person, k.kind, k.amount, k.paid, k.bonus, k.pct, k.note, k.company, k.at, k.booking_id AS booking, k.sale_id AS sale, k.enrolment_id AS enrol, k.rate_id AS rate, ${DOC('credit_id', 'k.id')}`;
/** Movimenti di tutti, con il saldo dopo ognuno: chi la usa aggiunge quali leggere e in che ordine. */
const MOVES = `SELECT k.*, p.surname || ' ' || p.name AS who, b.court, b.date, b.start_min AS start, a.name AS activity, (SELECT s.name FROM course_rates r JOIN course_enrolments x ON x.id = r.enrolment_id JOIN courses s ON s.id = x.course_id WHERE r.id = k.rate) AS course, count(*) OVER () AS n
  FROM (SELECT ${CREDIT}, sum(k.amount) OVER (PARTITION BY k.person_id ORDER BY k.id) AS balance FROM credit_moves k) k LEFT JOIN people p ON p.id = k.person LEFT JOIN bookings b ON b.id = k.booking LEFT JOIN enrolments e ON e.id = k.enrol LEFT JOIN activities a ON a.id = e.activity_id`;
/** Saldo delle persone indicate, che restano bloccate fino alla fine: due pagamenti insieme non possono spendere lo stesso credito. */
async function lockPurse(c, ids) {
  await c.query('SELECT id FROM people WHERE id = ANY ($1) ORDER BY id FOR UPDATE', [ids]);
  return purseOf(c, ids);
}
const purseOf = async (c, ids) => Object.fromEntries((await c.query('SELECT person_id AS id, sum(amount) AS n FROM credit_moves WHERE person_id = ANY ($1) GROUP BY 1', [ids])).rows.map(r => [r.id, r.n]));
/** Chi paga i posti indicati, se è in anagrafica. */
const payers = (b, seats) => seats.map(i => R.payer(b, i).person).filter(Boolean);
/** Movimento in uscita (amount negativo) o restituzione, per un posto di una prenotazione o una vendita del Proshop. */
const moveCredit = (c, me, person, amount, { booking = null, player = null, sale = null, enrol = null, rate = null }) => c.query(
  'INSERT INTO credit_moves (key, person_id, kind, amount, booking_id, player, sale_id, enrolment_id, rate_id, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
  [randomUUID(), person, amount < 0 ? 'uso' : 'storno', amount, booking, player, sale, enrol, rate, me.id]);
/** Rimette il credito speso per il posto i sul conto da cui era uscito, anche se il posto ha cambiato nome. Restituisce quanto va perso perché la persona è stata eliminata. */
async function creditBack(c, me, b, i, amount) {
  let lost = 0;
  for (const h of (await c.query('SELECT person_id AS person, -sum(amount) AS sum FROM credit_moves WHERE booking_id = $1 AND player = $2 GROUP BY 1 HAVING sum(amount) < 0 ORDER BY max(id) DESC', [b.id, i])).rows) {
    const n = Math.min(h.sum, amount);
    if (n) await moveCredit(c, me, h.person, n, { booking: b.id, player: i });
    if (!h.person) lost += n;
    amount -= n;
  }
  return lost;
}
const isKey = v => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);

const pdfName = s => s.normalize('NFD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase() + '.pdf';

// ---------- tessere ----------
const CARD = `m.id, m.person_id AS person, m.name, m.price, m.start_date AS start, m.end_date AS end, m.st`;
const itD = k => k.split('-').reverse().join('/');
const readType = q => ({ name: text(q.name, 40, 'Scrivi il nome della tessera.'), price: int(q.price, 0, 1e6, 'Costo'), expires: date(q.expires), active: q.active !== false });
const notPast = t => { if (t.expires < R.today()) throw bad('La scadenza è già passata.'); };
const logCard = (c, me, action, m) => c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [randomUUID(), me.id, action, { membership: m.id, person: m.person }]);
/** Le tessere sono sempre dell'azienda dei soci. */
const payCard = (c, me, m, amount) => amount && c.query("INSERT INTO payments (membership_id, amount, user_id, company) VALUES ($1,$2,$3,'soci')", [m.id, amount, me.id]);

/**
 * Impronta delle ultime modifiche: se non cambia, le pagine aperte non rileggono tutto il calendario ogni volta.
 * Guarda più righe, non solo l'ultima, perché due operazioni insieme possono concludersi in ordine inverso.
 */
const version = async db => (await db.query(`SELECT coalesce(md5(string_agg(id::text, ',')), '0') AS v FROM (SELECT id FROM audit ORDER BY id DESC LIMIT 50) t`)).rows[0].v;

// ---------- aziende ----------
const COMPANY = 'id, data, logo_v AS logo';
const companyId = v => pick(v, Object.keys(CO.COMPANIES), 'Codice dell’azienda');
const logCompany = (c, me, action, before, after) => c.query('INSERT INTO audit (op, user_id, action, before, after) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), me.id, action, before, after]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ---------- TheClub ----------
/** Solo chi gestisce TheClub (users.super). */
const SUPER = ['theclub'];
/** Le voci del registro scritte da joinClub, e prima ancora dalla registrazione: i dati dell'utente sono passati al circolo. Uguali nell'indice audit_shared. */
const SHARED = "('persona registrata da sola', 'dati condivisi alla prima prenotazione', 'persona inserita alla prima prenotazione')";
/** Chi ha un accesso da giocatore. Le persone inserite solo dal circolo non ci sono: sono dati suoi. */
const MEMBER = `SELECT u.id, u.login, u.active, u.created_at AS since, u.person_id AS person, u.profile IS NOT NULL AS own, (u.profile IS NOT NULL AND u.person_id IS NULL AND NOT u.asked) AS hidden,
  coalesce(u.data->>'surname' || ' ' || (u.data->>'name'), p.surname || ' ' || p.name, u.name) AS who, coalesce(u.data->>'phone', p.phone, u.phone) AS phone,
  u.data, (SELECT max(end_date) FROM memberships m WHERE m.person_id = p.id AND m.st = 'ok' AND ${TODAY} BETWEEN start_date AND end_date) AS card,
  (SELECT max(at) FROM audit a WHERE a.user_id = u.id AND a.action IN ${SHARED}) AS shared, count(*) OVER () AS n
  FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE u.role = 'giocatore'`;
/**
 * In quali circoli sono i dati di un utente, e come ci sono arrivati: passati = alla prima prenotazione; collegata = ha collegato la scheda il circolo;
 * trovata = il circolo ha già una scheda con la sua email, ma i dati scritti nella registrazione non sono ancora passati; tolta = passati, ma ora la scheda non c'è più; visto = il circolo vede solo l'accesso.
 */
function clubsOf(u, club) {
  const st = u.person ? u.own ? 'trovata' : u.shared ? 'passati' : 'collegata' : u.shared ? 'tolta' : u.hidden ? '' : 'visto';
  return st ? [{ ...club, st, at: ['passati', 'tolta'].includes(st) ? u.shared : null, card: u.card }] : [];
}
const member = (u, club) => ({ id: u.id, who: u.who, login: u.login, phone: u.phone, active: u.active, since: u.since, clubs: clubsOf(u, club) });
/** Il circolo di questa installazione. */
const thisClub = async db => (await db.query(`SELECT c.id, k.data->>'name' AS name FROM clubs c, config k ORDER BY c.id LIMIT 1`)).rows[0];
const CLUB = `SELECT c.id, c.sub_start AS start, c.sub_end AS "end", k.data AS cfg, (SELECT count(*) FROM people) AS people,
  (SELECT count(DISTINCT person_id) FROM memberships WHERE st = 'ok' AND ${TODAY} BETWEEN start_date AND end_date) AS members FROM clubs c, config k`;
/** Della configurazione serve solo ciò che si vede in TheClub. */
const club = ({ cfg, ...c }) => ({ ...c, name: cfg.name, addr: cfg.addr ?? '', city: cfg.city ?? '', photo: cfg.photo ?? null, courts: cfg.courts, about: cfg.about });
async function clubNow(db, id) {
  const c = (await db.query(`${CLUB} WHERE c.id = $1`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
  if (!c) throw new Fail(404, 'Circolo non trovato.');
  return club(c);
}

const STAFF = ['gestore', 'segreteria'], ALL = [...STAFF, 'giocatore'];

/** Ogni voce: [ruoli ammessi, funzione({pool, me, q, id})]. q = dati della richiesta. */
export const routes = {
  // --- segreteria ---
  'GET /api/state': [STAFF, async ({ pool, q }) => {
    const from = date(q.from), to = date(q.to);
    if (to < from || R.add(from, 62) < to) throw bad('Periodo non valido.');
    const v = await version(pool); // prima dei dati: una modifica arrivata nel mezzo si vede al giro dopo
    if (q.v === v) return { same: true };
    const [cfg, b, cash, names, shop, purse, used, coaches, todo, docs] = await Promise.all([config(pool),
      pool.query(`SELECT ${COLS} FROM bookings WHERE date BETWEEN $1 AND $2 ORDER BY date, start_min, id`, [from, to]),
      pool.query(`SELECT (at AT TIME ZONE '${R.TZ}')::date AS date, company, sum(amount) AS sum FROM payments
        WHERE (at AT TIME ZONE '${R.TZ}')::date BETWEEN $1 AND $2 GROUP BY 1, 2`, [from, to]),
      pool.query(`SELECT id, coalesce(data->>'name', '') AS name FROM companies`),
      pool.query(`SELECT (at AT TIME ZONE '${R.TZ}')::date AS date, sum(total) AS sum FROM sales
        WHERE st = 'ok' AND (at AT TIME ZONE '${R.TZ}')::date BETWEEN $1 AND $2 GROUP BY 1`, [from, to]),
      pool.query('SELECT person_id AS id, sum(amount) AS sum FROM credit_moves WHERE person_id IS NOT NULL GROUP BY 1 HAVING sum(amount) > 0'),
      pool.query(`SELECT (at AT TIME ZONE '${R.TZ}')::date AS date, -sum(amount) AS sum FROM credit_moves
        WHERE kind IN ('uso','storno') AND (at AT TIME ZONE '${R.TZ}')::date BETWEEN $1 AND $2 GROUP BY 1`, [from, to]),
      pool.query(`SELECT ${COACH} FROM coaches ORDER BY lower(surname), lower(name)`),
      pool.query(`SELECT booking_id AS b, player AS i, sum(amount) AS n FROM payments WHERE ${TODO} GROUP BY 1, 2, sale_id, credit_id, enrolment_id HAVING sum(amount) <> 0`),
      pool.query(`SELECT r.id, r.booking_id AS b, r.st, r.z, r.n, r.total, r.lines FROM receipts r LEFT JOIN bookings k ON k.id = r.booking_id
        WHERE r.st IN ('stampa','annullo') OR r.st = 'emesso' AND k.date BETWEEN $1 AND $2 ORDER BY r.id`, [from, to])]);
    const sums = {}; // per giorno e per azienda
    for (const r of cash.rows) (sums[r.date] ??= {})[r.company] = r.sum;
    // Le annullate servono solo se c'è ancora denaro da restituire, o articoli da incassare.
    return { v, cfg, docs: { todo: todo.rows, done: docs.rows.map(({ lines, ...r }) => ({ ...r, seats: [...new Set(lines.map(l => l.i))] })) }, coaches: coaches.rows, b: b.rows.filter(x => x.st !== 'annullata' || R.refund(x) || R.due(x)), cash: sums, shop: Object.fromEntries(shop.rows.map(r => [r.date, r.sum])),
      purse: Object.fromEntries(purse.rows.map(r => [r.id, r.sum])), used: Object.fromEntries(used.rows.map(r => [r.date, r.sum])), firms: Object.fromEntries(names.rows.map(r => [r.id, r.name])) };
  }],
  // --- bilancio: ricavi di un giorno per argomento e per azienda, al netto di ciò che è stato restituito ---
  'GET /api/balance': [STAFF, async ({ pool, q }) => {
    const d = date(q.date), rows = {};
    const add = (k, company, n) => { if (n) { rows[k] ??= {}; rows[k][company] = (rows[k][company] ?? 0) + n; } };
    for (const r of (await pool.query(`SELECT CASE WHEN y.membership_id IS NOT NULL THEN 'tessere' WHEN y.credit_id IS NOT NULL THEN 'ricariche' WHEN y.sale_id IS NOT NULL THEN 'articoli' WHEN y.enrolment_id IS NOT NULL THEN 'attivita' WHEN y.rate_id IS NOT NULL THEN 'corso-' || k.id
        WHEN b.type = 'lezione' THEN 'lezioni' ELSE b.sport END AS k, y.company, sum(y.amount - y.art) AS n, sum(y.art) AS art
      FROM payments y LEFT JOIN bookings b ON b.id = y.booking_id
        LEFT JOIN course_rates r ON r.id = y.rate_id LEFT JOIN course_enrolments e ON e.id = r.enrolment_id LEFT JOIN courses k ON k.id = e.course_id WHERE (y.at AT TIME ZONE '${R.TZ}')::date = $1 GROUP BY 1, 2`, [d])).rows) {
      add(r.k, r.company, r.n); add('articoli', r.company, r.art);
    }
    const ids = Object.keys(rows).filter(k => k.startsWith('corso-')).map(k => +k.slice(6));
    const courses = ids.length ? (await pool.query('SELECT id, name, sport FROM courses WHERE id = ANY ($1) ORDER BY lower(name), id', [ids])).rows : [];
    return { date: d, rows, courses };
  }],
  'POST /api/check': [STAFF, async ({ pool, q }) => {
    const cfg = await config(pool), d0 = date(q.date), old = q.id ? (await pool.query(`SELECT ${COLS} FROM bookings WHERE id = $1`, [int(q.id, 1, 2 ** 31 - 1, 'Codice')])).rows[0] : null;
    const f = readForm(cfg, q, [d0], old), x = await findClash(pool, { ...f, date: d0 }, q.id || 0);
    const why = shutWhy(cfg, { ...f, date: d0 }, old) || (x ? clashText(cfg, x) : '');
    if (f.type === 'lezione') {
      // Ciò che manca ancora non è un errore: si controlla solo quello già scelto.
      const b = { ...f, date: d0 }, one = async fn => { try { return { v: await fn() }; } catch (e) { if (e instanceof Fail) return { m: e.message }; throw e; } };
      const s = await one(() => lessonSeats(pool, cfg, b, seatIds(q), old)), k = q.coach ? await one(() => checkCoach(pool, q.coach, b, old)) : {};
      return { why: why || k.m || s.m || '', seats: s.v?.map(x => x && { cat: x.cat, c: x.c }) ?? [] };
    }
    const person = q.person == null ? null : int(q.person, 1, 2 ** 31 - 1, 'Persona');
    return { why, cat: (await tariffs(pool, person, text(q.name, 130, ''), [d0], old))[0] };
  }],
  // --- prenotazioni continuative: prima l'elenco, poi la conferma dello stesso elenco ---
  'POST /api/series/check': [STAFF, async ({ pool, q }) => {
    const { rows, sig } = await planSeries(pool, q);
    return { rows, sig };
  }],
  'POST /api/series': [STAFF, async ({ pool, me, q }) => tx(pool, async c => {
    const { free, base, sig } = await planSeries(c, q, KEEP);
    // Nel frattempo qualcuno può aver prenotato, o una tariffa può essere cambiata.
    if (sig !== q.sig) throw new Fail(409, 'Nel frattempo l’elenco è cambiato: ricontrollalo e conferma di nuovo.');
    if (!free.length) throw new Fail(409, 'Non c’è nessuna data disponibile.');
    const op = randomUUID(), series = randomUUID();
    for (const { np, why, ...r } of free) await insert(c, op, me, { ...base, ...r, pl: players(base.name, np), series });
    return { n: free.length, date: free[0].date };
  })],
  'POST /api/bookings': [STAFF, async ({ pool, me, q }) => tx(pool, async c => {
    if (!Array.isArray(q.dates) || !q.dates.length || q.dates.length > 24) throw bad('Scegli il giorno.');
    const cfg = await config(c, KEEP), dates = [...new Set(q.dates.map(date))].sort(), f = readForm(cfg, q, dates), g = f.type === 'gioco', les = f.type === 'lezione', np = g ? readNp(q, f.sport) : 0;
    const who = await booker(c, q), name = les ? '' : who ? fullName(who) : text(q.name, 60, g ? 'Scrivi il nome di chi prenota.' : 'Scrivi una descrizione.');
    const base = { ...f, name, person: who?.id ?? null, phone: phone(q.phone), pl: players(name, np), series: dates.length > 1 ? randomUUID() : null };
    const op = randomUUID(), out = [], cats = await tariffs(c, base.person, name, dates);
    for (const [i, d] of dates.entries()) {
      const shut = shutWhy(cfg, { ...f, date: d });
      if (shut) throw new Fail(409, shut);
      const x = await findClash(c, { ...f, date: d });
      if (x) throw new Fail(409, clashText(cfg, x));
      if (les) { out.push(await insert(c, op, me, { ...base, date: d, ...await readLesson(c, cfg, { ...f, date: d }, q) })); continue; }
      out.push(await insert(c, op, me, { ...base, date: d, cat: cats[i], price: g ? R.price(cfg, f.court, f.sport, cats[i], f.start, f.dur, np) : 0, light: g ? R.light(cfg, f.court, f.sport, f.start, f.dur) : 0 }));
    }
    return { b: out };
  })],
  'POST /api/bookings/:id': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const cfg = await config(c, KEEP), b = await lockBooking(c, +id, q.rev), f = readForm(cfg, q, [date(q.date)], b), g = f.type === 'gioco';
    if (!R.live(b)) throw new Fail(409, 'Questa prenotazione è stata disdetta.');
    f.date = date(q.date);
    const who = await booker(c, q);
    f.person = who?.id ?? null;
    // Una lezione inserita prima delle tariffe si può spostare così com'è.
    const plain = R.isOldLesson(b) && f.type === 'lezione' && !q.coach && !q.pl?.length, les = f.type === 'lezione' && !plain;
    f.name = les ? '' : who ? fullName(who) : text(q.name, 60, g ? 'Scrivi il nome di chi prenota.' : 'Scrivi una descrizione.');
    f.phone = phone(q.phone);
    const moved = b.date !== f.date || b.start !== f.start || b.court !== f.court;
    const shut = shutWhy(cfg, f, b);
    if (shut) throw new Fail(409, shut);
    const x = await findClash(c, f, b.id);
    if (x) throw new Fail(409, clashText(cfg, x));
    [f.cat] = await tariffs(c, f.person, f.name, [f.date], b);
    f.coach = null;
    const np = g ? readNp(q, f.sport, b) : les ? seatIds(q).length : 0;
    // La luce scelta dalla segreteria resta anche se cambia l'orario.
    f.light_set = g ? b.light_set : null;
    Object.assign(f, g ? R.reprice(cfg, b, f, np) : { price: 0, light: 0, rate: null });
    const gone = b.pl.slice(np).find(p => p.paid);
    if (gone) throw new Fail(409, `${gone.n || 'Uno dei giocatori da togliere'} ha già pagato: prima segna la quota come non pagata.`);
    const buyer = b.pl.slice(np).find(p => p.art);
    if (buyer) throw new Fail(409, `${buyer.n || 'Uno dei giocatori da togliere'} ha articoli sul conto: prima toglili.`);
    // Categoria e tariffa della persona (cat, c) sono solo delle lezioni.
    f.pl = g ? players(f.name, np).map((p, i) => { if (!b.pl[i]) return p; const { c, cat, ...seat } = b.pl[i]; if (i) return seat; delete seat.p; return { ...seat, n: f.name }; }) : [];
    if (les) Object.assign(f, await readLesson(c, cfg, f, q, b));
    if (b.paid && !plain) throw new Fail(409, 'Questa lezione è segnata come pagata: prima segnala come non pagata.');
    const op = randomUUID(), now = await change(c, op, me, moved ? 'spostata' : 'modificata', b, f);
    await moveCash(c, me, b, now);
    return { b: now, moved, op };
  })],
  'POST /api/bookings/:id/pay': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const b = await lockBooking(c, +id, q.rev), qs = R.shares(b), pl = structuredClone(b.pl);
    const which = q.all ? pl.map((_, i) => i).filter(i => pl[i].paid < qs[i]) : [int(q.i, 0, pl.length - 1, 'Giocatore')];
    // Con il credito si paga fin dove basta: il resto rimane da pagare.
    if (q.credit === true) {
      const use = R.creditUse(b, which, await lockPurse(c, payers(b, which)));
      if (!use.length) throw new Fail(409, 'Sul conto non c’è credito da usare per questa quota.');
      for (const { i, person, n } of use) {
        pl[i].paid += n; pl[i].cr = (pl[i].cr ?? 0) + n;
        await moveCredit(c, me, person, -n, { booking: b.id, player: i });
      }
      return { b: await change(c, randomUUID(), me, 'pagamento con il conto crediti', b, { pl }), purse: await purseOf(c, payers(b, which)) };
    }
    let lost = 0;
    for (const i of which) {
      const was = pl[i].paid, now = q.all || q.paid ? qs[i] : 0, diff = now - was;
      if (!diff) continue;
      pl[i].paid = now;
      // Ciò che era stato pagato con il credito torna per primo, sul conto e mai in contanti.
      const cr = Math.min(pl[i].cr ?? 0, -diff);
      if (cr > 0) { lost += await creditBack(c, me, b, i, cr); pl[i].cr -= cr; if (!pl[i].cr) delete pl[i].cr; }
      if (diff > 0 || -diff > cr) await settle(c, me, { ...b, pl }, i, was);
    }
    return { b: await change(c, randomUUID(), me, 'pagamento', b, { pl }), lost, purse: await purseOf(c, payers(b, pl.map((_, i) => i))) };
  })],
  'POST /api/bookings/:id/lesson-paid': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const b = await lockBooking(c, +id, q.rev);
    if (!R.live(b) || !R.isOldLesson(b)) throw new Fail(409, 'Questa lezione non c’è più.');
    return { b: await change(c, randomUUID(), me, 'pagamento', b, { paid: q.paid === true }) };
  })],
  // Aggiunge o toglie la luce: cambia solo il prezzo, quello già pagato resta e si incassa o si restituisce la differenza.
  'POST /api/bookings/:id/light': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const cfg = await config(c), b = await lockBooking(c, +id, q.rev), yes = q.on === true;
    if (!R.live(b) || b.type !== 'gioco') throw new Fail(409, 'Questa prenotazione è stata disdetta.');
    if (yes === b.light > 0) return { b };
    const light = yes ? R.lightCost(cfg, b.court, b.sport) : 0;
    if (yes && !light) throw bad('Su questo campo la luce non ha un costo.');
    return { b: await change(c, randomUUID(), me, yes ? 'luce aggiunta' : 'luce tolta', b, { light, light_set: yes, price: b.price - b.light + light }) };
  })],
  // Articoli sul conto di un giocatore. Con quello che ha già pagato, resta da incassare la differenza.
  'POST /api/bookings/:id/sell': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const b = await lockBooking(c, +id, q.rev);
    if (!R.live(b) || !b.pl.length) throw new Fail(409, 'Questa prenotazione è stata disdetta.');
    if (b.type === 'lezione' && !b.pl[q.i]?.n) throw bad('Prima scegli l’allievo.');
    const pl = structuredClone(b.pl), seat = pl[int(q.i, 0, pl.length - 1, 'Giocatore')], sold = await addItems(c, q.items, seat.art ??= []);
    return { b: await change(c, randomUUID(), me, 'venduto ' + sold, b, { pl }) };
  })],
  // Toglie un pezzo della voce k. Se era già pagato, risulta da rendere.
  'POST /api/bookings/:id/unsell': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const b = await lockBooking(c, +id, q.rev), pl = structuredClone(b.pl), seat = pl[int(q.i, 0, pl.length - 1, 'Giocatore')], art = seat.art ?? [];
    const x = art[int(q.k, 0, art.length - 1, 'Articolo')];
    if (!--x.q) art.splice(q.k, 1);
    if (!art.length) delete seat.art;
    return { b: await change(c, randomUUID(), me, 'tolto 1 ' + x.n, b, { pl }) };
  })],
  'POST /api/bookings/:id/player': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const cfg = await config(c), b = await lockBooking(c, +id, q.rev), pl = structuredClone(b.pl), i = int(q.i, 0, pl.length - 1, 'Giocatore');
    const who = await booker(c, { type: 'gioco', person: q.person }), les = b.type === 'lezione', n = who ? fullName(who) : text(q.n, 60, i || les ? '' : 'Scrivi il nome di chi prenota.');
    const patch = { pl };
    if (les && !who) {
      // Casella svuotata: l'allievo si toglie e il posto torna da assegnare.
      if (n) throw bad('Scegli dall’elenco una persona in anagrafica.');
      pl[i] = emptySeat(pl[i]);
      if (!i) Object.assign(patch, { person: null, phone: '', cat: 'esterno' });
    } else if (les) {
      // Aggiunge o cambia chi prende la lezione: paga la tariffa della sua categoria.
      if (pl.some((x, k) => k !== i && x.p === who.id)) throw bad('Questa persona prende già la lezione.');
      const cat = R.catOn(await cardsOf(c, who.id), b.date), cost = cat === pl[i].cat ? pl[i].c : R.lessonFee(cfg, b.sport, cat, pl.length, b.dur);
      if (!cost) throw new Fail(409, `${n} è ${R.CATS[cat]}: questa lezione non ha una tariffa per la sua categoria.`);
      Object.assign(pl[i], { n, p: who.id, cat, c: cost });
      if (!i) Object.assign(patch, { person: who.id, phone: who.phone, cat });
    } else if (i) {
      // Chi ha prenotato, o nessuno: il posto torna da assegnare.
      const free = who ? who.id === b.person : !n || n === b.name;
      const { p, ...seat } = pl[i]; // pagamenti e articoli restano sul posto
      pl[i] = { ...seat, n: free ? '' : n, ...(who && !free ? { p: who.id } : {}) };
    } else {
      pl[0].n = patch.name = n;
      // La tariffa segue chi prenota. Un altro nome al posto della persona scelta: tessera e telefono non valgono più.
      if (who || (n !== b.name && b.person)) {
        const [cat] = await tariffs(c, who?.id ?? null, n, [b.date]);
        Object.assign(patch, { person: who?.id ?? null, phone: who?.phone ?? '' });
        // La tariffa concordata è di chi aveva prenotato: con un'altra persona torna quella base.
        const deal = b.rate != null, gone = deal && patch.person !== b.person;
        if (cat !== b.cat) patch.cat = cat;
        if (gone || cat !== b.cat && !deal) Object.assign(patch, { rate: null, price: R.fee(cfg, b.sport, cat, b.start, b.dur, b.pl.length) + b.light });
      }
    }
    if (les) {
      const k = (await c.query('SELECT surname, name FROM coaches WHERE id = $1', [b.coach])).rows[0];
      Object.assign(patch, { price: lessonPrice(pl), name: lessonName(pl, k ? fullName(k) : b.name) });
    }
    const now = await change(c, randomUUID(), me, 'modificata', b, patch);
    await moveCash(c, me, b, now);
    return { b: now };
  })],
  'POST /api/bookings/:id/noshow': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const b = await lockBooking(c, +id, q.rev);
    if (!R.live(b) || b.type !== 'gioco') throw new Fail(409, 'Questa prenotazione è stata disdetta.');
    const st = b.st === 'assente' ? 'ok' : 'assente';
    return { b: await change(c, randomUUID(), me, st === 'ok' ? 'presenti' : 'non presentati', b, { st }) };
  })],
  'POST /api/bookings/:id/cancel': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const b = await lockBooking(c, +id, q.rev), op = randomUUID();
    if (b.st === 'annullata') throw new Fail(409, 'Questa prenotazione è già annullata.');
    const all = q.following && b.series
      ? (await c.query(`SELECT ${COLS} FROM bookings WHERE series = $1 AND date >= $2 AND ($3::text IS NULL OR court = $3) AND st IN ('ok','assente') ORDER BY id FOR UPDATE`, [b.series, b.date, q.court === true ? b.court : null])).rows : [b];
    for (const x of all) await change(c, op, me, 'annullata', x, { st: 'annullata' });
    return { n: all.length, op };
  })],
  // Ripristina uno spostamento o un annullamento appena fatto.
  'POST /api/undo': [STAFF, async ({ pool, me, q }) => tx(pool, async c => {
    if (!/^[0-9a-f-]{36}$/.test(q.op)) throw bad('Operazione non valida.');
    const rows = (await c.query(`SELECT action, before, after FROM audit WHERE op = $1 AND user_id = $2 AND action IN ('spostata','modificata','annullata') ORDER BY booking_id`, [q.op, me.id])).rows;
    if (!rows.length) throw new Fail(404, 'Non c’è nulla da ripristinare.');
    const op = randomUUID(), cfg = await config(c, KEEP);
    for (const { before: o, after } of rows) {
      const b = await lockBooking(c, o.id, after.rev);
      if (R.live(o) && R.court(cfg, o.court)?.off) throw new Fail(409, `Non si può ripristinare: il campo ${R.courtName(cfg, o.court)} è stato tolto.`);
      const x = await findClash(c, o, o.id);
      if (x) throw new Fail(409, 'Non si può ripristinare. ' + clashText(cfg, x));
      const { court, sport, date, start, dur, type, name, phone, cat, price, pl, st, paid = false, light = b.light, light_set = b.light_set, rate = null, coach = null } = o;
      const person = o.person ? (await c.query('SELECT id FROM people WHERE id = $1 FOR SHARE', [o.person])).rows[0]?.id ?? null : null; // nel frattempo può essere stata eliminata
      const now = await change(c, op, me, 'ripristinata', b, { court, sport, date, start, dur, type, name, phone, cat, price, light, light_set, rate, pl, st, paid, person, coach });
      await moveCash(c, me, b, now);
    }
    return { n: rows.length };
  })],
  'GET /api/bookings/:id/log': [STAFF, async ({ pool, id }) => ({
    log: (await pool.query(`SELECT a.at, a.action, u.name AS who FROM audit a LEFT JOIN users u ON u.id = a.user_id WHERE booking_id = $1 ORDER BY a.id`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows,
  })],
  'POST /api/config': [['gestore'], async ({ pool, me, q }) => tx(pool, async c => {
    // Quanti campi ha il circolo, e per quali sport, lo decide chi gestisce TheClub. Nome e descrizione li cambia anche il gestore.
    if (['court', 'court-del', 'court-back'].includes(q.key) && !me.super) throw new Fail(403, 'I campi del circolo li imposta TheClub.');
    const old = await config(c, 'FOR UPDATE'), r = R.setConfig(old, q.key, q.value);
    if (r.error) throw bad(r.error);
    if (q.key === 'court-del' || q.key === 'court' && q.value.id != null) await freeCourt(c, r.cfg, q);
    await c.query('UPDATE config SET data = $1 WHERE id = 1', [r.cfg]);
    await c.query('INSERT INTO audit (op, user_id, action, before, after) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), me.id, 'impostazioni: ' + q.key, old, r.cfg]);
    return { cfg: r.cfg };
  })],
  // --- chiusure del circolo: quali prenotazioni ci cadono, per quelle salvate e per una ancora da salvare ---
  'GET /api/closures': [['gestore'], async ({ pool }) => ({ hits: await inClosures(pool, (await config(pool)).closed) })],
  'POST /api/closures/check': [['gestore'], async ({ pool, q }) => {
    const { shut, error } = R.readShut(await config(pool), q);
    if (error) throw bad(error);
    return { hits: await inClosures(pool, [shut]) };
  }],

  // --- foto del circolo: la vede chiunque sia entrato, la cambia solo il gestore ---
  'GET /api/photo': [[...STAFF, 'giocatore'], async ({ pool }) => {
    const jpg = (await pool.query('SELECT jpg FROM club_photo')).rows[0]?.jpg;
    if (!jpg) throw new Fail(404, 'Nessuna foto caricata.');
    return { file: { type: 'image/jpeg', body: jpg } };
  }],
  // La pagina converte ogni immagine in JPEG prima di inviarla. Senza jpg la foto si toglie.
  'POST /api/photo': [['gestore'], async ({ pool, me, q }) => tx(pool, async c => {
    const jpg = q.jpg == null ? null : Buffer.from(String(q.jpg), 'base64');
    if (jpg && !(jpg[0] === 0xff && jpg[1] === 0xd8 && jpg[2] === 0xff)) throw bad('Immagine non valida.');
    if (jpg?.length > R.PHOTO_MAX) throw bad('Immagine troppo grande.');
    const { photo: _, ...cfg } = await config(c, 'FOR UPDATE');
    if (jpg) cfg.photo = createHash('sha256').update(jpg).digest('hex').slice(0, 16);
    await c.query('DELETE FROM club_photo'); if (jpg) await c.query('INSERT INTO club_photo VALUES (1, $1)', [jpg]);
    await c.query('UPDATE config SET data = $1 WHERE id = 1', [cfg]);
    await logCompany(c, me, jpg ? 'foto del circolo caricata' : 'foto del circolo tolta', null, { photo: cfg.photo ?? null });
    return { cfg };
  })],

  // --- aziende ---
  'GET /api/companies': [['gestore'], async ({ pool }) => ({ companies: (await pool.query(`SELECT ${COMPANY} FROM companies ORDER BY id`)).rows })],
  'POST /api/companies': [['gestore'], async ({ pool, me, q }) => tx(pool, async c => {
    const id = companyId(q.id), r = CO.read(q.key, q.value);
    if (r.error) throw bad(r.error);
    // Una casella alla volta: due persone che ne compilano di diverse non si cancellano il lavoro.
    const old = (await c.query('SELECT data FROM companies WHERE id = $1 FOR UPDATE', [id])).rows[0].data;
    const company = (await c.query(`UPDATE companies SET data = data || jsonb_build_object($2::text, $3::text) WHERE id = $1 RETURNING ${COMPANY}`, [id, q.key, r.v])).rows[0];
    await logCompany(c, me, 'azienda modificata', { company: id, [q.key]: old[q.key] ?? '' }, { company: id, [q.key]: r.v });
    return { company };
  })],
  'GET /api/companies/logo': [['gestore'], async ({ pool, q }) => {
    const { logo } = (await pool.query('SELECT logo FROM companies WHERE id = $1', [companyId(q.id)])).rows[0];
    if (!logo) throw new Fail(404, 'Nessun logo caricato.');
    return { file: { type: 'image/png', body: logo } };
  }],
  // La pagina converte ogni immagine in PNG prima di inviarla. Senza png il logo si toglie.
  'POST /api/companies/logo': [['gestore'], async ({ pool, me, q }) => tx(pool, async c => {
    const id = companyId(q.id), png = q.png == null ? null : Buffer.from(String(q.png), 'base64');
    if (png && !png.subarray(0, 8).equals(PNG)) throw bad('Immagine non valida.');
    if (png?.length > CO.LOGO_MAX) throw bad('Immagine troppo grande.');
    const v = png && createHash('sha256').update(png).digest('hex').slice(0, 16);
    const company = (await c.query(`UPDATE companies SET logo = $2, logo_v = $3 WHERE id = $1 RETURNING ${COMPANY}`, [id, png, v])).rows[0];
    await logCompany(c, me, png ? 'logo caricato' : 'logo tolto', null, { company: id });
    return { company };
  })],

  // La licenza del circolo: le stesse date dell'abbonamento, che scrive solo TheClub. Il gestore le legge.
  'GET /api/license': [['gestore'], async ({ pool }) => ({ license: (await pool.query('SELECT sub_start AS start, sub_end AS "end" FROM clubs ORDER BY id LIMIT 1')).rows[0] })],

  // --- TheClub: circoli e persone registrate ---
  'GET /api/theclub/clubs': [SUPER, async ({ pool }) => ({ clubs: (await pool.query(`${CLUB} ORDER BY lower(k.data->>'name'), c.id`)).rows.map(club) })],
  'GET /api/theclub/clubs/:id': [SUPER, async ({ pool, id }) => ({
    club: await clubNow(pool, id),
    companies: (await pool.query(`SELECT ${COMPANY} FROM companies ORDER BY id`)).rows,
    staff: (await pool.query("SELECT id, name, login, phone, role, active FROM users WHERE role <> 'giocatore' AND NOT super ORDER BY active DESC, role, lower(name)")).rows,
  })],
  'POST /api/theclub/clubs/:id/subscription': [SUPER, async ({ pool, me, q, id }) => tx(pool, async c => {
    const day = (v, what) => { if (v === '' || v == null) return null; if (!R.isDate(v)) throw bad(`La data di ${what} non è valida.`); return v; };
    const start = day(q.start, 'inizio'), end = day(q.end, 'scadenza');
    if (start && end && end <= start) throw bad('La scadenza deve essere dopo l’inizio.');
    const old = (await c.query('SELECT sub_start AS start, sub_end AS "end" FROM clubs WHERE id = $1 FOR UPDATE', [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!old) throw new Fail(404, 'Circolo non trovato.');
    await c.query('UPDATE clubs SET sub_start = $2, sub_end = $3 WHERE id = $1', [+id, start, end]);
    await c.query('INSERT INTO audit (op, user_id, action, before, after) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), me.id, 'abbonamento del circolo', { club: +id, ...old }, { club: +id, start, end }]);
    return { club: await clubNow(c, id) };
  })],
  // Con POST, come in Persone: ciò che si cerca non finisce negli indirizzi registrati dall'hosting.
  'POST /api/theclub/people/search': [SUPER, async ({ pool, q }) => {
    const rows = (await pool.query(`${MEMBER} AND upper(u.login || ' ' || u.name || ' ') || coalesce(u.data->>'search', p.search, u.phone) LIKE ALL ($1::text[]) ORDER BY lower(coalesce(u.data->>'surname' || ' ' || (u.data->>'name'), p.surname || ' ' || p.name, u.name)), u.id LIMIT 200`, [likes(q.q)])).rows;
    const at = await thisClub(pool);
    return { total: rows[0]?.n ?? 0, people: rows.map(u => member(u, at)) };
  }],
  'GET /api/theclub/people/:id': [SUPER, async ({ pool, q, id }) => {
    const u = (await pool.query(`${MEMBER} AND u.id = $1`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!u) throw new Fail(404, 'Persona non trovata.');
    const at = await thisClub(pool), cfg = await config(pool);
    // Quelle fatte da lui e quelle in cui la sua scheda ha prenotato o ha un posto. Degli altri giocatori non si dice nulla.
    const bs = (await pool.query(`SELECT id, court, sport, date, start_min AS start, dur, type, st, user_id = $1 AS self, person_id = $2 AS his, count(*) OVER () AS n FROM bookings
      WHERE user_id = $1 OR person_id = $2 OR pl @> jsonb_build_array(jsonb_build_object('p', $2::int)) ORDER BY date DESC, start_min DESC, id DESC LIMIT $3`, [u.id, u.person, q.all ? 5000 : 100])).rows;
    return { person: { ...member(u, at), data: mine(u.data ?? await myData(pool, u)) }, total: bs[0]?.n ?? 0,
      bookings: bs.map(({ n, self, his, court, ...b }) => ({ ...b, club: at.name, court: R.courtName(cfg, court), by: self ? 'online' : his ? 'circolo' : 'altri' })) };
  }],

  // --- accessi ---
  'GET /api/users': [STAFF, async ({ pool, me }) => ({
    users: (await pool.query(`SELECT ${USER} FROM users WHERE ($1 OR role = 'giocatore') AND NOT ${HIDDEN} ORDER BY active DESC, role = 'giocatore', lower(name)`, [me.role === 'gestore'])).rows,
  })],
  'POST /api/users': [STAFF, async ({ pool, me, q }) => {
    const u = readUser(q), login = text(q.login, 80, 'Scrivi il nome utente.').toLowerCase(), temp = A.tempPassword();
    mayManage(me, u.role);
    if (!LOGIN.test(login)) throw bad('Il nome utente deve avere almeno 3 caratteri: lettere, numeri, punto, trattino o un indirizzo email.');
    const r = await pool.query(`INSERT INTO users (login, name, phone, role, person_id, pass) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (login) DO NOTHING RETURNING ${USER}`,
      [login, u.name, u.phone, u.role, u.person, await A.hash(temp)]);
    // Chi si è registrato e non ha ancora prenotato non è in elenco: senza saperlo non si capirebbe perché non si può creare.
    if (!r.rows[0]) throw new Fail(409, (await pool.query(`SELECT 1 FROM users WHERE login = $1 AND ${HIDDEN}`, [login])).rows.length
      ? 'Questa persona si è già registrata da sola. Scrivi questa email nella sua scheda in Persone: si collegherà alla prima prenotazione.' : 'Questo nome utente è già in uso.');
    return { user: r.rows[0], temp };
  }],
  'POST /api/users/:id': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const old = await lockUser(c, me, id), u = readUser(q), active = q.active === true;
    mayManage(me, u.role);
    if (old.id === me.id && (u.role !== old.role || !active)) throw new Fail(409, 'Non puoi togliere l’accesso o cambiare ruolo a te stesso.');
    if (!active) await c.query('DELETE FROM sessions WHERE user_id = $1', [old.id]);
    if (old.person && !u.person) await giveBack(c, old.person);
    // Nel registro, così la pagina già aperta del giocatore rilegge i prezzi.
    if (old.person !== u.person) await c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [randomUUID(), me.id, 'accesso collegato', { user: old.id, person: u.person }]);
    return { user: (await c.query(`UPDATE users SET name=$2, phone=$3, role=$4, person_id=$5, active=$6 WHERE id = $1 RETURNING ${USER}`, [old.id, u.name, u.phone, u.role, u.person, active])).rows[0] };
  })],
  'POST /api/users/:id/reset': [STAFF, async ({ pool, me, id }) => {
    const temp = A.tempPassword(), pass = await A.hash(temp);
    return tx(pool, async c => {
      const u = await lockUser(c, me, id);
      if (u.id === me.id) throw new Fail(409, 'Per la tua password usa “Cambia password”.');
      await c.query('UPDATE users SET pass = $2, must_change = true WHERE id = $1', [u.id, pass]);
      await c.query('DELETE FROM sessions WHERE user_id = $1', [u.id]);
      return { user: u, temp };
    });
  }],

  // --- persone ---
  // Ricerca con POST: nomi e codici fiscali non finiscono negli indirizzi registrati dall'hosting.
  'POST /api/people/search': [STAFF, async ({ pool, q }) => {
    const r = (await pool.query(`SELECT ${PERSON}, count(*) OVER () AS n FROM people WHERE search LIKE ALL ($1::text[]) ORDER BY lower(surname), lower(name), id LIMIT $2`, [likes(q.q), int(q.max ?? 200, 1, 200, 'Numero')])).rows;
    return { total: r[0]?.n ?? 0, people: r.map(({ n, ...p }) => person(p)) };
  }],
  'GET /api/people/:id': [STAFF, async ({ pool, id }) => {
    const r = (await pool.query(`SELECT ${PERSON} FROM people WHERE id = $1`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!r) throw new Fail(404, 'Persona non trovata.');
    return { person: person(r) };
  }],
  'POST /api/places': [STAFF, async ({ q }) => places(q)],
  'POST /api/people': [STAFF, async ({ pool, me, q }) => tx(pool, async c => {
    const p = readPerson(q), ks = Object.keys(p);
    await sameCf(c, p); await sameMail(c, p);
    const row = (await c.query(`INSERT INTO people (${ks}) VALUES (${ks.map((_, i) => '$' + (i + 1))}) RETURNING ${PERSON}`, Object.values(p))).rows[0];
    await logPerson(c, me, 'persona inserita', row.id);
    return { person: person(row) };
  })],
  'POST /api/people/:id': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => ({ person: person(await savePerson(c, me, id, q)) }))],
  'POST /api/people/:id/delete': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const p = await lockPerson(c, id, q.rev);
    await giveBack(c, p.id);
    await c.query('DELETE FROM people WHERE id = $1', [p.id]);
    await logPerson(c, me, 'persona eliminata', p.id);
    return {};
  })],

  // Due schede della stessa persona: prima si confrontano, poi si uniscono.
  'POST /api/people/:id/compare': [STAFF, async ({ pool, q, id }) => {
    const pair = await readPair(pool, id, q.other), [a, b] = pair, has = p => JSON.stringify([{ p: p.id }]);
    const together = (await pool.query(`SELECT count(*) AS n FROM bookings WHERE st <> 'annullata' AND (person_id = $1 OR pl @> $3) AND (person_id = $2 OR pl @> $4)`, [a.id, b.id, has(a), has(b)])).rows[0].n;
    return { a: person(a), b: person(b), problem: await mergeProblem(pool, pair), together };
  }],
  'POST /api/people/:id/merge': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => ({ person: person(await mergePeople(c, me, id, q)) }))],

  // --- articoli: l'elenco lo decide il gestore, li vende anche la segreteria ---
  'GET /api/articles': [STAFF, async ({ pool }) => ({ articles: (await pool.query('SELECT * FROM articles ORDER BY lower(name)')).rows })],
  'POST /api/articles': [['gestore'], async ({ pool, me, q }) => tx(pool, async c => {
    const a = readArticle(q), article = (await c.query('INSERT INTO articles (name, price) VALUES ($1,$2) RETURNING *', [a.name, a.price])).rows[0];
    await logArticle(c, me, 'articolo inserito', null, article);
    return { article };
  })],
  'POST /api/articles/:id': [['gestore'], async ({ pool, me, q, id }) => tx(pool, async c => {
    const a = readArticle(q), old = (await c.query('SELECT * FROM articles WHERE id = $1 FOR UPDATE', [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!old) throw new Fail(404, 'Articolo non trovato.');
    const article = (await c.query('UPDATE articles SET name = $2, price = $3 WHERE id = $1 RETURNING *', [old.id, a.name, a.price])).rows[0];
    await logArticle(c, me, 'articolo modificato', old, article);
    return { article };
  })],
  'POST /api/articles/:id/delete': [['gestore'], async ({ pool, me, id }) => tx(pool, async c => {
    const old = (await c.query('DELETE FROM articles WHERE id = $1 RETURNING *', [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!old) throw new Fail(404, 'Articolo non trovato.');
    await logArticle(c, me, 'articolo eliminato', old, null);
    return {};
  })],

  // --- maestri: l'elenco arriva con lo stato, qui lo cambia il gestore ---
  'POST /api/coaches': [['gestore'], async ({ pool, me, q }) => tx(pool, async c => {
    const k = readCoach(q), coach = (await c.query(`INSERT INTO coaches (surname, name, sports) VALUES ($1,$2,$3) RETURNING ${COACH}`, [k.surname, k.name, k.sports])).rows[0];
    await logCoach(c, me, 'maestro inserito', null, coach);
    return { coach };
  })],
  'POST /api/coaches/:id': [['gestore'], async ({ pool, me, q, id }) => tx(pool, async c => {
    const k = readCoach(q), old = (await c.query(`SELECT ${COACH} FROM coaches WHERE id = $1 AND active FOR UPDATE`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!old) throw new Fail(404, 'Maestro non trovato.');
    const coach = (await c.query(`UPDATE coaches SET surname = $2, name = $3, sports = $4 WHERE id = $1 RETURNING ${COACH}`, [old.id, k.surname, k.name, k.sports])).rows[0];
    await logCoach(c, me, 'maestro modificato', old, coach);
    return { coach };
  })],
  // Le lezioni già prenotate restano con lui: n dice quante ce ne sono da oggi in poi.
  'POST /api/coaches/:id/delete': [['gestore'], async ({ pool, me, id }) => tx(pool, async c => {
    const old = (await c.query(`UPDATE coaches SET active = false WHERE id = $1 AND active RETURNING ${COACH}`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!old) throw new Fail(404, 'Maestro non trovato.');
    await logCoach(c, me, 'maestro eliminato', old, null);
    return { n: (await c.query(`SELECT count(*) AS n FROM bookings WHERE coach_id = $1 AND date >= $2 AND st = 'ok'`, [old.id, R.today()])).rows[0].n };
  })],

  // --- corsi: periodi, frequenze, prezzi e rate li decide il gestore ---
  // late = rate scadute e non pagate di tutti i corsi, dalla più vecchia.
  'GET /api/courses': [STAFF, async ({ pool }) => {
    const [courses, late] = await Promise.all([pool.query(`${COURSES} ORDER BY k.start_date DESC, lower(k.name), k.id`),
      pool.query(`SELECT * FROM (SELECT r.id, r.due, r.amount - ${RATE_PAID} AS left, e.id AS enrolment, e.person_id AS person, e.name, k.name AS title, people.surname || ' ' || people.name AS who, people.phone
        FROM course_rates r JOIN course_enrolments e ON e.id = r.enrolment_id JOIN courses k ON k.id = e.course_id LEFT JOIN people ON people.id = e.person_id WHERE e.st = 'ok' AND r.due < ${TODAY}) t WHERE t.left > 0 ORDER BY due, lower(who), id`)]);
    return { courses: courses.rows, late: late.rows };
  }],
  'GET /api/courses/:id': [STAFF, async ({ pool, id }) => {
    const course = (await pool.query(`${COURSES} WHERE k.id = $1`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!course) throw new Fail(404, 'Corso non trovato.');
    return { course, pupils: (await pool.query(`${PUPILS} WHERE e.course_id = $1 AND e.st = 'ok' ORDER BY lower(people.surname), lower(people.name), e.start_date, e.id`, [course.id])).rows };
  }],
  'POST /api/courses': [['gestore'], async ({ pool, me, q }) => tx(pool, async c => {
    const course = (await c.query(`INSERT INTO courses AS k (name, sport, start_date, end_date, freqs, lengths, active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${COURSE}`, readCourse(q))).rows[0];
    await logCourse(c, me, 'corso inserito', null, course);
    return { course };
  })],
  'POST /api/courses/:id': [['gestore'], async ({ pool, me, q, id }) => tx(pool, async c => {
    const v = readCourse(q), old = (await c.query(`SELECT ${COURSE} FROM courses k WHERE id = $1 FOR UPDATE`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!old) throw new Fail(404, 'Corso non trovato.');
    const course = (await c.query(`UPDATE courses k SET name = $2, sport = $3, start_date = $4, end_date = $5, freqs = $6, lengths = $7, active = $8 WHERE id = $1 RETURNING ${COURSE}`, [old.id, ...v])).rows[0];
    await logCourse(c, me, 'corso modificato', old, course);
    return { course };
  })],
  'POST /api/courses/:id/delete': [['gestore'], async ({ pool, me, id }) => tx(pool, async c => {
    const old = (await c.query(`SELECT ${COURSE} FROM courses k WHERE id = $1 FOR UPDATE`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!old) throw new Fail(404, 'Corso non trovato.');
    if ((await c.query('SELECT 1 FROM course_enrolments WHERE course_id = $1 LIMIT 1', [old.id])).rows.length) throw new Fail(409, 'Ha già avuto delle iscrizioni, quindi non si può eliminare. Puoi chiudere le iscrizioni.');
    await c.query('DELETE FROM courses WHERE id = $1', [old.id]);
    await logCourse(c, me, 'corso eliminato', old, null);
    return {};
  })],

  // --- iscrizioni ai corsi, solo per i soci ---
  // len = quale durata in lengths, n = in quante rate. pay = si paga subito ciò che scade oggi, in denaro o con il credito.
  'POST /api/course-enrolments': [STAFF, async ({ pool, me, q }) => tx(pool, async c => {
    const p = (await c.query('SELECT id, surname, name FROM people WHERE id = $1 FOR UPDATE', [int(q.person, 1, 2 ** 31 - 1, 'Persona')])).rows[0];
    if (!p) throw new Fail(409, 'La persona scelta non è più in anagrafica.');
    const k = (await c.query(`SELECT ${COURSE} FROM courses k WHERE id = $1 FOR SHARE`, [int(q.course, 1, 2 ** 31 - 1, 'Corso')])).rows[0];
    if (!k) throw new Fail(409, 'Questo corso non c’è più.');
    const l = R.openLengths(k).find(l => l.i === q.len);
    if (!R.openLengths(k).length) throw new Fail(409, 'Le iscrizioni a questo corso sono chiuse.');
    if (!l || !l.pr[q.freq] || !l.pay[q.freq].includes(q.n)) throw new Fail(409, 'Questa scelta non è più disponibile: ricontrolla e riprova.');
    if (R.catOn(await cardsOf(c, p.id), R.today()) !== 'socio') throw new Fail(409, `I corsi sono riservati ai soci: ${fullName(p)} oggi non ha una tessera valida.`);
    // Chi ha visto altre date o altri importi deve ricontrollare prima di incassare.
    const rates = R.courseRates(l, q.freq, q.n), seen = Array.isArray(q.rates) ? q.rates : [];
    if (q.start !== l.start || seen.length !== rates.length || rates.some((r, i) => r.c !== seen[i]?.c || r.due !== seen[i]?.due)) throw new Fail(409, 'Prezzo o scadenze sono appena cambiati: ricontrolla e riprova.');
    const { id } = (await c.query('INSERT INTO course_enrolments (course_id, person_id, name, start_date, end_date, freq, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [k.id, p.id, l.name, l.start, l.end, q.freq, me.id])).rows[0];
    for (const r of rates) await c.query('INSERT INTO course_rates (enrolment_id, due, amount) VALUES ($1,$2,$3)', [id, r.due, r.c]);
    const e = await pupil(c, id);
    if (q.pay === true) await payRates(c, me, e, e.rates.filter(r => r.due <= R.today()), q.credit === true);
    await logPupil(c, me, 'iscrizione a un corso', e);
    return { enrolment: await pupil(c, id) };
  })],
  'GET /api/course-enrolments/:id': [STAFF, async ({ pool, id }) => ({ enrolment: await pupil(pool, id) })],
  /** Il giorno di pagamento di una rata è quello dell'ultimo incasso. Una restituzione toglie sempre tutta la rata, e allora paid è 0. */
  'GET /api/course-enrolments/:id/receipt.pdf': [STAFF, async ({ pool, id }) => {
    const e = await pupil(pool, id); if (e.st !== 'ok') throw new Fail(409, 'Questa iscrizione è stata annullata.');
    const [{ rows: [{ data, logo }] }, { rows: [who] }, { rows: [more] }, { rows: days }] = await Promise.all([
      pool.query("SELECT data, logo FROM companies WHERE id = 'soci'"),
      pool.query('SELECT birth, cf, address, cap, city, prov FROM people WHERE id = $1', [e.person]),
      pool.query(`SELECT k.sport, (e.created_at AT TIME ZONE '${R.TZ}')::date AS day, ${TODAY} AS today FROM course_enrolments e JOIN courses k ON k.id = e.course_id WHERE e.id = $1`, [e.id]),
      pool.query(`SELECT rate_id AS id, (max(at) AT TIME ZONE '${R.TZ}')::date AS "on" FROM (SELECT rate_id, at FROM payments WHERE amount > 0 UNION ALL SELECT rate_id, at FROM credit_moves WHERE amount < 0) m WHERE rate_id = ANY($1) GROUP BY 1`, [e.rates.map(r => r.id)]),
    ]);
    const on = Object.fromEntries(days.map(d => [d.id, d.on])), rates = e.rates.map(r => ({ ...r, on: on[r.id] }));
    return { file: { type: 'application/pdf', name: pdfName('ricevuta-corso-' + (e.who ?? e.id)), body: await courseReceipt({ co: data, logo, e: { ...e, sport: more.sport, day: more.day, rates }, who, on: more.today }) } };
  }],
  // Una rata per volta: paid = false la segna come non pagata e restituisce.
  'POST /api/course-enrolments/:id/pay': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const e = await lockPupil(c, id), r = e.rates.find(r => r.id === q.rate), yes = q.paid === true;
    if (!r) throw new Fail(404, 'Rata non trovata.');
    let out = { back: 0, credit: 0, lost: 0 };
    if (yes ? r.paid < r.c : r.paid) {
      if (yes) await payRates(c, me, e, [r], q.credit === true); else out = await refundRates(c, me, e, [r]);
      await logPupil(c, me, !yes ? 'rata di un corso non pagata' : q.credit === true ? 'rata di un corso pagata con il conto crediti' : 'rata di un corso pagata', e);
    }
    return { enrolment: await pupil(c, id), ...out };
  })],
  // refund = si restituisce tutto ciò che è stato pagato. Altrimenti resta al circolo. Le rate non pagate non sono più dovute.
  'POST /api/course-enrolments/:id/cancel': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    if (typeof q.refund !== 'boolean') throw bad('Scegli se restituire ciò che è stato pagato.');
    const e = await lockPupil(c, id), out = q.refund ? await refundRates(c, me, e, e.rates) : { back: 0, credit: 0, lost: 0 };
    await c.query("UPDATE course_enrolments SET st = 'annullata' WHERE id = $1", [e.id]);
    await logPupil(c, me, 'iscrizione a un corso annullata', e);
    return out;
  })],

  // --- attività sociali: l'elenco lo decide il gestore, le iscrizioni le prende anche la segreteria ---
  'GET /api/activities': [STAFF, async ({ pool }) => ({ activities: (await pool.query(`${ACTIVITIES} GROUP BY a.id ORDER BY a.start_date, lower(a.name), a.id`)).rows })],
  'GET /api/activities/:id': [STAFF, async ({ pool, id }) => {
    const activity = (await pool.query(`${ACTIVITIES} WHERE a.id = $1 GROUP BY a.id`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!activity) throw new Fail(404, 'Attività non trovata.');
    return { activity, enrolments: (await pool.query(`SELECT ${ENROL}, people.surname || ' ' || people.name AS who, people.phone, ${cardUntil(`${TODAY} BETWEEN start_date AND end_date`)} AS card
      FROM enrolments e LEFT JOIN people ON people.id = e.person_id WHERE e.activity_id = $1 AND e.st = 'ok' ORDER BY lower(people.surname), lower(people.name), e.id`, [activity.id])).rows };
  }],
  'POST /api/activities': [['gestore'], async ({ pool, me, q }) => tx(pool, async c => {
    const a = readActivity(q), activity = (await c.query(`INSERT INTO activities AS a (name, start_date, end_date, price, members, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${ACTIVITY}`, [a.name, a.start, a.end, a.price, a.members, a.active])).rows[0];
    await logActivity(c, me, 'attività inserita', null, activity);
    return { activity };
  })],
  // Chi è già iscritto resta iscritto, al costo di allora.
  'POST /api/activities/:id': [['gestore'], async ({ pool, me, q, id }) => tx(pool, async c => {
    const a = readActivity(q), old = (await c.query(`SELECT ${ACTIVITY} FROM activities a WHERE id = $1 FOR UPDATE`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!old) throw new Fail(404, 'Attività non trovata.');
    const activity = (await c.query(`UPDATE activities a SET name = $2, start_date = $3, end_date = $4, price = $5, members = $6, active = $7 WHERE id = $1 RETURNING ${ACTIVITY}`, [old.id, a.name, a.start, a.end, a.price, a.members, a.active])).rows[0];
    await logActivity(c, me, 'attività modificata', old, activity);
    return { activity };
  })],
  'POST /api/activities/:id/delete': [['gestore'], async ({ pool, me, id }) => tx(pool, async c => {
    const old = (await c.query(`SELECT ${ACTIVITY} FROM activities a WHERE id = $1 FOR UPDATE`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!old) throw new Fail(404, 'Attività non trovata.');
    if ((await c.query('SELECT 1 FROM enrolments WHERE activity_id = $1 LIMIT 1', [old.id])).rows.length) throw new Fail(409, 'Ha già avuto delle iscrizioni, quindi non si può eliminare. Puoi chiudere le iscrizioni.');
    await c.query('DELETE FROM activities WHERE id = $1', [old.id]);
    await logActivity(c, me, 'attività eliminata', old, null);
    return {};
  })],
  // pay = si paga subito, in denaro o con il credito (credit). Altrimenti la quota resta da pagare.
  'POST /api/enrolments': [STAFF, async ({ pool, me, q }) => tx(pool, async c => {
    // La persona resta bloccata fino alla fine: due invii insieme non la iscrivono due volte.
    const p = (await c.query('SELECT id, surname, name FROM people WHERE id = $1 FOR UPDATE', [int(q.person, 1, 2 ** 31 - 1, 'Persona')])).rows[0];
    if (!p) throw new Fail(409, 'La persona scelta non è più in anagrafica.');
    const a = (await c.query(`SELECT ${ACTIVITY} FROM activities a WHERE id = $1 FOR SHARE`, [int(q.activity, 1, 2 ** 31 - 1, 'Attività')])).rows[0];
    if (!a) throw new Fail(409, 'Questa attività non c’è più.');
    if ((await c.query("SELECT 1 FROM enrolments WHERE activity_id = $1 AND person_id = $2 AND st = 'ok'", [a.id, p.id])).rows.length) throw new Fail(409, `${fullName(p)} è già tra gli iscritti.`);
    if (!R.canEnrol(a)) throw new Fail(409, R.isOver(a) ? 'Questa attività è già finita.' : 'Le iscrizioni a questa attività sono chiuse.');
    if (a.members && R.catOn(await cardsOf(c, p.id), R.today()) !== 'socio') throw new Fail(409, `Questa attività è riservata ai soci: ${fullName(p)} oggi non ha una tessera valida.`);
    // Chi ha visto un altro costo deve ricontrollare prima di incassare.
    if (q.price !== a.price) throw new Fail(409, 'Il costo di questa attività è appena cambiato: ricontrolla e riprova.');
    const e = (await c.query('INSERT INTO enrolments (activity_id, person_id, price, user_id) VALUES ($1,$2,$3,$4) RETURNING id, activity_id AS activity, person_id AS person, price', [a.id, p.id, a.price, me.id])).rows[0];
    if (q.pay === true && e.price) await payEnrol(c, me, { ...e, paid: 0 }, q.credit === true);
    await logEnrol(c, me, 'iscrizione', e);
    return { enrolment: await enrolNow(c, e.id) };
  })],
  'POST /api/enrolments/:id/pay': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const e = await lockEnrol(c, id), yes = q.paid === true;
    if (yes ? e.paid >= e.price : !e.paid) return { enrolment: e, lost: 0 };
    const lost = yes ? (await payEnrol(c, me, e, q.credit === true), 0) : await refundEnrol(c, me, e);
    await logEnrol(c, me, !yes ? 'iscrizione non pagata' : q.credit === true ? 'iscrizione pagata con il conto crediti' : 'iscrizione pagata', e);
    return { enrolment: await enrolNow(c, e.id), lost };
  })],
  // Se era pagata, la quota si restituisce per intero.
  'POST /api/enrolments/:id/cancel': [STAFF, async ({ pool, me, id }) => tx(pool, async c => {
    const e = await lockEnrol(c, id);
    const lost = await refundEnrol(c, me, e);
    await c.query("UPDATE enrolments SET st = 'annullata' WHERE id = $1", [e.id]);
    await logEnrol(c, me, 'iscrizione annullata', e);
    return { back: e.paid - e.credit, credit: e.credit, lost };
  })],

  // --- Proshop: articoli venduti senza prenotazione e incassati subito. Una vendita registrata non si annulla ---
  'POST /api/sales/search': [STAFF, async ({ pool, q }) => {
    const r = (await pool.query(`SELECT ${SALE}, p.surname || ' ' || p.name AS who, count(*) OVER () AS n FROM sales s LEFT JOIN people p ON p.id = s.person_id
      WHERE p.search LIKE ALL ($1::text[]) ORDER BY s.id DESC LIMIT 200`, [likes(q.q)])).rows;
    return { total: r[0]?.n ?? 0, sales: r.map(({ n, ...s }) => s) };
  }],
  'POST /api/sales': [STAFF, async ({ pool, me, q }) => tx(pool, async c => {
    if (!isKey(q.key)) throw bad('Vendita non valida.');
    const done = (await c.query(`SELECT ${SALE} FROM sales s WHERE key = $1`, [q.key])).rows[0];
    if (done) return { sale: done }; // già registrata: la risposta si era persa per strada
    const who = await booker(c, { type: 'gioco', person: q.person }), items = [], fisc = (await config(c)).doc.on;
    await addItems(c, q.items, items);
    const total = int(R.artSum({ art: items }), 1, 1e8, 'Totale');
    // La vendita non si può annullare: si usa solo la parte di credito che chi vende ha visto. Il resto si incassa subito.
    const use = q.credit ? int(q.credit, 0, 1e8, 'Credito') : 0;
    if (use && !who) throw bad('Per pagare con il conto crediti scegli chi compra.');
    if (use && use !== Math.min(total, (await lockPurse(c, [who.id]))[who.id] ?? 0)) throw new Fail(409, 'Il credito di questa persona è appena cambiato: ricontrolla e riprova.');
    const company = 'fiscale'; // gli articoli sono sempre di quella fiscale, anche se compra un socio
    const sale = (await c.query(`INSERT INTO sales AS s (key, person_id, items, total, company, user_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${SALE}`, [q.key, who?.id ?? null, JSON.stringify(items), total, company, me.id])).rows[0];
    if (use) await moveCredit(c, me, who.id, -use, { sale: sale.id });
    await paySale(c, me, sale, total - use, fisc);
    await logSale(c, me, 'vendita Proshop', sale);
    return { sale: { ...sale, credit: use, todo: fisc ? total - use : 0 } };
  })],

  // --- scontrini: li stampa la pagina, che è nella stessa rete del registratore. Qui si tiene il conto di cosa è già documentato ---
  'POST /api/receipts/search': [STAFF, async ({ pool }) => {
    const seat = (pl, i, name) => pl?.[i]?.n || name;
    const [todo, docs] = await Promise.all([
      pool.query(`SELECT t.*, b.name, b.pl, b.court, b.date, b.start_min AS start, a.name AS activity, p.surname || ' ' || p.name AS who FROM (
          SELECT booking_id AS booking, player AS i, sale_id AS sale, credit_id AS credit, enrolment_id AS enrol, sum(amount) AS total, max(at) AS at FROM payments WHERE ${TODO} GROUP BY 1, 2, 3, 4, 5 HAVING sum(amount) > 0) t
        LEFT JOIN bookings b ON b.id = t.booking LEFT JOIN sales s ON s.id = t.sale LEFT JOIN credit_moves k ON k.id = t.credit LEFT JOIN enrolments e ON e.id = t.enrol LEFT JOIN activities a ON a.id = e.activity_id LEFT JOIN people p ON p.id = coalesce(s.person_id, k.person_id, e.person_id) ORDER BY t.at DESC LIMIT 200`),
      // back = una quota di questo scontrino è stata restituita o spostata: va annullato.
      pool.query(`SELECT ${RECEIPT}, b.name, b.pl, b.court, b.date AS day, b.start_min AS start, a.name AS activity, p.surname || ' ' || p.name AS who,
          EXISTS (SELECT 1 FROM payments y WHERE y.receipt_id = r.id AND (SELECT sum(amount) FROM payments x WHERE (x.booking_id = y.booking_id AND x.player = y.player OR x.enrolment_id = y.enrolment_id) AND ${TODO}) < 0) AS back
        FROM receipts r LEFT JOIN bookings b ON b.id = r.booking_id LEFT JOIN sales s ON s.id = r.sale_id LEFT JOIN credit_moves k ON k.id = r.credit_id LEFT JOIN enrolments e ON e.id = r.enrolment_id LEFT JOIN activities a ON a.id = e.activity_id LEFT JOIN people p ON p.id = coalesce(s.person_id, k.person_id, e.person_id)
        ORDER BY r.st IN ('stampa','annullo') DESC, back DESC, r.id DESC LIMIT 200`)]);
    return {
      todo: todo.rows.map(({ pl, name, who, ...t }) => ({ ...t, who: t.booking ? seat(pl, t.i, name) : who })),
      done: docs.rows.map(({ pl, name, who, ...r }) => ({ ...r, who: r.booking ? [...new Set(r.lines.map(l => seat(pl, l.i, name)))].join(', ') : who })),
    };
  }],
  // Riserva lo scontrino prima di mandarlo al registratore: due postazioni insieme non possono stamparlo due volte.
  'POST /api/receipts': [STAFF, async ({ pool, me, q }) => tx(pool, async c => {
    // La forma di pagamento serve solo qui: per legge lo scontrino deve riportare quella giusta. Vale per tutto il documento.
    const cfg = await config(c), id = v => int(v, 1, 2 ** 31 - 1, 'Codice'), how = pick(q.how, ['contanti', 'carta'], 'Forma di pagamento');
    if (!cfg.doc.on) throw new Fail(409, 'Il registratore non è attivo: si attiva in Configurazione, Scontrini.');
    const col = q.booking != null ? 'booking_id' : q.sale != null ? 'sale_id' : q.enrol != null ? 'enrolment_id' : 'credit_id', ref = id(q.booking ?? q.sale ?? q.enrol ?? q.credit), b = q.booking != null ? await lockBooking(c, ref) : null;
    const seats = b ? (Array.isArray(q.seats) ? q.seats : []).map(i => int(i, 0, b.pl.length - 1, 'Giocatore')) : [];
    const rows = (await c.query(`SELECT id, player, amount FROM payments WHERE ${col} = $1 AND ($2::int[] IS NULL OR player = ANY ($2)) AND ${TODO} ORDER BY id FOR UPDATE`, [ref, b ? seats : null])).rows;
    const sums = new Map(); for (const r of rows) sums.set(r.player, (sums.get(r.player) ?? 0) + r.amount);
    for (const [i, n] of sums) if (n <= 0) sums.delete(i);
    const mine = rows.filter(r => sums.has(r.player)), total = [...sums.values()].reduce((s, n) => s + n, 0);
    // Chi ha visto un altro importo deve ricontrollare prima di stampare.
    if (!total || q.total !== total) throw new Fail(409, total ? 'L’importo è appena cambiato: ricontrolla e riprova.' : 'Questo scontrino è già stato stampato, oppure non serve più.');
    let lines;
    if (b) lines = await seatLines(c, cfg, b, sums);
    else if (col === 'sale_id') {
      const s = (await c.query('SELECT items, total FROM sales WHERE id = $1', [ref])).rows[0];
      lines = s.total === total ? s.items.map(x => ({ k: 'articoli', t: x.n, q: x.q, c: x.c })) : [{ k: 'articoli', t: 'Articoli', q: 1, c: total }]; // il resto era credito
    } else if (col === 'enrolment_id') {
      const a = (await c.query('SELECT a.name FROM enrolments e JOIN activities a ON a.id = e.activity_id WHERE e.id = $1', [ref])).rows[0];
      lines = [{ k: 'attivita', t: 'Iscrizione ' + a.name, q: 1, c: total }];
    } else lines = [{ k: 'ricariche', t: 'Ricarica conto crediti', q: 1, c: total }];
    lines = lines.map(l => ({ ...l, rep: cfg.doc.dep[l.k] }));
    // Una voce aggiunta dopo aver attivato il registratore non ha ancora il reparto.
    const none = lines.find(l => !l.rep);
    if (none) throw new Fail(409, `Manca il reparto per “${R.DEPS[none.k]}”: lo scrive il gestore in Configurazione, Scontrini.`);
    const card = how === 'carta' ? total : 0;
    const receipt = (await c.query(`INSERT INTO receipts AS r (${col}, lines, total, card, serial, user_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${RECEIPT}`, [ref, JSON.stringify(lines), total, card, cfg.doc.serial, me.id])).rows[0];
    await c.query('UPDATE payments SET receipt_id = $1 WHERE id = ANY ($2)', [receipt.id, mine.map(r => r.id)]);
    await logDoc(c, me, 'scontrino inviato', receipt);
    return { receipt };
  })],
  'POST /api/receipts/:id/void': [STAFF, async ({ pool, me, id }) => tx(pool, async c => {
    const receipt = await lockDoc(c, id, 'emesso');
    await c.query("UPDATE receipts SET st = 'annullo' WHERE id = $1", [receipt.id]);
    await logDoc(c, me, 'annullo inviato', receipt);
    return { receipt };
  })],
  // Esito positivo: lo scontrino è uscito, con il suo numero, oppure è uscito il documento di annullo.
  'POST /api/receipts/:id/done': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const r = await lockDoc(c, id, pick(q.st, ['stampa', 'annullo'], 'Stato'));
    if (r.st === 'stampa') await c.query("UPDATE receipts SET st = 'emesso', z = $2, n = $3, date = $4 WHERE id = $1", [r.id, int(q.z, 1, 9999, 'Numero di chiusura'), int(q.n, 1, 9999, 'Numero dello scontrino'), date(q.date)]);
    else {
      // I suoi incassi tornano senza scontrino: ciò che non è stato restituito si può ristampare.
      await c.query("UPDATE receipts SET st = 'annullato' WHERE id = $1", [r.id]);
      await c.query('UPDATE payments SET receipt_id = NULL WHERE receipt_id = $1', [r.id]);
    }
    await logDoc(c, me, r.st === 'stampa' ? 'scontrino stampato' : 'scontrino annullato', r);
    return {};
  })],
  // Esito negativo: dalla stampante non è uscito nulla, tutto torna come prima dell'invio.
  'POST /api/receipts/:id/fail': [STAFF, async ({ pool, me, q, id }) => tx(pool, async c => {
    const r = await lockDoc(c, id, pick(q.st, ['stampa', 'annullo'], 'Stato'));
    if (r.st === 'annullo') await c.query("UPDATE receipts SET st = 'emesso' WHERE id = $1", [r.id]);
    else {
      await c.query('UPDATE payments SET receipt_id = NULL WHERE receipt_id = $1', [r.id]);
      await c.query('DELETE FROM receipts WHERE id = $1', [r.id]);
    }
    await logDoc(c, me, 'scontrino non uscito', r);
    return {};
  })],

  // --- conto crediti: si spende nelle prenotazioni e nel Proshop. Si ricarica pagando subito, e il gestore può regalare una percentuale in più. Una ricarica registrata non si annulla ---
  'POST /api/credits/search': [STAFF, async ({ pool, q }) => {
    // Il saldo dopo ogni movimento si calcola prima di cercare, su tutti i movimenti della persona.
    const r = (await pool.query(`${MOVES}
      WHERE p.search LIKE ALL ($1::text[]) ORDER BY k.id DESC LIMIT 200`, [likes(q.q)])).rows;
    return { total: r[0]?.n ?? 0, credits: r.map(({ n, ...k }) => k) };
  }],
  'POST /api/credits': [STAFF, async ({ pool, me, q }) => tx(pool, async c => {
    if (!isKey(q.key)) throw bad('Ricarica non valida.');
    const paid = int(q.paid, 1, 1e6, 'Importo');
    // La persona resta bloccata fino alla fine: due invii uguali insieme sono una ricarica sola.
    const p = (await c.query('SELECT id FROM people WHERE id = $1 FOR UPDATE', [int(q.person, 1, 2 ** 31 - 1, 'Persona')])).rows[0];
    if (!p) throw new Fail(409, 'La persona scelta non è più in anagrafica.');
    const balance = async () => (await c.query('SELECT coalesce(sum(amount), 0) AS n FROM credit_moves WHERE person_id = $1', [p.id])).rows[0].n;
    const done = (await c.query(`SELECT ${CREDIT} FROM credit_moves k WHERE key = $1`, [q.key])).rows[0];
    if (done) return { credit: done, balance: await balance() }; // già registrata: la risposta si era persa per strada
    await onlyMember(c, p.id);
    const cfg = await config(c), bonus = R.creditBonus(cfg, paid);
    // Chi ha visto un altro sconto deve ricontrollare prima di incassare.
    if (q.bonus !== bonus) throw new Fail(409, 'Lo sconto è appena cambiato: ricontrolla e riprova.');
    // È un incasso della sola cifra pagata, sempre dell'azienda dei soci: quindi senza scontrino.
    const credit = (await c.query(`INSERT INTO credit_moves AS k (key, person_id, kind, amount, paid, bonus, pct, company, user_id) VALUES ($1,$2,'ricarica',$3,$4,$5,$6,'soci',$7) RETURNING ${CREDIT}`,
      [q.key, p.id, paid + bonus, paid, bonus, cfg.credit.pct, me.id])).rows[0];
    await c.query("INSERT INTO payments (credit_id, amount, user_id, company) VALUES ($1,$2,$3,'soci')", [credit.id, paid, me.id]);
    await c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [randomUUID(), me.id, 'ricarica del conto', { credit: credit.id, person: p.id }]);
    return { credit, balance: await balance() };
  })],
  // Rettifica a mano: aggiunge (amount positivo) o toglie credito senza denaro. Non passa da payments, quindi resta fuori da incassi, bilancio e scontrini.
  'POST /api/credits/adjust': [['gestore'], async ({ pool, me, q }) => tx(pool, async c => {
    if (!isKey(q.key)) throw bad('Rettifica non valida.');
    const amount = int(q.amount, -1e6, 1e6, 'Importo'), note = text(q.note, 100, 'Scrivi una descrizione.'), person = int(q.person, 1, 2 ** 31 - 1, 'Persona');
    if (!amount) throw bad('Importo non valido.');
    const had = (await lockPurse(c, [person]))[person] ?? 0;
    if (!(await c.query('SELECT 1 FROM people WHERE id = $1', [person])).rows[0]) throw new Fail(409, 'La persona scelta non è più in anagrafica.');
    const done = (await c.query(`SELECT ${CREDIT} FROM credit_moves k WHERE key = $1`, [q.key])).rows[0];
    if (done) return { credit: done, balance: had }; // già registrata: la risposta si era persa per strada
    if (amount > 0) await onlyMember(c, person);
    if (had + amount < 0) throw new Fail(409, 'Sul conto non c’è abbastanza credito da togliere: ricontrolla e riprova.');
    const credit = (await c.query(`INSERT INTO credit_moves AS k (key, person_id, kind, amount, note, user_id) VALUES ($1,$2,'rettifica',$3,$4,$5) RETURNING ${CREDIT}`, [q.key, person, amount, note, me.id])).rows[0];
    await c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [randomUUID(), me.id, 'rettifica del conto', { credit: credit.id, person, amount }]);
    return { credit, balance: had + amount };
  })],

  // --- tessere: i tipi li decide il gestore, le vende anche la segreteria ---
  'GET /api/card-types': [STAFF, async ({ pool }) => ({ types: (await pool.query('SELECT * FROM card_types ORDER BY active DESC, lower(name), id')).rows })],
  'POST /api/card-types': [['gestore'], async ({ pool, me, q }) => tx(pool, async c => {
    const t = readType(q); notPast(t);
    const row = (await c.query('INSERT INTO card_types (name, price, expires, active) VALUES ($1,$2,$3,$4) RETURNING *', [t.name, t.price, t.expires, t.active])).rows[0];
    await c.query('INSERT INTO audit (op, user_id, action, after) VALUES ($1,$2,$3,$4)', [randomUUID(), me.id, 'tipo di tessera inserito', { type: row }]);
    return { type: row };
  })],
  'POST /api/card-types/:id': [['gestore'], async ({ pool, me, q, id }) => tx(pool, async c => {
    const t = readType(q), old = (await c.query('SELECT * FROM card_types WHERE id = $1 FOR UPDATE', [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!old) throw new Fail(404, 'Tipo di tessera non trovato.');
    if (t.expires !== old.expires) notPast(t);
    const row = (await c.query('UPDATE card_types SET name = $2, price = $3, expires = $4, active = $5 WHERE id = $1 RETURNING *', [old.id, t.name, t.price, t.expires, t.active])).rows[0];
    await c.query('INSERT INTO audit (op, user_id, action, before, after) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), me.id, 'tipo di tessera modificato', { type: old }, { type: row }]);
    return { type: row };
  })],
  'POST /api/memberships/search': [STAFF, async ({ pool, q }) => {
    const r = (await pool.query(`SELECT ${CARD}, p.surname || ' ' || p.name AS who, count(*) OVER () AS n FROM memberships m LEFT JOIN people p ON p.id = m.person_id
      WHERE p.search LIKE ALL ($1::text[]) ORDER BY m.id DESC LIMIT 200`, [likes(q.q)])).rows;
    return { total: r[0]?.n ?? 0, cards: r.map(({ n, ...m }) => m) };
  }],
  'POST /api/memberships': [STAFF, async ({ pool, me, q }) => tx(pool, async c => {
    // La persona resta bloccata fino alla fine: due vendite insieme non possono darle due tessere.
    const p = (await c.query('SELECT id FROM people WHERE id = $1 FOR UPDATE', [int(q.person, 1, 2 ** 31 - 1, 'Persona')])).rows[0];
    if (!p) throw new Fail(409, 'La persona scelta non è più in anagrafica.');
    const t = (await c.query('SELECT * FROM card_types WHERE id = $1 AND active FOR SHARE', [int(q.type, 1, 2 ** 31 - 1, 'Tipo di tessera')])).rows[0];
    if (!t) throw new Fail(409, 'Questa tessera non è più in vendita.');
    const start = date(q.start), end = t.expires, now = R.today();
    // Chi ha visto un altro costo o un'altra scadenza deve ricontrollare prima di incassare.
    if (q.price !== t.price || q.end !== end) throw new Fail(409, 'Costo o scadenza di questa tessera sono appena cambiati: ricontrolla e riprova.');
    if (end < now) throw new Fail(409, 'Questa tessera è scaduta: il gestore deve aggiornare la data in Configurazione.');
    if (start > end) throw bad(`Questa tessera scade il ${itD(end)}: l’inizio deve essere prima.`);
    if (start < R.add(now, -366)) throw bad('La tessera può iniziare al massimo un anno fa.');
    if (start > R.add(now, 366)) throw bad('La tessera può iniziare al massimo tra un anno.');
    const x = (await c.query(`SELECT start_date AS s, end_date AS e FROM memberships WHERE person_id = $1 AND st = 'ok' AND start_date <= $3 AND end_date >= $2 ORDER BY start_date LIMIT 1`, [p.id, start, end])).rows[0];
    if (x) throw new Fail(409, `Ha già una tessera valida dal ${itD(x.s)} al ${itD(x.e)}.`);
    // La scheda completata durante la vendita si salva con la tessera: o tutte e due, o nessuna.
    const who = q.details ? await savePerson(c, me, p.id, q.details) : (await c.query(`SELECT ${PERSON} FROM people WHERE id = $1`, [p.id])).rows[0], miss = R.missingForCard(person(who));
    if (miss.length) throw bad(`Per la tessera ${miss.length > 1 ? 'mancano' : 'manca'}: ${miss.map(x => x[1]).join(', ')}.`);
    const m = (await c.query(`INSERT INTO memberships AS m (person_id, type_id, name, price, start_date, end_date, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${CARD}`, [p.id, t.id, t.name, t.price, start, end, me.id])).rows[0];
    await payCard(c, me, m, m.price);
    await logCard(c, me, 'tessera venduta', m);
    return { card: m };
  })],
  /** Il modulo da firmare: i dati della persona sono quelli di adesso, la tessera è quella venduta. */
  'GET /api/memberships/:id/form.pdf': [STAFF, async ({ pool, id }) => {
    const m = (await pool.query(`SELECT ${CARD} FROM memberships m WHERE id = $1`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!m) throw new Fail(404, 'Tessera non trovata.');
    if (m.st !== 'ok') throw new Fail(409, 'Questa tessera è stata annullata.');
    const [{ rows: [who] }, { rows: [{ data, logo }] }] = await Promise.all([
      pool.query('SELECT surname, name, birth, birth_place, cf, address, cap, city, prov, phone, email FROM people WHERE id = $1', [m.person]),
      pool.query("SELECT data, logo FROM companies WHERE id = 'soci'")]);
    if (!who) throw new Fail(409, 'Questa persona non è più in anagrafica.');
    return { file: { type: 'application/pdf', name: pdfName('tesseramento-' + fullName(who)), body: await memberForm({ co: data, logo, m, who }) } };
  }],
  'POST /api/memberships/:id/cancel': [STAFF, async ({ pool, me, id }) => tx(pool, async c => {
    const m = (await c.query(`UPDATE memberships m SET st = 'annullata' WHERE id = $1 AND st = 'ok' RETURNING ${CARD}`, [int(+id, 1, 2 ** 31 - 1, 'Codice')])).rows[0];
    if (!m) throw new Fail(409, 'Questa tessera è già stata annullata.');
    await payCard(c, me, m, -m.price);
    await logCard(c, me, 'tessera annullata', m);
    return { card: m };
  })],

  // --- giocatore: degli altri vede solo gli orari occupati ---
  'GET /api/play': [['giocatore'], async ({ pool, me, q }) => {
    // Anche i dati di chi legge: senza una scheda, cambiarli non lascia traccia nel registro del circolo.
    const t = R.today(), v = t + await version(pool) + createHash('sha256').update(`${me.who} ${me.fresh} ${me.person_id} ${me.sports}`).digest('hex').slice(0, 8);
    if (q.v === v) return { same: true };
    const cfg = await config(pool), cards = await cardsOf(pool, me.person_id);
    const r = await pool.query(`SELECT ${COLS} FROM bookings WHERE date >= $1 AND (user_id = $3 OR date <= $2) AND st <> 'annullata' ORDER BY date, start_min`, [t, R.add(t, cfg.adv), me.id]);
    const { doc, ...pub } = cfg; // il registratore riguarda solo la segreteria
    // Il conto crediti compare ai soci che l'hanno usato almeno una volta, e a chi non è più socio finché gli resta del credito.
    const sum = (await pool.query('SELECT sum(amount) AS n FROM credit_moves WHERE person_id = $1', [me.person_id])).rows[0].n, purse = sum || R.catOn(cards, t) === 'socio' ? sum : null;
    return { v, cfg: pub, mycards: cards, likes: me.sports, who: me.who, share: me.fresh, need: !me.fresh && !me.person_id, purse, b: r.rows.filter(b => R.live(b) || b.by === me.id).map(b => b.by === me.id ? { ...b, mine: true }
      : { id: 'x' + b.id, court: b.court, date: b.date, start: b.start, dur: b.dur, st: 'ok' }) };
  }],
  // I propri dati. Il giocatore cambia solo telefono e indirizzo: nome, nascita ed email dicono chi è, e li corregge la segreteria.
  'GET /api/play/me': [['giocatore'], async ({ pool, me }) => ({ me: mine(await myData(pool, me)) })],
  'POST /api/play/me': [['giocatore'], async ({ pool, me, q }) => tx(pool, async c => {
    const { own, ...old } = person(await myData(c, me, 'FOR UPDATE'));
    if (own) {
      const now = readOwn({ ...old, ...q, email: old.email });
      // Un accesso che il circolo vedeva già resta visibile (asked) anche ora che ha dei dati.
      await c.query('UPDATE users SET asked = asked OR profile IS NULL, profile = $2, data = $2, name = $3, phone = CASE WHEN person_id IS NULL THEN $4 ELSE phone END WHERE id = $1', [me.id, now, `${now.name} ${now.surname}`.slice(0, 60), now.phone]);
      return { me: mine({ ...now, own }) };
    }
    const p = { ...old, rev: q.rev, phone: realPhone(text(q.phone, 25, 'Scrivi il telefono.')) };
    for (const [k, l] of [['address', 'via e numero civico'], ['cap', 'CAP'], ['city', 'comune'], ['prov', 'provincia']]) p[k] = text(q[k], 120, `Manca ancora: ${l}.`);
    const row = await savePerson(c, me, old.id, p);
    await c.query('UPDATE users SET phone = $2 WHERE id = $1', [me.id, row.phone]);
    // Anche nella copia di TheClub, se c'è.
    const { data } = (await c.query('SELECT data FROM users WHERE id = $1', [me.id])).rows[0];
    if (data) { for (const k of ['phone', 'address', 'cap', 'city', 'prov']) data[k] = row[k]; data.search = CF.searchText(data); await c.query('UPDATE users SET data = $2 WHERE id = $1', [me.id, data]); }
    return { me: mine(row) };
  })],
  // Gli sport da mostrargli. È una sua preferenza di TheClub: vale in ogni circolo e il circolo non la vede. Non limita ciò che può prenotare.
  'POST /api/play/sports': [['giocatore'], async ({ pool, me, q }) => {
    const likes = readLikes(q.sports);
    await pool.query('UPDATE users SET sports = $2 WHERE id = $1', [me.id, likes]);
    return { likes };
  }],
  // I movimenti del proprio conto crediti. La descrizione di una rettifica è un appunto del gestore: il giocatore non la riceve.
  'GET /api/play/credit': [['giocatore'], async ({ pool, me }) => {
    const r = (await pool.query(`${MOVES}\n      WHERE k.person = $1 ORDER BY k.id DESC LIMIT 200`, [me.person_id])).rows;
    return { moves: r.map(({ id, kind, amount, paid, bonus, pct, at, balance, sale, enrol, rate, court, date, start, activity, course }) => ({ id, kind, amount, paid, bonus, pct, at, balance, sale, enrol, rate, court, date, start, activity, course })) };
  }],
  'POST /api/play': [['giocatore'], async ({ pool, me, q }) => tx(pool, async c => {
    const cfg = await config(c, KEEP), f = readForm(cfg, { ...q, type: 'gioco' }, [date(q.date)]), t = R.today();
    f.date = date(q.date);
    if (f.date > R.add(t, cfg.adv)) throw bad(`Puoi prenotare fino a ${cfg.adv} giorni prima.`);
    if (R.instant(f.date, f.start) <= Date.now()) throw bad('Quest’ora è già passata.');
    const shut = shutWhy(cfg, f);
    if (shut) throw new Fail(409, shut);
    const fixed = R.turnProblem(cfg, f);
    if (fixed) throw new Fail(409, fixed); // 409: la regola può essere cambiata mentre il giocatore sceglieva
    if (!R.playerDurations(cfg, f.sport, f.date, f.start).includes(f.dur)) throw bad('Durata non disponibile.');
    const np = readNp(q, f.sport);
    if (await findClash(c, f)) throw new Fail(409, 'Qualcuno ha appena prenotato questo campo. Scegline un altro.');
    if (cfg.fill) {
      // Due giocatori insieme sullo stesso campo: il secondo aspetta e vede la prenotazione del primo.
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`campo ${f.court} ${f.date}`]);
      const near = (await c.query(`SELECT ${COLS} FROM bookings WHERE court = $1 AND date = $2 AND st IN ('ok','assente')`, [f.court, f.date])).rows, gap = R.gapProblem(cfg, near, f);
      if (gap) throw new Fail(409, gap);
    }
    // Con la scheda collegata la prenotazione è di quella persona, come quelle fatte in segreteria.
    const card = await joinClub(c, me, q.share, q.mine), who = await booker(c, { type: 'gioco', person: card }), name = who ? fullName(who) : me.name;
    f.cat = R.catOn(await cardsOf(c, card), f.date);
    return { b: { ...await insert(c, randomUUID(), me, { ...f, name, person: who?.id ?? null, phone: who?.phone || me.phone, by: me.id, price: R.price(cfg, f.court, f.sport, f.cat, f.start, f.dur, np), light: R.light(cfg, f.court, f.sport, f.start, f.dur), pl: players(name, np) }), mine: true } };
  }).catch(async e => {
    // La segreteria ora vede il suo accesso, e può collegarlo alla scheda.
    if (e.asked) await pool.query('UPDATE users SET asked = true WHERE id = $1', [me.id]);
    throw e;
  })],
  'POST /api/play/:id/cancel': [['giocatore'], async ({ pool, me, id }) => tx(pool, async c => {
    const cfg = await config(c), b = await lockBooking(c, +id);
    if (b.by !== me.id) throw new Fail(404, 'Prenotazione non trovata.');
    if (b.st !== 'ok') throw new Fail(409, 'Questa prenotazione è già stata disdetta.');
    if (R.instant(b.date, b.start) <= Date.now()) throw new Fail(409, 'L’ora è già iniziata: chiama la segreteria.');
    // Passato il termine può annullare solo il circolo. Lo stato "tardiva" resta per le disdette fatte quando era ancora possibile.
    if (R.isLate(cfg, b)) throw new Fail(409, `Mancano meno di ${cfg.free} ore: la prenotazione non si può più disdire.`);
    await change(c, randomUUID(), me, 'disdetta', b, { st: 'annullata' });
    return {};
  })],

  'POST /api/password': [ALL, async ({ pool, me, q, token }) => {
    const u = (await pool.query('SELECT pass FROM users WHERE id = $1', [me.id])).rows[0], next = password(q.next);
    if (!await A.verify(String(q.current ?? '').slice(0, 200), u.pass)) throw bad('La password attuale non è corretta.');
    if (q.current === next) throw bad('Scegli una password diversa da quella attuale.');
    const pass = await A.hash(next);
    return tx(pool, async c => {
      await c.query('UPDATE users SET pass = $2, must_change = false WHERE id = $1', [me.id, pass]);
      await c.query('DELETE FROM sessions WHERE user_id = $1', [me.id]);
      return { cookie: await A.openSession(c, me.id) };
    });
  }],
};
