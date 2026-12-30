// Regole del circolo, usate sia dal server sia dalle pagine.
// Date: testo "AAAA-MM-GG". Ore: minuti dalla mezzanotte. Importi: centesimi.
export const SLOT = 30;
export const TZ = 'Europe/Rome';
/** Campi di partenza. Quelli veri stanno nella configurazione del circolo (cfg.courts) e li decide il gestore. */
const START_COURTS = [
  { id: 't1', n: 'Tennis 1', sp: ['tennis'] }, { id: 't2', n: 'Tennis 2', sp: ['tennis'] },
  { id: 'm1', n: 'Multisport 1', sp: ['tennis', 'calcio'] }, { id: 'm2', n: 'Multisport 2', sp: ['tennis', 'calcio'] },
  { id: 'p1', n: 'Padel 1', sp: ['padel'] }, { id: 'p2', n: 'Padel 2', sp: ['padel'] }, { id: 'p3', n: 'Padel 3', sp: ['padel'] },
  { id: 's1', n: 'Squash', sp: ['squash'] },
];
// pl = quante quote, una per giocatore: la prima è quella proposta. Nel calcio a 5 la quota è unica e la paga chi prenota. dbl = singolo e doppio hanno tariffe diverse.
export const SPORTS = {
  tennis: { n: 'Tennis', pl: [2, 4], dbl: true }, padel: { n: 'Padel', pl: [4] },
  calcio: { n: 'Calcio a 5', pl: [1] }, squash: { n: 'Squash', pl: [2] },
};
export const TYPES = { gioco: 'Prenotazione', lezione: 'Lezione', torneo: 'Torneo', manutenzione: 'Manutenzione', corso: 'Corso', chiusura: 'Chiusura' };
/** Tipi che occupano il campo senza che nessuno ci giochi: se il circolo chiude non vanno spostati. */
export const NO_PLAY = ['manutenzione', 'chiusura'];
/** Categorie delle prenotazioni continuative. */
export const SERIES = { gioco: 'Normale', corso: 'Corso', chiusura: 'Chiusura' };
/** Prenotazioni che si possono fare insieme, con una sola conferma. */
export const SERIES_MAX = 500;
/** Persone che possono prendere la stessa lezione. */
export const LESSON_MAX = 4;
/** Tipi in cui si gioca: il campo deve essere adatto allo sport. */
export const isPlay = type => ['gioco', 'lezione', 'corso'].includes(type);
export const ROLES = { gestore: 'Gestore', segreteria: 'Segreteria', giocatore: 'Giocatore' };

// Valori di partenza: durate decise da Luca, tutto il resto è di esempio finché il gestore non lo conferma.
export const defaultConfig = () => ({
  name: 'Circolo di prova', checked: false, // addr e city, via e città per i giocatori, mancano finché il gestore non le scrive
  open: 480, close: 1380, wopen: 480, wclose: 1380, sera: 1080, luci: 1020, adv: 14, free: 24, closed: [],
  courts: structuredClone(START_COURTS), // nell'ordine del calendario: [{ id, n: nome, sp: sport, off: true se tolto }]
  about: {}, // descrizione dei campi per i giocatori: { campo: { fondo, cop: 'si' o 'no', luci: 'si' = comprese nella tariffa, 'no' = a parte } }
  // closed = chiusure del circolo: [{ id, from, to: primo e ultimo giorno, start, end: ore di chiusura in ognuno di quei giorni, assenti se è chiuso tutto il giorno }]
  slots: [], // turni fissi per i giocatori: [{ id, sport, days: giorni della settimana (0 = domenica), turns: [[inizio, fine]...] }]
  fill: false, // tappabuchi: i giocatori non possono lasciare 30 minuti vuoti accanto alla loro prenotazione
  doc: { on: false, ip: '', tls: false, serial: '', dep: { campo: 0, lezioni: 0, articoli: 0, ricariche: 0, attivita: 0 } }, // registratore telematico; dep = reparto, che ne decide l'IVA
  credit: { pct: 0 }, // sconto sulle ricariche del conto, in percentuale
  sp: {
    tennis: { dur: 60, ext: true, gs: 14, ge: 20, ss: 18, se: 24, dgs: 20, dge: 28, dss: 24, dse: 32, l: 4 }, // d... = doppio
    padel: { dur: 90, ext: false, gs: 32, ge: 40, ss: 40, se: 52, l: 4 },
    calcio: { dur: 90, ext: true, gs: 70, ge: 80, ss: 85, se: 100, l: 8 },
    squash: { dur: 60, ext: false, gs: 10, ge: 14, ss: 12, se: 16, l: 0 },
  },
  // Lezioni: euro a persona per un'ora, con 1, 2, 3 o 4 persone. 0 = non si può prenotare.
  les: Object.fromEntries(Object.keys(SPORTS).map(k => [k, { socio: [0, 0, 0, 0], esterno: [0, 0, 0, 0] }])),
});

// ---------- campi ----------
export const COURTS_MAX = 40;
/** Abbonamento di un circolo a TheClub, compreso l'ultimo giorno: [codice, scritta]. Per ora si vede soltanto: alla scadenza non si blocca nulla. */
export function subState({ start, end }, now = today()) {
  if (!start || !end) return ['vuoto', 'Da impostare'];
  if (now < start) return ['prima', 'Non ancora iniziato'];
  if (now > end) return ['scaduto', 'Scaduto'];
  return add(now, 30) >= end ? ['quasi', 'In scadenza'] : ['attivo', 'Attivo'];
}
/** Campi in uso. Quelli tolti restano in cfg.courts, perché le prenotazioni passate ne mostrino il nome. */
export const courts = cfg => cfg.courts.filter(c => !c.off);
export const court = (cfg, id) => cfg.courts.find(c => c.id === id);
export const courtName = (cfg, id) => court(cfg, id)?.n ?? '';
/** Sport che si possono praticare nel circolo, nell'ordine di SPORTS. */
export const sportsOf = cfg => Object.keys(SPORTS).filter(k => courts(cfg).some(c => c.sp.includes(k)));
/** Sport del circolo da mostrare a un giocatore: quelli che gli interessano (likes), o tutti se non ha scelto o se qui non ce n'è nessuno. */
export function sportsFor(cfg, likes) {
  const all = sportsOf(cfg), his = all.filter(k => likes.includes(k));
  return his.length ? his : all;
}
/** Nome ripulito di un campo, oppure { error }. Due campi in uso non possono avere lo stesso. */
function readCourtName(cfg, v, id) {
  const n = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!n || n.length > 40) return { error: 'Scrivi un nome, al massimo 40 caratteri.' };
  if (courts(cfg).some(c => c.id !== id && c.n.toLowerCase() === n.toLowerCase())) return { error: 'C’è già un campo con questo nome.' };
  return { n };
}
/** Campo nuovo (senza id) o modificato: { id, n, sp, after }, dove after è il campo che lo precede nel calendario, '' se è il primo. */
function setCourt(next, q) {
  const old = q?.id == null ? null : court(next, q.id);
  if (q?.id != null && (!old || old.off)) return 'Questo campo non c’è più.';
  const { n, error } = readCourtName(next, q?.n, q?.id), sp = Object.keys(SPORTS).filter(k => Array.isArray(q?.sp) && q.sp.includes(k));
  if (error) return error;
  if (!sp.length) return 'Scegli almeno uno sport.';
  if (!old && next.courts.length >= COURTS_MAX) return `Si possono inserire al massimo ${COURTS_MAX} campi.`;
  const rest = next.courts.filter(c => c !== old), at = q.after ? rest.findIndex(c => c.id === q.after) : -1;
  if (q.after && at < 0) return 'Scegli la posizione.';
  const id = old?.id ?? 'c' + (Math.max(0, ...next.courts.map(c => /^c(\d+)$/.exec(c.id)?.[1] ?? 0)) + 1);
  rest.splice(at + 1, 0, { id, n, sp });
  next.courts = rest;
  return '';
}

// ---------- date e ore ----------
const p2 = n => String(n).padStart(2, '0');
export const hm = m => p2(Math.floor(m / 60)) + ':' + p2(m % 60);
export const day = k => new Date(k + 'T12:00:00Z');
export const isDate = k => typeof k === 'string' && /^20\d\d-\d\d-\d\d$/.test(k) && !isNaN(day(k)) && day(k).toISOString().slice(0, 10) === k;
export const add = (k, n) => { const d = day(k); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Sabato e domenica hanno orari propri. I festivi infrasettimanali seguono quelli del loro giorno. */
export const isWeekend = k => day(k).getUTCDay() % 6 === 0;
export const hours = (cfg, k) => isWeekend(k) ? { open: cfg.wopen, close: cfg.wclose } : { open: cfg.open, close: cfg.close };
const mergeSpans = xs => xs.sort((x, y) => x[0] - y[0]).reduce((o, [a, z]) => { const l = o.at(-1); if (l && a <= l[1]) l[1] = Math.max(l[1], z); else o.push([a, z]); return o; }, []);
/** Ore di chiusura straordinaria di un giorno, [[inizio, fine]...], unendo quelle che si toccano. */
const shutSpans = (cfg, k) => mergeSpans(cfg.closed.filter(c => c.from <= k && k <= c.to).map(c => [c.start ?? 0, c.end ?? 1440]));
/** Le stesse, limitate all'orario di apertura: quelle da mostrare. */
export function shutOn(cfg, k) {
  const { open, close } = hours(cfg, k);
  return shutSpans(cfg, k).map(([a, z]) => [Math.max(a, open), Math.min(z, close)]).filter(([a, z]) => a < z);
}
/** Ore in cui il circolo è davvero aperto quel giorno, tolte le chiusure. */
export function openSpans(cfg, k) {
  const { open, close } = hours(cfg, k), o = [];
  let t = open;
  for (const [a, z] of shutOn(cfg, k)) { if (a > t) o.push([t, a]); t = z; }
  if (t < close) o.push([t, close]);
  return o;
}
/** Chiuso per tutto il giorno. */
export const isClosed = (cfg, k) => !openSpans(cfg, k).length;
/** Le chiusure di alcune ore, per esempio "dalle 14:00 alle 18:00". */
export const shutText = (cfg, k) => shutOn(cfg, k).map(([a, z]) => `dalle ${hm(a)} alle ${hm(z)}`).join(' e ');
/** Tocca una chiusura straordinaria. */
export const inShut = (cfg, { date, start, dur }) => shutSpans(cfg, date).some(([a, z]) => start < z && start + dur > a);
/** Perché quell'orario cade in una chiusura, oppure ''. */
export const shutProblem = (cfg, b) => !inShut(cfg, b) ? '' : `Quel giorno il circolo è chiuso${isClosed(cfg, b.date) ? '' : ' ' + shutText(cfg, b.date)}.`;
/** Controlla una chiusura nuova (senza id) o modificata. Restituisce { shut } oppure { error }. */
export function readShut(cfg, q) {
  if (q?.id != null && !cfg.closed.some(c => c.id === q.id)) return { error: 'Questa chiusura è stata eliminata.' };
  if (!isDate(q?.from) || !isDate(q.to)) return { error: 'Scegli il primo e l’ultimo giorno di chiusura.' };
  const { from, to } = q, part = q.start != null || q.end != null;
  if (to < from) return { error: 'L’ultimo giorno non può essere prima del primo.' };
  if (to < today()) return { error: 'Questi giorni sono già passati.' };
  if (to > add(from, 366)) return { error: 'Una chiusura può durare al massimo un anno.' };
  const shut = { id: q.id ?? Math.max(0, ...cfg.closed.map(c => c.id)) + 1, from, to };
  if (part) {
    const { start, end } = q;
    if (![start, end].every(m => Number.isInteger(m) && m >= 0 && m <= 1440 && m % SLOT === 0)) return { error: 'Gli orari vanno di 30 in 30 minuti.' };
    if (end <= start) return { error: 'L’ora di fine deve essere dopo quella di inizio.' };
    let d = from; while (d <= to) { const h = hours(cfg, d); if (start < h.close && end > h.open) break; d = add(d, 1); }
    if (d > to) return { error: 'In quelle ore il circolo è già chiuso.' };
    Object.assign(shut, { start, end });
  }
  if (cfg.closed.some(c => c.id !== shut.id && ['from', 'to', 'start', 'end'].every(k => c[k] === shut[k]))) return { error: 'C’è già una chiusura uguale.' };
  return { shut };
}
const wall = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Data e minuti segnati dall'orologio del circolo in un dato istante. */
export function clock(t = Date.now()) {
  const p = Object.fromEntries(wall.formatToParts(t).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}
export const today = () => clock().date;
/** Istante (ms) che corrisponde a data e ora del circolo, con ora legale e solare. */
export function instant(date, min) {
  const [y, m, d] = date.split('-').map(Number), goal = Date.UTC(y, m - 1, d, 0, min);
  let t = goal;
  for (let i = 0; i < 2; i++) {
    const c = clock(t), [cy, cm, cd] = c.date.split('-').map(Number);
    t += goal - Date.UTC(cy, cm - 1, cd, 0, c.min);
  }
  return t;
}
export const isLate = (cfg, b, now = Date.now()) => instant(b.date, b.start) - now < cfg.free * 36e5;

// ---------- prezzi e quote ----------
/** Tariffa in un certo giorno: socio con una tessera valida, altrimenti esterno. cards = [{s, e}], primo e ultimo giorno. */
export const catOn = (cards, date) => cards.some(m => m.s <= date && date <= m.e) ? 'socio' : 'esterno';
/** Doppio, per gli sport che lo distinguono dal singolo. Conta il numero di giocatori: 2 o 4. */
export const isDouble = (sport, np) => !!SPORTS[sport].dbl && np > 2;
export const formatName = np => np > 2 ? 'Doppio' : 'Singolo';
/** Descrizione di un campo: ciò che il gestore non ha indicato è ''. */
/** Lunghezza massima di indirizzo e città del circolo. */
export const PLACE = { addr: 100, city: 60 };
/** Dimensione massima della foto del circolo. La pagina rimpicciolisce l'immagine finché ci sta. */
export const PHOTO_MAX = 600_000;
export const about = (cfg, id) => ({ fondo: '', cop: '', luci: '', ...cfg.about[id] });
export const FLOORS = ['Terra rossa', 'Erba sintetica', 'Erba naturale', 'Cemento', 'Resina', 'Sintetico', 'Moquette', 'Parquet'];
/** Costo della luce su un campo per lo sport: nulla dove è compresa nella tariffa. */
export const lightCost = (cfg, court, sport) => about(cfg, court).luci === 'si' ? 0 : Math.round(cfg.sp[sport].l * 100);
/** Luce compresa nel prezzo: secondo l'orario, oppure come ha scelto la segreteria (set = true o false). */
export const light = (cfg, court, sport, start, dur, set) => set ?? start + dur > cfg.luci ? lightCost(cfg, court, sport) : 0;
/** Luce di una prenotazione old che cambia solo campo: resta quella concordata, se sul nuovo campo costa uguale. */
export const keepLight = (cfg, old, court) => lightCost(cfg, old.court, old.sport) === lightCost(cfg, court, old.sport) ? old.light : light(cfg, court, old.sport, old.start, old.dur, old.light_set);
/** Prezzo del campo, senza la luce. */
export function fee(cfg, sport, cat, start, dur, np) {
  const r = cfg.sp[sport], e = r[(isDouble(sport, np) ? 'd' : '') + (start >= cfg.sera ? 's' : 'g') + (cat === 'socio' ? 's' : 'e')];
  return Math.round(e * 100 * dur / r.dur / 50) * 50;
}
export const price = (cfg, court, sport, cat, start, dur, np, set) => fee(cfg, sport, cat, start, dur, np) + light(cfg, court, sport, start, dur, set);
/**
 * Prezzo di una prenotazione old che diventa f, con np quote: { price, light, rate }. Ciò che era già concordato resta, se non cambia nulla che lo determina.
 * rate = tariffa concordata di una continuativa: segue la durata e resta anche cambiando giorno, ora e campo, finché non cambiano chi prenota o lo sport.
 */
export function reprice(cfg, old, f, np) {
  const g = old.type === f.type && old.sport === f.sport && isDouble(old.sport, old.pl.length) === isDouble(f.sport, np);
  const same = g && ['cat', 'dur', 'start'].every(k => old[k] === f[k]), deal = old.rate != null;
  const rate = deal && g && (old.person ?? null) === (f.person ?? null) && (f.person || old.name === f.name) ? f.dur === old.dur ? old.rate : Math.round(old.rate * f.dur / old.dur / 50) * 50 : null;
  const lit = same ? keepLight(cfg, old, f.court) : light(cfg, f.court, f.sport, f.start, f.dur, old.light_set);
  return { price: (rate ?? (same && !deal ? old.price - old.light : fee(cfg, f.sport, f.cat, f.start, f.dur, np))) + lit, light: lit, rate };
}
/** Lezione: quanto paga una persona della categoria cat, se la prendono in np. 0 = senza tariffa, non si prenota. */
export const lessonFee = (cfg, sport, cat, np, dur) => Math.round(cfg.les[sport][cat][np - 1] * 100 * dur / 60);
/** Una lezione per np persone si può prenotare se almeno una categoria ha la tariffa. */
export const hasLesson = (cfg, sport, np) => ['socio', 'esterno'].some(cat => cfg.les[sport][cat][np - 1] > 0);
export const CATS = { socio: 'Socio', esterno: 'Frequentatore' };
export const split = (tot, n) => { const q = Math.floor(tot / n); return Array.from({ length: n }, (_, i) => q + (i < tot - q * n ? 1 : 0)); };
/** Le lezioni inserite prima delle tariffe non hanno persone né importi: si segna solo se sono pagate. */
export const isOldLesson = b => b.type === 'lezione' && !b.pl.length;
/** Quota del campo di ciascun giocatore, o tariffa di chi prende la lezione (c). Una prenotazione annullata non costa nulla. */
export const courtShares = b => !b.pl.length ? [] : b.st === 'annullata' ? b.pl.map(() => 0) : b.type === 'lezione' ? b.pl.map(p => p.c) : split(b.price, b.pl.length);
/** Articoli venduti a un giocatore: art = [{a: codice, n: nome, c: prezzo di uno, q: quanti}]. */
export const artSum = p => (p.art ?? []).reduce((s, x) => s + x.c * x.q, 0);
/** Quanto deve in tutto ciascun giocatore: la quota del campo e i suoi articoli, che restano dovuti anche se la prenotazione è annullata. */
export const shares = b => courtShares(b).map((q, i) => q + artSum(b.pl[i]));
const missing = (b, qs) => qs.reduce((s, q, i) => s + Math.max(0, q - b.pl[i].paid), 0);
export const due = b => missing(b, shares(b));
/** Quanto manca per il solo campo: ciò che è stato pagato copre prima la quota, poi gli articoli. */
export const courtDue = b => missing(b, courtShares(b));
/** Parte destinata agli articoli in ciò che il posto i ha pagato, o in un altro importo. */
export const artPaid = (b, i, paid = b.pl[i].paid) => Math.min(artSum(b.pl[i]), Math.max(0, paid - courtShares(b)[i]));
export const total = b => shares(b).reduce((s, q) => s + q, 0);
/** Nome nel posto i. Un posto non ancora assegnato (n vuoto) porta il nome di chi ha prenotato. */
export const playerName = (b, i) => b.pl[i].n || (b.type === 'lezione' ? '' : b.name);
/** Posti di una lezione ancora senza allievo: non costano nulla finché non si sa chi è. */
export const freeSeats = b => b.type === 'lezione' ? b.pl.filter(p => !p.n).length : 0;
export const refund = b => shares(b).reduce((s, q, i) => s + Math.max(0, b.pl[i].paid - q), 0);

// ---------- conto crediti ----------
/** Tagli proposti per la ricarica. */
export const TOPUPS = [2000, 5000, 10000, 20000];
/** Sconto su una ricarica: credito in più rispetto a quanto pagato. La percentuale ha al massimo due decimali. */
export const creditBonus = (cfg, paid) => Math.round(paid * Math.round(cfg.credit.pct * 100) / 10000);

/** Chi paga il posto i: la persona assegnata, oppure chi ha prenotato se il posto è libero. */
export const payer = (b, i) => i && b.pl[i].n ? { person: b.pl[i].p ?? null, cat: 'esterno' } : { person: b.person, cat: b.cat };
/** Quanto si può pagare con il credito per i posti indicati, ognuno dal conto di chi lo paga. purse = saldo di ogni persona. */
export function creditUse(b, seats, purse) {
  const left = { ...purse }, qs = shares(b), out = [];
  for (const i of seats) {
    const { person } = payer(b, i), n = Math.min(left[person] ?? 0, qs[i] - b.pl[i].paid);
    if (n > 0) { left[person] -= n; out.push({ i, person, n }); }
  }
  return out;
}

/** Pagata per intero. Una lezione a cui mancano allievi non lo è ancora. */
export const isPaid = b => isOldLesson(b) ? b.paid : b.pl.length > 0 && !due(b) && !freeSeats(b);

/** Una prenotazione disdetta, in tempo o in ritardo, lascia libero il campo. */
export const live = b => b.st === 'ok' || b.st === 'assente';
export const clash = (bs, c, date, a, z, skip) => bs.find(b => b.id !== skip && live(b) && b.court === c && b.date === date && b.start < z && b.start + b.dur > a);

// ---------- turni fissi: valgono solo per i giocatori, la segreteria prenota come vuole ----------
const TURNS_MAX = 20, RULES_MAX = 50;
export const turnText = ([a, z]) => `${hm(a)}-${hm(z)}`;
const inHours = (cfg, date, [a, z]) => { const h = hours(cfg, date); return a >= h.open && z <= h.close; };
/** Turni fissi di uno sport in un giorno. Quelli che non stanno nell'orario di apertura di quel giorno, o toccano una chiusura, non valgono. */
export const turnsOn = (cfg, sport, date) => cfg.slots.filter(r => r.sport === sport && r.days.includes(day(date).getUTCDay()))
  .flatMap(r => r.turns).filter(t => inHours(cfg, date, t) && !inShut(cfg, { date, start: t[0], dur: t[1] - t[0] })).sort((x, y) => x[0] - y[0]);
/** Una prenotazione che tocca un turno fisso deve occuparlo per intero, e solo quello. Restituisce il motivo del rifiuto, oppure ''. */
export function turnProblem(cfg, { sport, date, start, dur }) {
  const hit = turnsOn(cfg, sport, date).filter(([a, z]) => a < start + dur && z > start);
  if (!hit.length || hit.length === 1 && hit[0][0] === start && hit[0][1] === start + dur) return '';
  return `${SPORTS[sport].n}: in quest’orario si prenota solo a turni interi, ${hit.map(turnText).join(', ')}.`;
}
/** Durate che il giocatore può scegliere da solo se inizia a quell'ora: all'inizio di un turno fisso solo la sua, altrove quelle che non ne toccano nessuno. */
export function playerDurations(cfg, sport, date, start) {
  const t = turnsOn(cfg, sport, date).find(([a]) => a === start), { dur, ext } = cfg.sp[sport];
  return t ? [t[1] - t[0]] : (ext ? [0, 30, 60, 90] : [0]).map(x => dur + x).filter(d => !turnProblem(cfg, { sport, date, start, dur: d }));
}
// ---------- tappabuchi: vale solo per i giocatori, se il circolo lo attiva ----------
/**
 * Una prenotazione non può lasciare mezz'ora vuota, che nessuno prenoterebbe, prima o dopo di sé: fino a un'altra prenotazione (bs), all'apertura, alla chiusura o a una chiusura straordinaria.
 * Restituisce il motivo del rifiuto, oppure ''. Non vale per i turni fissi, che hanno l'ora decisa dal circolo, per la mezz'ora già cominciata,
 * e quando in quello spazio libero ogni scelta possibile lascerebbe un buco.
 */
export function gapProblem(cfg, bs, { court: id, sport, date, start, dur }, now = Date.now()) {
  if (!cfg.fill || court(cfg, id).sp.some(k => cfg.sp[k].dur <= SLOT)) return '';
  const span = openSpans(cfg, date).find(([x, y]) => x <= start && start + dur <= y);
  if (!span) return '';
  const near = bs.filter(b => live(b) && b.court === id && b.date === date), at = clock(now), gone = t => date === at.date && t <= at.min;
  // Lo spazio libero in cui cade la prenotazione.
  const a = Math.max(span[0], ...near.map(b => b.start + b.dur).filter(t => t <= start)), z = Math.min(span[1], ...near.map(b => b.start).filter(t => t >= start + dur));
  const turns = turnsOn(cfg, sport, date), isTurn = (s, d) => turns.some(([x, y]) => x === s && y === s + d);
  const before = s => s - a === SLOT && !gone(a), after = e => z - e === SLOT, fits = (s, d) => isTurn(s, d) || !before(s) && !after(s + d);
  if (fits(start, dur)) return '';
  let other = false;
  for (let s = a; s < z && !other; s += SLOT) other = !gone(s) && playerDurations(cfg, sport, date, s).some(d => s + d <= z && fits(s, d));
  if (!other) return '';
  return `Così resterebbero 30 minuti vuoti ${after(start + dur) ? (before(start) ? 'prima e ' : '') + 'dopo la' : 'prima della'} tua prenotazione. Scegli un altro orario${cfg.sp[sport].ext ? ', un’altra durata' : ''} o un altro campo.`;
}
/** Ore che un giocatore può prenotare quel giorno: [{ t, dur, cs: campi liberi }]. bs = prenotazioni note; senza una durata (want) vale la più breve possibile a quell'ora. */
export function freeAt(cfg, bs, sport, date, want) {
  const { open, close } = hours(cfg, date), o = [];
  for (let t = open; t < close; t += SLOT) {
    if (instant(date, t) <= Date.now()) continue;
    for (const dur of want ? [want] : playerDurations(cfg, sport, date, t)) {
      if (t + dur > close || inShut(cfg, { date, start: t, dur })) continue;
      const cs = courts(cfg).filter(c => c.sp.includes(sport) && !clash(bs, c.id, date, t, t + dur) && !gapProblem(cfg, bs, { court: c.id, sport, date, start: t, dur }));
      if (cs.length) { o.push({ t, dur, cs }); break; }
    }
  }
  return o;
}
/** Un giorno qualunque con quel giorno della settimana, per leggerne gli orari. */
const sample = d => add('2026-01-04', d);
/** Turni di una regola che in alcuni dei suoi giorni non valgono, perché fuori dall'orario di apertura: [{ turn, days }]. */
export const offTurns = (cfg, r) => r.turns.map(turn => ({ turn, days: r.days.filter(d => !inHours(cfg, sample(d), turn)) })).filter(x => x.days.length);
/** Controlla una regola nuova (senza id) o modificata. Restituisce { rule } oppure { error }. */
function checkSlot(cfg, q) {
  if (!q || !own(SPORTS, q.sport)) return { error: 'Scegli lo sport.' };
  const { dur } = cfg.sp[q.sport], name = SPORTS[q.sport].n.toLowerCase();
  const days = [1, 2, 3, 4, 5, 6, 0].filter(d => Array.isArray(q.days) && q.days.includes(d));
  if (!days.length) return { error: 'Scegli almeno un giorno della settimana.' };
  if (!Array.isArray(q.turns) || !q.turns.length) return { error: 'Aggiungi almeno un turno.' };
  if (q.turns.length > TURNS_MAX) return { error: `Una regola può avere al massimo ${TURNS_MAX} turni.` };
  if (!q.turns.every(t => Array.isArray(t) && t.length === 2 && t.every(m => Number.isInteger(m) && m >= 0 && m <= 1440 && m % SLOT === 0))) return { error: 'Gli orari vanno di 30 in 30 minuti.' };
  const turns = q.turns.map(t => [...t]).sort((x, y) => x[0] - y[0]);
  for (const [i, t] of turns.entries()) {
    if (t[1] <= t[0]) return { error: `Turno ${turnText(t)}: la fine deve essere dopo l’inizio.` };
    if (t[1] - t[0] < dur) return { error: `Turno ${turnText(t)}: la durata minima per ${name} è ${dur} minuti.` };
    if (i && t[0] < turns[i - 1][1]) return { error: `I turni ${turnText(turns[i - 1])} e ${turnText(t)} si sovrappongono.` };
    if (!days.some(d => inHours(cfg, sample(d), t))) return { error: `Turno ${turnText(t)}: nei giorni scelti il circolo è chiuso a quell’ora.` };
  }
  for (const r of cfg.slots) if (r.id !== q.id && r.sport === q.sport && r.days.some(d => days.includes(d)))
    for (const t of r.turns) { const x = turns.find(([a, z]) => a < t[1] && z > t[0]); if (x) return { error: `Il turno ${turnText(x)} si sovrappone a ${turnText(t)}, già fissato per ${name} in un’altra regola degli stessi giorni.` }; }
  return { rule: { id: q.id ?? Math.max(0, ...cfg.slots.map(r => r.id)) + 1, sport: q.sport, days, turns } };
}

/** Perché quell'orario non è ammesso, oppure ''. Non guarda le altre prenotazioni. */
export function timeProblem(cfg, { type, sport, date, start, dur }) {
  if (start % SLOT || dur % SLOT || dur < SLOT) return 'Orari e durate vanno di 30 in 30 minuti.';
  const why = hoursProblem(cfg, { date, start, dur });
  if (why) return why;
  if (type === 'gioco' && dur < cfg.sp[sport].dur) return `La durata minima per ${SPORTS[sport].n.toLowerCase()} è ${cfg.sp[sport].dur} minuti.`;
  return '';
}
/** Perché quell'orario è fuori dall'apertura del giorno, oppure ''. */
export function hoursProblem(cfg, { date, start, dur }) {
  const { open, close } = hours(cfg, date);
  if (start < open || start + dur > close) return `${isWeekend(date) ? 'Il sabato e la domenica' : 'Dal lunedì al venerdì'} il circolo è aperto dalle ${hm(open)} alle ${hm(close)}.`;
  return '';
}

// ---------- attività sociali ----------
/** Attività finita: è passato il suo ultimo giorno. Senza date non finisce mai, si chiudono le iscrizioni a mano. */
export const isOver = a => { const z = a.end ?? a.start; return !!z && z < today(); };
export const canEnrol = a => a.active && !isOver(a);

// ---------- bilancio ----------
/** Voci dei ricavi, nell'ordine in cui si leggono. Al posto di corsi c'è una voce per ogni corso incassato quel giorno. */
export const INCOME = { ...Object.fromEntries(Object.entries(SPORTS).map(([k, s]) => [k, s.n])), lezioni: 'Lezioni', tessere: 'Tessere', attivita: 'Attività sociali', corsi: 'Corsi', ricariche: 'Ricariche conto crediti', articoli: 'Articoli e Proshop' };

// ---------- scontrini ----------
/** Ciò che finisce sullo scontrino. Ogni voce ha un reparto del registratore. */
export const DEPS = { campo: 'Campi', lezioni: 'Lezioni', articoli: 'Articoli', ricariche: 'Ricariche del conto crediti', attivita: 'Attività sociali' };
/** Solo indirizzi della rete del circolo: 10.x, 172.16-31.x, 192.168.x. */
export const isLanIp = s => { const p = /^\d{1,3}(\.\d{1,3}){3}$/.test(s) ? s.split('.').map(Number) : null; return !!p && p.every((n, i) => n < 256 && String(n) === s.split('.')[i]) && (p[0] === 10 || p[0] === 172 && p[1] > 15 && p[1] < 32 || p[0] === 192 && p[1] === 168); };
/** Cosa manca per poter stampare gli scontrini, oppure ''. */
export const docMissing = d => !d.ip ? 'Scrivi l’indirizzo IP del registratore.' : !d.serial ? 'Scrivi la matricola del registratore.' : Object.values(d.dep).some(n => !n) ? 'Scrivi il reparto di ogni voce.' : '';
/** Indirizzo a cui la pagina manda gli scontrini. */
export const printerUrl = d => d.ip ? `${d.tls ? 'https' : 'http'}://${d.ip}` : '';
/** Numero dello scontrino come si legge sulla carta: chiusura e progressivo. */
export const docNo = r => [r.z, r.n].map(x => String(x).padStart(4, '0')).join('-');

/** Applica una modifica alle impostazioni. Restituisce {cfg} oppure {error}. */
export function setConfig(cfg, key, value) {
  const [a, b] = String(key).split('.'), next = structuredClone(cfg);
  const text = v => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 40;
  const num = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (key === 'name') {
    if (!text(value)) return { error: 'Scrivi un nome, al massimo 40 caratteri.' };
    next.name = value.trim();
  } else if (key === 'addr' || key === 'city') {
    const v = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : null, max = PLACE[key];
    if (v === null || v.length > max) return { error: `Scrivi ${key === 'addr' ? 'l’indirizzo' : 'la città'}, al massimo ${max} caratteri.` };
    next[key] = v;
  } else if (a === 'courts' && court(cfg, b)) {
    const { n, error } = readCourtName(cfg, value, b);
    if (error) return { error };
    court(next, b).n = n;
  } else if (key === 'court') {
    const error = setCourt(next, value);
    if (error) return { error };
  } else if (key === 'court-del') { // che non abbia prenotazioni future lo controlla il server
    const c = court(next, value);
    if (!c || c.off) return { error: 'Questo campo non c’è più.' };
    if (courts(next).length < 2) return { error: 'Il circolo deve avere almeno un campo.' };
    c.off = true;
  } else if (key === 'court-back') {
    const c = court(next, value);
    if (!c?.off) return { error: 'Questo campo è già in uso.' };
    const { error } = readCourtName(next, c.n, c.id);
    if (error) return { error };
    delete c.off;
  } else if (a === 'about' && court(cfg, b)) {
    const k = key.split('.')[2], v = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : null;
    if (k === 'fondo' ? v === null || v.length > 40 : !['cop', 'luci'].includes(k) || !['', 'si', 'no'].includes(v)) return { error: k === 'fondo' ? 'Scrivi la superficie, al massimo 40 caratteri.' : 'Impostazione sconosciuta.' };
    next.about[b] = { ...about(next, b), [k]: v };
  } else if (key === 'fill') {
    if (typeof value !== 'boolean') return { error: 'Valore non valido.' };
    next.fill = value;
  } else if (key === 'checked') next.checked = value === true;
  else if (['open', 'close', 'wopen', 'wclose', 'sera', 'luci'].includes(key)) {
    if (!num(value) || value % SLOT || value > 1440) return { error: 'Gli orari vanno di 30 in 30 minuti.' };
    next[key] = value;
    if (next.close <= next.open || next.wclose <= next.wopen) return { error: 'La chiusura deve essere dopo l’apertura.' };
  } else if (key === 'adv') {
    if (!num(value) || value > 60 || value % 1) return { error: 'L’anticipo va da 0 a 60 giorni.' };
    next.adv = value;
  } else if (key === 'free') {
    if (!num(value) || value > 720 || value % 1) return { error: 'La disdetta gratuita va da 0 a 720 ore.' };
    next.free = value;
  } else if (key === 'credit.pct') {
    if (!num(value) || value > 100) return { error: 'Lo sconto va da 0 a 100 per cento.' };
    next.credit.pct = Math.round(value * 100) / 100;
  } else if (a === 'doc') {
    const d = next.doc, t = typeof value === 'string' ? value.trim() : '';
    if (key === 'doc.ip') { if (t && !isLanIp(t)) return { error: 'Scrivi l’indirizzo IP del registratore nella rete del circolo, per esempio 192.168.1.50.' }; d.ip = t; }
    else if (key === 'doc.serial') { const v = t.toUpperCase().replace(/\s/g, ''); if (v && !/^[A-Z0-9]{11}$/.test(v)) return { error: 'La matricola ha 11 caratteri, lettere e cifre: è stampata in fondo a ogni scontrino.' }; d.serial = v; }
    else if (key === 'doc.tls' || key === 'doc.on') { if (typeof value !== 'boolean') return { error: 'Valore non valido.' }; d[b] = value; }
    else if (b === 'dep' && own(DEPS, key.split('.')[2])) { if (!num(value) || value % 1 || value < 1 || value > 99) return { error: 'Il reparto è un numero da 1 a 99.' }; d.dep[key.split('.')[2]] = value; }
    else return { error: 'Impostazione sconosciuta.' };
    const miss = d.on && docMissing(d);
    if (miss) return { error: miss };
  } else if (key === 'shut') {
    const { shut, error } = readShut(cfg, value);
    if (error) return { error };
    next.closed = [...next.closed.filter(c => c.id !== shut.id), shut].sort((x, y) => x.from.localeCompare(y.from) || (x.start ?? 0) - (y.start ?? 0) || x.id - y.id);
  } else if (key === 'shut-del') {
    next.closed = next.closed.filter(c => c.id !== value);
  } else if (key === 'slots') {
    if (value?.id != null && !cfg.slots.some(r => r.id === value.id)) return { error: 'Questa regola è stata eliminata.' };
    const { rule, error } = checkSlot(cfg, value);
    if (error) return { error };
    if (value.id == null && cfg.slots.length >= RULES_MAX) return { error: `Si possono fissare al massimo ${RULES_MAX} regole.` };
    next.slots = [...next.slots.filter(r => r.id !== rule.id), rule].sort((x, y) => x.id - y.id);
  } else if (key === 'slots-del') next.slots = next.slots.filter(r => r.id !== value);
  else if (a === 'les' && own(SPORTS, b)) {
    const [, , cat, i] = key.split('.');
    if (!own(CATS, cat) || !/^[0-3]$/.test(i)) return { error: 'Impostazione sconosciuta.' };
    if (!num(value) || value > 10000) return { error: 'Inserisci un importo valido.' };
    next.les[b][cat][i] = Math.round(value * 100) / 100;
  } else if (a === 'sp' && own(SPORTS, b)) {
    const k = key.split('.')[2];
    if (k === 'ext') { if (typeof value !== 'boolean') return { error: 'Valore non valido.' }; }
    else if (k === 'dur') { if (!num(value) || value < SLOT || value % SLOT || value > 480) return { error: 'La durata deve essere un multiplo di 30 minuti.' };
      const t = next.slots.filter(r => r.sport === b).flatMap(r => r.turns).find(([x, y]) => y - x < value); if (t) return { error: `C’è un turno fisso più corto, ${turnText(t)}: cambialo prima in Turni fissi.` }; }
    else if (['gs', 'ge', 'ss', 'se', 'l'].includes(k) || (SPORTS[b].dbl && ['dgs', 'dge', 'dss', 'dse'].includes(k))) { if (!num(value) || value > 10000) return { error: 'Inserisci un importo valido.' }; value = Math.round(value * 100) / 100; }
    else return { error: 'Impostazione sconosciuta.' };
    next.sp[b][k] = value;
  } else return { error: 'Impostazione sconosciuta.' };
  return { cfg: next };
}

// ---------- corsi: solo per i soci ----------
/** Volte alla settimana, periodi in cui si può dividere un corso e numero di rate tra cui il gestore sceglie. */
export const COURSE_FREQS = [1, 2, 3, 4, 5], COURSE_PARTS = [1, 2, 3, 4, 5, 6], COURSE_RATES = [1, 2, 3, 4, 5, 6, 8, 10];
/** La stessa data n mesi dopo, oppure l'ultimo giorno del mese se più corto. */
export function addMonths(k, n) {
  const [y, m, d] = k.split('-').map(Number), last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
const own = (o, k) => Object.hasOwn(o, k), DAY = 864e5, daysIn = (a, z) => Math.round((day(z) - day(a)) / DAY) + 1, monthsIn = (a, z) => Math.round(daysIn(a, z) / 30.44);
/** Le n date che dividono un periodo in parti uguali, compresa la prima: a mesi interi se bastano, altrimenti a giorni. */
export function cuts(start, end, n) {
  const m = monthsIn(start, end), len = daysIn(start, end);
  return Array.from({ length: n }, (_, i) => m >= n ? addMonths(start, Math.round(m * i / n)) : add(start, Math.floor(len * i / n)));
}
/** Divide un corso in n periodi, chiamati secondo la loro durata: 1° quadrimestre, 2° quadrimestre... */
export function courseParts(start, end, n) {
  const at = cuts(start, end, n), what = { 1: 'mese', 2: 'bimestre', 3: 'trimestre', 4: 'quadrimestre', 6: 'semestre' }[Math.round(monthsIn(start, end) / n)] ?? 'periodo';
  return at.map((s, i) => ({ name: `${i + 1}° ${what}`, start: s, end: i + 1 < n ? add(at[i + 1], -1) : end }));
}
/** Scadenze proposte per pagare in n rate: la prima si paga all'iscrizione e non ha data. */
export const rateDates = (start, end, n) => cuts(start, end, n).slice(1);
/** I prezzi di una durata (lengths) che si possono scegliere. */
export const coursePrices = l => Object.values(l.pr).filter(c => c > 0);
/**
 * Controlla un corso. lengths[0] è il corso intero, le altre sono i periodi in cui è diviso, in ordine.
 * pr = prezzi in centesimi per volte alla settimana, 0 = non si può scegliere. pay = in quante rate si può pagare ogni frequenza (1 = pagamento unico).
 * due = scadenze dopo la prima per ogni numero di rate, uguali per tutte le frequenze che lo ammettono.
 * Restituisce { course } ripulito, oppure { error, at } con la casella da correggere.
 */
export function checkCourse(q) {
  const no = (error, at) => ({ error, at }), line = v => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '', name = line(q.name);
  if (!name) return no('Scrivi il nome del corso.', 'name');
  if (name.length > 60) return no('Nome troppo lungo: al massimo 60 caratteri.', 'name');
  if (!own(SPORTS, q.sport)) return no('Scegli la disciplina.', 'sport');
  if (!isDate(q.start)) return no('Scegli il giorno di inizio.', 'start');
  if (!isDate(q.end)) return no('Scegli il giorno di fine.', 'end');
  if (q.end <= q.start) return no('La fine del corso deve essere dopo l’inizio.', 'end');
  if (q.end > addMonths(q.start, 24)) return no('Un corso può durare al massimo due anni.', 'end');
  const freqs = COURSE_FREQS.filter(n => Array.isArray(q.freqs) && q.freqs.includes(n)), ls = q.lengths;
  if (!freqs.length) return no('Scegli almeno una frequenza.', 'freq-1');
  if (!Array.isArray(ls) || !ls.length || ls.length === 2 || ls.length > 1 + COURSE_PARTS.at(-1)) return no('Periodi non validi.', 'part-1');
  const lengths = [];
  for (const [i, l] of ls.entries()) {
    const at = 'l' + i, prev = lengths[i - 1], x = i ? { name: line(l?.name), start: l?.start, end: l?.end } : { name: 'Corso intero', start: q.start, end: q.end };
    if (!x.name || x.name.length > 40) return no(x.name ? 'Nome del periodo troppo lungo: al massimo 40 caratteri.' : 'Scrivi il nome del periodo.', at + '-name');
    if (!isDate(x.start) || x.start < q.start) return no(`${x.name}: l’inizio deve essere dentro il corso.`, at + '-start');
    if (i > 1 && x.start <= prev.end) return no(`${x.name}: deve iniziare dopo la fine del periodo precedente.`, at + '-start');
    if (!isDate(x.end) || x.end > q.end) return no(`${x.name}: la fine deve essere dentro il corso.`, at + '-end');
    if (x.end <= x.start) return no(`${x.name}: la fine deve essere dopo l’inizio.`, at + '-end');
    const pr = {}, pay = {}, due = {};
    for (const f of freqs) {
      const c = l?.pr?.[f] ?? 0;
      if (!Number.isInteger(c) || c < 0 || c > 1e6) return no(`${x.name}: scrivi un prezzo da 0 a 10.000 euro.`, `${at}-${f}`);
      pr[f] = c;
      const ns = l?.pay?.[f] ?? []; pay[f] = COURSE_RATES.filter(n => Array.isArray(ns) && ns.includes(n));
      if (c && !pay[f].length) return no(`${x.name}: scegli almeno un modo di pagare per ${f === 1 ? '1 volta' : f + ' volte'} a settimana.`, `${at}-rate-${f}-1`);
    }
    for (const n of COURSE_RATES) {
      if (n === 1 || !freqs.some(f => pay[f].includes(n))) continue;
      const ds = l?.due?.[n];
      if (!Array.isArray(ds) || ds.length !== n - 1) return no(`${x.name}: scadenze delle rate non valide.`);
      for (const [j, d] of ds.entries()) {
        const box = `${at}-due-${n}-${j}`, which = `${x.name}, pagamento in ${n} rate: la scadenza della ${j + 2}ª rata`;
        if (!isDate(d)) return no(`${which} è da scegliere.`, box);
        if (j && d <= ds[j - 1]) return no(`${which} deve essere dopo quella precedente.`, box);
        if (d > x.end) return no(`${which} è dopo la fine.`, box);
      }
      due[n] = ds;
    }
    lengths.push({ ...x, pr, pay, due });
  }
  return { course: { name, active: q.active !== false, sport: q.sport, start: q.start, end: q.end, freqs, lengths } };
}
/** Durate a cui ci si può ancora iscrivere: con un prezzo e non finite. L'indice è quello in lengths. */
export const openLengths = (c, on = today()) => !c.active ? [] : c.lengths.map((l, i) => ({ ...l, i })).filter(l => coursePrices(l).length && l.end >= on);
/** Rate di chi si iscrive il giorno on: [{due, c}]. La prima si paga subito.
 *  Ogni rata copre i giorni fino alla scadenza di quella dopo, l'ultima fino alla fine. A corso iniziato le rate dei giorni già passati non si pagano,
 *  e di quella in corso si paga la parte dei giorni che restano, oggi compreso, arrotondata all'euro per eccesso: ha anche full (la rata intera) e to (l'ultimo giorno coperto). */
export function courseRates(l, freq, n, on = today()) {
  const from = split(l.pr[freq], n).map((c, i) => ({ c, due: i ? l.due[n][i - 1] : l.start, at: i && l.due[n][i - 1] > l.start ? l.due[n][i - 1] : l.start }));
  if (on <= l.start) return from.map(({ c, due }, i) => ({ due: i && due > on ? due : on, c }));
  const now = from.findLast(r => r.at <= on).at, next = from.find(r => r.at > on)?.at, to = next ? add(next, -1) : l.end, part = daysIn(on, to) / daysIn(now, to);
  return from.filter(r => r.at >= now).map(({ c, due, at }) => at > on ? { due, c } : { due: on, c: Math.min(c, Math.ceil(Math.round(c * part) / 100) * 100), full: c, to });
}

/** Cosa manca nei dati personali: [casella, nome]. */
export const missingData = p => [['surname', 'cognome'], ['name', 'nome'], ['birth', 'data di nascita'], ['place', 'luogo di nascita'], ['cf', 'codice fiscale'], ['address', 'via e numero civico'], ['cap', 'CAP'], ['city', 'comune'], ['prov', 'provincia (EE per l’estero)'], ['phone', 'telefono']]
  .filter(([k]) => !(typeof p[k] === 'string' ? p[k].trim() : p[k]));
export const isMinor = (birth, on = today()) => !!birth && +birth.slice(0, 4) + 18 + birth.slice(4) > on;
/** Cosa manca per diventare socio: gli stessi dati, più l'email. I minorenni possono non averla, perché quella di un genitore può stare su una persona sola. */
export const missingForCard = p => [...missingData(p), ...p.email?.trim() || isMinor(p.birth) ? [] : [['email', 'email']]];
