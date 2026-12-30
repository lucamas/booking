import * as R from './rules.js';
import * as CF from './cf.js';
import * as CO from './company.js';
import * as P from './printer.js';
import { pic, picks, picked } from './pic.js';
const { SPORTS, TYPES, ROLES, hm, day, add, today, split, shares, due, refund, isPaid, live, clash } = R;

const $ = s => document.querySelector(s), app = $('#app'), dlg = $('#dlg');
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const fmt = (k, o) => day(k).toLocaleDateString('it-IT', { timeZone: 'UTC', ...o });
const longD = k => { const s = fmt(k, { weekday: 'long', day: 'numeric', month: 'long' }); return s[0].toUpperCase() + s.slice(1); };
const eur = c => (c / 100).toLocaleString('it-IT', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }) + ' €';
const on = x => `aria-pressed="${!!x}"`;
const opts = (a, v) => a.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('');
/** Sport di una prenotazione, con singolo o doppio dove la tariffa cambia. */
const sn = b => SPORTS[b.sport].n + (SPORTS[b.sport].dbl && b.type !== 'lezione' && b.pl?.length ? ' ' + R.formatName(b.pl.length).toLowerCase() : '');
/** Quanto paga ognuno, se le quote sono più di una. */
const perHead = (tot, n) => n > 1 ? eur(split(tot, n)[0]) + ' a testa' : '';
const formats = sport => SPORTS[sport].pl.map(n => [n, R.formatName(n)]);
/** Maestro di una lezione. L'elenco comprende anche quelli eliminati, per le lezioni già prenotate. */
/** Che cosa si restituisce per un corso: denaro, e credito che torna sul conto. */
const backText = r => (r.back ? ` Da restituire ${eur(r.back)}.` : '') + (r.credit > r.lost ? ` ${eur(r.credit)} tornati sul conto crediti.` : '');
const coachName = id => { const k = S.coaches.find(x => x.id === id); return k ? k.surname + ' ' + k.name : ''; };
const cn = id => esc(R.courtName(S.cfg, id)), court = id => R.court(S.cfg, id);
/** Campi in uso, con quelli tolti che servono ancora: extra dice quali. */
const courts = (extra = () => false) => S.cfg.courts.filter(c => !c.off || extra(c));
/** Sport del circolo per una scelta, con quelli già scelti (had) anche se non hanno più campi. */
const sportOpts = (...had) => Object.keys(SPORTS).filter(k => R.sportsOf(S.cfg).includes(k) || had.includes(k)).map(k => [k, SPORTS[k].n]);
const sportNames = sp => sp.map(k => SPORTS[k].n);
const px = m => m * 56 / 60;

// ---------- stato ----------
let ME = null; // chi ha fatto l'accesso
const empty = () => ({ cfg: null, b: [], cash: {}, purse: {}, used: {}, firms: {}, from: '', to: '', users: [], people: [], total: 0, cards: [], cardTotal: 0, types: [], articles: [], shop: {}, sales: [], saleTotal: 0, credits: [], creditTotal: 0, docs: { todo: [], done: [] }, slips: { todo: [], done: [] }, mycards: [], likes: [], hits: null, /* finché non arrivano dal server */ bal: null, acts: [], act: null, enrols: [], companies: [], coaches: [], courses: [], late: [], course: null, pupils: [] });
let S = empty(); // ultima copia ricevuta dal server
let D = null; // finestra aperta
let undoOp = null;
const U = { tab: 'cal', conf: '', menu: false, date: today(), filter: 'tutti', find: '', sport: 'padel', pday: today(), range: 1, who: '', card: '', sale: '', credit: '', act: 0, course: 0 };
const staff = () => ME && ME.role !== 'giocatore';
const boss = () => ME?.role === 'gestore';
/** Chi gestisce TheClub: è entrato in questo circolo dalla sua sezione, dove decide anche i campi. */
const us = () => !!ME?.super;
/** Sezione aperta dietro l'ingranaggio. Finché le tariffe sono da controllare, il gestore parte da lì. */
const conf = () => U.tab !== 'conf' ? '' : U.conf || (boss() && S.cfg && !S.cfg.checked ? 'set' : 'sum');

/** L'accesso è un'altra pagina, allo stesso indirizzo: la mostra il server a chi non è entrato. */
function toLogin() { ME = null; hide(); app.innerHTML = ''; location.replace('/'); }
async function call(method, path, body) {
  let r;
  try { r = await fetch(path, { method, headers: { 'X-App': '1', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); }
  catch { throw new Error('Connessione assente: nulla è stato confermato. Controlla e riprova.'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && ME) toLogin();
  if (!r.ok) throw Object.assign(new Error(d.error || 'Errore del server. Riprova tra poco.'), { status: r.status, ask: d.ask });
  return d;
}
const get = p => call('GET', p), post = (p, b = {}) => call('POST', p, b);

/** Legge i dati, o nulla se dall'ultima lettura non è cambiato niente. */
async function read(path) {
  const d = await get(path + (S.path === path ? (path.includes('?') ? '&' : '?') + 'v=' + S.v : ''));
  return d.same ? {} : { ...d, path };
}
/** Rilegge i dati dal server. Restituisce true se è cambiato qualcosa. */
let loadN = 0;
async function load() {
  const me = ME, n = ++loadN;
  if (!me || me.must_change) return false;
  let next;
  if (staff()) {
    const from = add(U.date, -7), to = add(U.date, 14);
    next = { ...await read(`/api/state?from=${from}&to=${to}`), from, to };
    if (conf() === 'bal') next.bal = await get('/api/balance?date=' + U.date);
    if (conf() === 'shut') next.hits = (await get('/api/closures')).hits;
    if (conf() === 'users') next.users = (await get('/api/users')).users;
    if (conf() === 'cards') next.types = (await get('/api/card-types')).types;
    if (conf() === 'art') next.articles = (await get('/api/articles')).articles;
    if (U.tab === 'courses' && U.course) Object.assign(next, await get('/api/courses/' + U.course)); // corso e iscritti
    else if (U.tab === 'courses' || conf() === 'courses') Object.assign(next, await get('/api/courses'));
    if (conf() === 'lic') next.license = (await get('/api/license')).license;
    if (conf() === 'co') next.companies = (await get('/api/companies')).companies;
    if (U.tab === 'cards') { const r = await post('/api/memberships/search', { q: U.card }); next.cards = r.cards; next.cardTotal = r.total; }
    if (U.tab === 'shop') { const r = await post('/api/sales/search', { q: U.sale }); next.sales = r.sales; next.saleTotal = r.total; }
    if (U.tab === 'credit') { const r = await post('/api/credits/search', { q: U.credit }); next.credits = r.credits; next.creditTotal = r.total; }
    if (U.tab === 'acts' && U.act) { const r = await get('/api/activities/' + U.act); next.act = r.activity; next.enrols = r.enrolments; }
    else if (U.tab === 'acts' || conf() === 'acts') next.acts = (await get('/api/activities')).activities;
    if (U.tab === 'docs') next.slips = await post('/api/receipts/search');
    if (U.tab === 'people') Object.assign(next, await post('/api/people/search', { q: U.who }));
  } else next = await read('/api/play');
  if (n !== loadN || me !== ME) return false; // superata da una lettura più recente
  const old = JSON.stringify(S);
  S = { ...S, ...next };
  return JSON.stringify(S) !== old;
}
async function refresh() { await load(); draw(); }

// ---------- segreteria ----------
const GEAR = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.8 1.17V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-2.9-1.1l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3.09 14H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.27-2.9l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 2.8 1.17l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 20.91 10H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
const ico = d => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const SLIP = ico('<path d="M5 2.5h14v19l-2.8-1.8-2.1 1.8-2.1-1.8-2.1 1.8-2.1-1.8L5 21.5z"/><path d="M9 7.5h6M9 11.5h6M9 15.5h3"/>');
/** Le funzioni della segreteria, una per icona nella barra in alto: [sezione, nome, icona, azione se non apre una sezione]. Le prossime si aggiungono qui. */
const FUNCS = [
  ['cal', 'Calendario', ico('<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 10h18M8 2.5v4M16 2.5v4"/>')],
  ['series', 'Prenotazioni continuative', ico('<path d="M17 2.5l3.5 3.5L17 9.5"/><path d="M3.5 11.5V9a3 3 0 0 1 3-3h14M7 21.5L3.5 18 7 14.5"/><path d="M20.5 12.5V15a3 3 0 0 1-3 3h-14"/>'), 'series'],
  ['people', 'Persone', ico('<circle cx="9" cy="8" r="3.8"/><path d="M2 20.5c0-3.9 3.1-6.3 7-6.3s7 2.4 7 6.3M16 4.5a3.8 3.8 0 0 1 0 7M18.3 14.8c2.3.8 3.7 2.8 3.7 5.7"/>')],
  ['cards', 'Tessere', ico('<rect x="2" y="5" width="20" height="14" rx="2.5"/><circle cx="8" cy="10.6" r="2"/><path d="M4.8 16c.4-1.6 1.6-2.4 3.2-2.4s2.8.8 3.2 2.4M14.5 10h4.5M14.5 14h4.5"/>')],
  ['acts', 'Attività sociali', ico('<path d="M7.5 3.5h9v6a4.5 4.5 0 0 1-9 0zM7.5 5.5H4v1.5a3.5 3.5 0 0 0 3.7 3.5M16.5 5.5H20v1.5a3.5 3.5 0 0 1-3.7 3.5M12 14v4M8 20.5h8M9.5 20.5c0-1.6 1-2.5 2.5-2.5s2.5.9 2.5 2.5"/>')],
  ['courses', 'Corsi', ico('<path d="M2 9.5L12 5l10 4.5L12 14z"/><path d="M6 11.5v5c1.6 1.6 3.7 2.4 6 2.4s4.4-.8 6-2.4v-5M22 9.5v5.5"/>')],
  ['shop', 'Proshop', ico('<path d="M5 8h14l1.2 12.5H3.8z"/><path d="M8.5 11V6.5a3.5 3.5 0 0 1 7 0V11"/>')],
  ['credit', 'Conto crediti', ico('<path d="M19 7.5V5.5a2 2 0 0 0-2-2H5a2.5 2.5 0 0 0 0 5h14.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2.5 2.5 0 0 1-2.5-2.5V6"/><path d="M21.5 12.5h-4a2 2 0 0 0 0 4h4"/>')],
  ['docs', 'Scontrini', SLIP],
  ['conf', 'Configurazione', GEAR],
];
const func = k => FUNCS.find(f => f[0] === k)[2];
function nav() {
  if (!staff() || !S.cfg) return '';
  const { todo: open, done } = S.docs, slips = S.cfg.doc.on || open.length || done.length; // l'icona compare solo se il registratore si usa
  return FUNCS.filter(([k]) => k !== 'docs' || slips || U.tab === k).map(([k, l, i, a = 'tab']) => {
    const why = k === 'conf' ? boss() && !S.cfg.checked && 'tariffe da controllare' : k === 'docs' && (done.some(r => r.st !== 'emesso') ? 'uno da controllare' : open.some(t => t.n < 0) ? 'uno da annullare' : open.length > 0 && 'da stampare'), todo = !!why, t = l + (why ? ': ' + why : '');
    return `<button class="ic${todo ? ' todo' : ''}" id="nav-${k}" data-a="${a}" data-v="${k}"${U.tab === k ? ' aria-current="page"' : ''} aria-label="${t}" title="${t}">${i}</button>`;
  }).join('');
}
const vSeg = () => ({ cal: vCal, people: vPeople, cards: vCards, acts: vActs, courses: vCourseTab, shop: vShop, credit: vCredits, docs: vDocs, conf: vConf })[U.tab]();
/** Il menu della configurazione, a gruppi: [titolo del gruppo, [sezione, nome, icona, contenuto]...]. Un gruppo senza titolo è solo staccato dagli altri. */
const CONF = [
  ['', ['sum', 'Riepilogo', ico('<path d="M3.5 20.5h17M6.5 16.5v-5M12 16.5v-12M17.5 16.5v-8"/>'), () => vSum()],
    ['bal', 'Bilancio', ico('<path d="M12 3.5v17M7 20.5h10M4 6.5h16M7 6.5l-3.5 7a3.6 3.6 0 0 0 7 0zM17 6.5l-3.5 7a3.6 3.6 0 0 0 7 0z"/>'), () => vBalance()]],
  ['Circolo',
    ['names', 'Circolo e campi', ico('<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M12 5v14M2.5 9.5H6v5H2.5M21.5 9.5H18v5h3.5"/>'), () => vNames()],
    ['set', 'Orari e tariffe', ico('<circle cx="12" cy="12" r="9"/><path d="M12 6.8V12l3.4 2.2"/>'), () => vSet()],
    ['shut', 'Chiusure', ico('<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 10h18M8 2.5v4M16 2.5v4M9.5 13l5 5M14.5 13l-5 5"/>'), () => vShuts()],
    ['slots', 'Turni fissi', ico('<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 10h18M8 2.5v4M16 2.5v4"/><path d="M7 13.7h10M7 17.3h10" stroke-width="2.6"/>'), () => vSlots()],
    ['fill', 'Tappabuchi', ico('<path d="M3 4.5h18M3 19.5h18"/><rect x="3" y="8" width="5.5" height="8" rx="1"/><rect x="15.5" y="8" width="5.5" height="8" rx="1"/><path d="M12 9.5v5M9.8 12h4.4"/>'), () => vFill()],
    ['co', 'Aziende', ico('<path d="M4.5 21V4.5A1.5 1.5 0 0 1 6 3h7a1.5 1.5 0 0 1 1.5 1.5V21M14.5 9.5H18a1.5 1.5 0 0 1 1.5 1.5v10M2.5 21h19M8 7.5h3M8 12h3M8 16.5h3"/>'), () => vCompanies()],
    ['lic', 'Licenza', ico('<circle cx="12" cy="9" r="6"/><path d="M8.5 14L7 21.5l5-2.8 5 2.8-1.5-7.5M9.6 9.1l1.7 1.7 3.1-3.3"/>'), () => vLicense()]],
  ['Lezioni e corsi',
    ['coach', 'Maestri', ico('<circle cx="12" cy="7.5" r="4"/><path d="M4.5 21c0-4.2 3.3-6.8 7.5-6.8s7.5 2.6 7.5 6.8M12 14.2v3.3"/>'), () => vCoaches()],
    ['les', 'Tariffe lezioni', ico('<path d="M12.6 3H20a1 1 0 0 1 1 1v7.4L11.9 20.5a1.6 1.6 0 0 1-2.3 0l-6.1-6.1a1.6 1.6 0 0 1 0-2.3z"/><circle cx="16.6" cy="7.4" r="1.2"/>'), () => vLessonSet()],
    ['courses', 'Corsi', func('courses'), () => vCourses()]],
  ['Vendite',
    ['cards', 'Tessere', func('cards'), () => vTypes()],
    ['acts', 'Attività sociali', func('acts'), () => vActSet()],
    ['art', 'Articoli', func('shop'), () => vArticles()],
    ['credit', 'Conto crediti', func('credit'), () => vCreditSet()],
    ['doc', 'Scontrini', SLIP, () => vDocSet()]],
  ['', ['users', 'Accessi', ico('<rect x="4.5" y="10.5" width="15" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5M12 14.8v2"/>'), () => vUsers()]],
];
/** Su schermo largo il menu sta a sinistra della sezione; su quello stretto si vede il menu (`U.menu`) oppure la sezione. */
function vConf() {
  const k = conf(), mine = CONF.map(([t, ...xs]) => [t, xs.filter(x => boss() || ['sum', 'bal', 'users'].includes(x[0]))]).filter(g => g[1].length);
  const [, title, , view] = mine.flatMap(g => g[1]).find(x => x[0] === k);
  const item = ([v, l, i]) => { const todo = v === 'set' && !S.cfg.checked; return `<button id="sec-${v}" data-a="conf" data-v="${v}"${k === v ? ' aria-current="page"' : ''}>${i}<span>${l}${todo ? ' <small>Da controllare</small>' : ''}</span></button>`; };
  return `<div class="conf${U.menu ? ' menu' : ''}"><nav class="side" aria-label="Sezioni della configurazione"><h2>Configurazione</h2>${mine.map(([t, xs]) => `<div class="grp"${t ? ` role="group" aria-label="${t}"` : ''}>${t ? `<p>${t}</p>` : ''}${xs.map(item).join('')}</div>`).join('')}</nav>
 <div class="sec"><button class="link up-to" id="conf-back" data-a="conf-menu">‹ Configurazione</button>${['set', 'names', 'fill', 'co', 'lic', 'les', 'credit', 'doc'].includes(k) ? `<div class="bar"><h2>${title}</h2></div>` : ''}${view()}</div></div>`;
}
const dateBar = x => `<div class="bar"><h2>${longD(U.date)}</h2><button data-a="go" data-v="-1" aria-label="Giorno precedente">‹</button><button data-a="go" data-v="0">Oggi</button><button data-a="go" data-v="1" aria-label="Giorno successivo">›</button><input type="date" id="cdate" value="${U.date}" aria-label="Vai al giorno"><div class="end">${x}</div></div>`;
/** Sport mostrato toccando il nome di un campo: per i campi doppi il secondo, perché il primo si sceglie già dagli altri campi. */
const filterOf = c => c.sp.at(-1);
function vCal() {
  if (!R.sportsOf(S.cfg).includes(U.filter)) U.filter = 'tutti';
  // Un campo tolto si vede ancora nei giorni in cui è stato usato.
  const C = S.cfg, bs = S.b.filter(b => b.date === U.date && live(b)), cs = courts(c => bs.some(b => b.court === c.id)).filter(c => U.filter === 'tutti' || c.sp.includes(U.filter));
  let h = dateBar(`<input class="find" id="find" type="search" placeholder="Cerca un nome" aria-label="Cerca un nome" value="${esc(U.find)}"><button class="main" data-a="new">Nuova prenotazione</button>`);
  const shut = R.isClosed(C, U.date), offs = R.shutOn(C, U.date), stuck = U.date < today() ? 0 : bs.filter(b => R.inShut(C, b) && !R.NO_PLAY.includes(b.type)).length;
  if (shut && !bs.length) return h + `<div class="closed"><h3>Circolo chiuso</h3><p class="mut">${boss() ? 'Le chiusure si cambiano in Configurazione.' : 'Le chiusure le cambia il gestore.'}</p></div>`;
  if (stuck) h += `<p class="err" style="margin-bottom:10px">Circolo chiuso${shut ? '' : ' ' + R.shutText(C, U.date)}, ma ${stuck === 1 ? 'resta 1 prenotazione' : `restano ${stuck} prenotazioni`} da spostare o annullare.</p>`;
  const { open, close: shutAt } = R.hours(C, U.date), A = Math.floor(Math.min(open, ...bs.map(b => b.start)) / 60) * 60, Z = Math.max(shutAt, ...bs.map(b => b.start + b.dur)), H = px(Z - A);
  h += `<div class="cal" id="cal" data-from="${A}" tabindex="0" aria-label="Calendario dei campi"><div class="grid" style="grid-template-columns:52px repeat(${cs.length},minmax(116px,1fr));min-width:${52 + 116 * cs.length}px"><div class="ch corner">${U.filter === 'tutti' ? '' : '<button id="all-courts" data-a="filter" data-v="tutti" aria-label="Mostra tutti i campi" title="Mostra tutti i campi">×</button>'}</div>`;
  h += cs.map(c => { const k = filterOf(c), t = `Mostra solo i campi di ${SPORTS[k].n.toLowerCase()}`; return `<div class="ch"><button id="ch-${c.id}" data-a="filter" data-v="${k}" ${on(U.filter === k)} aria-label="${cn(c.id)}: ${t.toLowerCase()}" title="${t}">${pic(c.sp)}<span>${cn(c.id)}${c.sp[1] ? `<small>${cap(sportNames(c.sp).join(', ').replace(' a 5', '').toLowerCase())}</small>` : ''}</span></button></div>`; }).join('');
  h += `<div class="axis" style="height:${H}px">`; for (let t = A; t < Z; t += 60) h += `<span style="top:${px(t - A)}px">${hm(t)}</span>`; h += '</div>';
  const now = R.clock(), q = U.find.trim().toLowerCase();
  for (const c of cs) {
    h += `<div class="col" data-col="${c.id}" style="height:${H}px">`;
    for (const [a, z] of offs) h += `<div class="shut" style="top:${px(a - A)}px;height:${px(z - a)}px">Chiuso</div>`;
    if (!c.off) for (let t = open; t < shutAt; t += R.SLOT) if (!offs.some(([a, z]) => a <= t && t < z) && !bs.some(b => b.court === c.id && b.start <= t && b.start + b.dur > t))
      h += `<button class="slot" style="top:${px(t - A)}px;height:${px(R.SLOT)}px" data-a="slot" data-c="${c.id}" data-t="${t}" aria-label="Prenota ${cn(c.id)} alle ${hm(t)}">+ ${hm(t)}</button>`;
    for (const b of bs.filter(b => b.court === c.id)) {
      const d = due(b), r = refund(b), coach = coachName(b.coach), n = b.pl.length, les = b.type === 'lezione', names = b.pl.map(p => p.n).filter(Boolean), alone = coach && !names.length, sub = !d && !r && R.freeSeats(b) ? 'Allievi da inserire' : n ? (b.st === 'assente' ? 'Non presentati' : d ? 'Da pagare ' + eur(d) : r ? 'Da rendere ' + eur(r) : b.type === 'lezione' ? 'Lezione pagata' : 'Pagato') : b.type === 'lezione' ? (b.paid ? 'Lezione pagata' : 'Lezione da pagare') : TYPES[b.type];
      const hit = q && [b.name, coach, ...b.pl.map(p => p.n)].some(x => x.toLowerCase().includes(q)), title = alone ? coach : b.name + (les && names.length > 1 ? ` +${names.length - 1}` : ''), color = b.type === 'gioco' ? b.sport : ['lezione', 'corso'].includes(b.type) ? b.type : 'grey';
      h += `<button class="bk ${b.type}${isPaid(b) ? ' paid' : ''}${q ? (hit ? ' hit' : ' dim') : ''}" style="--c:var(--${color});top:${px(b.start - A) + 1}px;height:${px(b.dur) - 2}px" data-a="open" data-id="${b.id}" aria-label="${esc(`${alone ? 'Lezione' : b.name}${les && names.length > 1 ? ` e altri ${names.length - 1}` : ''}, ${SPORTS[b.sport].n}, ${coach ? `maestro ${coach}, ` : ''}${c.n}, dalle ${hm(b.start)} alle ${hm(b.start + b.dur)}, ${sub}`)}"><b>${esc(title)}</b>${coach && !alone ? `<span>Con ${esc(coach)}</span>` : ''}<span>${sub}</span>${b.dur >= (coach && !alone ? 90 : 60) ? `<span>${hm(b.start)}-${hm(b.start + b.dur)}${c.sp[1] && b.type !== 'chiusura' ? ' ' + SPORTS[b.sport].n : ''}</span>` : ''}</button>`;
    }
    if (U.date === now.date && now.min >= A && now.min < Z) h += `<div class="now" style="top:${px(now.min - A)}px"></div>`;
    h += '</div>';
  }
  return h + '</div></div>';
}
function vSum() {
  const ds = Array.from({ length: U.range }, (_, i) => add(U.date, i)), bs = S.b.filter(b => ds.includes(b.date)), C = S.cfg;
  const g = bs.filter(b => b.pl.length); // prenotazioni e lezioni
  const sum = f => g.reduce((s, b) => s + f(b), 0), tot = sum(b => b.st === 'annullata' ? 0 : b.price), left = sum(due), back = sum(refund), sold = sum(b => b.pl.reduce((s, p) => s + R.artSum(p), 0)) + ds.reduce((s, d) => s + (S.shop[d] || 0), 0);
  const used = ds.reduce((s, d) => s + (S.used[d] || 0), 0), cashOf = k => ds.reduce((s, d) => s + (S.cash[d]?.[k] || 0), 0), firms = Object.keys(CO.COMPANIES), cash = firms.reduce((s, k) => s + cashOf(k), 0);
  const cs = courts(c => bs.some(b => live(b) && b.court === c.id)), bands = [[0, 780], [780, 1080], [1080, 1440], [0, 1440]];
  /** Minuti tra x e y dentro la fascia e dentro l'orario di apertura di quel giorno, tolte le chiusure. */
  const inside = (d, [a, z], x = 0, y = 1440) => R.openSpans(C, d).reduce((s, [o, c]) => s + Math.max(0, Math.min(z, c, y) - Math.max(a, o, x)), 0);
  const occ = (c, k) => { const av = ds.reduce((s, d) => s + inside(d, k), 0) * (c ? 1 : cs.length); if (!av) return null; return Math.round(100 * bs.filter(b => live(b) && !R.NO_PLAY.includes(b.type) && (!c || b.court === c)).reduce((s, b) => s + inside(b.date, k, b.start, b.start + b.dur), 0) / av); };
  const all = occ(null, bands[3]), row = b => `<button class="due" data-a="open" data-id="${b.id}"><span>${esc(b.name)}<br><span class="mut small">${fmt(b.date, { weekday: 'short', day: 'numeric', month: 'short' })}, ${hm(b.start)}, ${cn(b.court)}${({ tardiva: ', disdetta tardiva', assente: ', non presentati', annullata: ', annullata' })[b.st] || ''}</span></span><b>${eur(due(b) || refund(b))}</b></button>`;
  const dl = g.filter(due).sort((a, b) => (b.st !== 'ok') - (a.st !== 'ok') || a.date.localeCompare(b.date) || a.start - b.start), rl = g.filter(refund);
  const cell = (c, b) => { const v = occ(c, b); return v === null ? '<td>-</td>' : `<td class="h" style="--p:${v}">${v}%</td>`; };
  return dateBar(`<div class="chips" style="margin:0"><button data-a="range" data-v="1" ${on(U.range === 1)}>Un giorno</button><button data-a="range" data-v="7" ${on(U.range === 7)}>7 giorni</button></div>`) +
    `<div class="figs"><div><b>${all === null ? '-' : all + '%'}</b>campi occupati</div><div><b>${eur(tot)}</b>valore delle prenotazioni</div>${sold ? `<div><b>${eur(sold)}</b>articoli venduti</div>` : ''}<div><b>${eur(left)}</b>da incassare</div>${back ? `<div><b>${eur(back)}</b>da restituire</div>` : ''}<div><b>${eur(cash)}</b>${U.range === 1 ? 'incassati in questo giorno' : 'incassati in questi giorni'}</div>${used ? `<div><b>${eur(used)}</b>pagati con il conto crediti</div>` : ''}</div>
 <section class="firms" aria-labelledby="firms"><h3 id="firms">Incassi per azienda</h3><div class="figs">${firms.map(k => `<div><b>${eur(cashOf(k))}</b>${esc(S.firms[k] || CO.COMPANIES[k].n)}<br><span class="mut small">${k === 'soci' ? 'quote, iscrizioni e ricariche dei soci, tessere' : 'quote e iscrizioni dei frequentatori, tutti gli articoli'}</span></div>`).join('')}</div>
 <p class="mut small">Le quote vanno all’azienda di chi paga: conta se è socio il giorno della partita. Le ricariche del conto crediti sono solo dei soci. I posti senza nome seguono chi ha prenotato. Le iscrizioni alle attività sociali seguono chi si iscrive: conta se è socio il giorno in cui paga. Gli articoli vanno sempre all’azienda fiscale, anche se li compra un socio.</p></section>
 <p class="mut small" style="margin:0 0 24px">Gli incassi contano il giorno in cui la quota è stata segnata come pagata, anche per partite di altri giorni, le tessere e gli articoli del Proshop venduti quel giorno, le iscrizioni alle attività sociali e le ricariche del conto crediti, senza lo sconto. Così si confrontano con la cassa. Quello che si paga con il conto crediti è a parte, perché è già stato incassato con la ricarica.</p>
 <div class="two"><section><h3>Occupazione per campo e fascia oraria</h3><table><thead><tr><th>Campo</th><th>Fino alle 13</th><th>13-18</th><th>Dalle 18</th><th>Totale</th></tr></thead><tbody>${cs.map(c => `<tr><td>${cn(c.id)}</td>${bands.map(b => cell(c.id, b)).join('')}</tr>`).join('')}</tbody></table></section>
 <section>${rl.length ? `<h3>Da restituire</h3>${rl.map(row).join('')}<br>` : ''}<h3>Da incassare</h3>${dl.slice(0, U.all ? 999 : 10).map(row).join('') || '<p class="mut">Nulla da incassare.</p>'}${dl.length > 10 ? `<button data-a="all" style="margin-top:12px">${U.all ? 'Mostra meno' : `Mostra tutte (${dl.length})`}</button>` : ''}</section></div>`;
}
/** Ricavi del giorno: una riga per argomento e per ogni corso incassato, una colonna per azienda. Finché il giorno scelto non è arrivato si vedono i puntini. */
function vBalance() {
  const rows = S.bal?.date === U.date ? S.bal.rows : null, courses = rows ? S.bal.courses : [], firms = Object.keys(CO.COMPANIES), used = S.used[U.date] || 0;
  const lines = Object.entries(R.INCOME).flatMap(([k, l]) => k === 'corsi' && courses.length ? Object.keys(SPORTS).flatMap(s => courses.filter(c => c.sport === s)).map(c => ['corso-' + c.id, `${esc(c.name)} <span class="mut small">corso di ${SPORTS[c.sport].n.toLowerCase()}</span>`]) : [[k, l]]);
  const of = (k, f) => f ? rows[k]?.[f] ?? 0 : firms.reduce((s, x) => s + of(k, x), 0), tot = f => lines.reduce((s, [k]) => s + of(k, f), 0);
  const money = fn => rows ? eur(fn()) : '…', cell = (k, f) => `<td${rows && !of(k, f) ? ' class="mut"' : ''}>${money(() => of(k, f))}</td>`;
  return dateBar('') + `<div class="figs"><div><b>${money(() => tot())}</b>ricavi del giorno</div>${firms.map(f => `<div><b>${money(() => tot(f))}</b>${esc(firm(f))}</div>`).join('')}</div>
 <div class="users balance"><table><thead><tr><th>Ricavi</th>${firms.map(f => `<th>${esc(firm(f))}</th>`).join('')}<th>Totale</th></tr></thead>
 <tbody>${lines.map(([k, l]) => `<tr><td>${l}</td>${firms.map(f => cell(k, f)).join('')}${cell(k)}</tr>`).join('')}</tbody>
 <tfoot><tr><td>Totale</td>${firms.map(f => `<td>${money(() => tot(f))}</td>`).join('')}<td>${money(() => tot())}</td></tr></tfoot></table></div>
 <p class="mut small" style="margin-top:14px">Conta il denaro incassato in questo giorno, IVA compresa, anche per partite di altri giorni. Le quote restituite sono già tolte. La luce sta nello sport, il campo delle lezioni nelle lezioni.</p>
 <p class="mut small" style="margin-top:6px">Ciò che si paga con il conto crediti non compare, perché è già un ricavo al momento della ricarica${used > 0 ? `: in questo giorno sono ${eur(used)}` : ''}.</p>`;
}
function vSet() {
  const C = S.cfg, id = k => 'c-' + k.replaceAll('.', '-');
  const hours = [...Array(49).keys()].map(i => [i * 30, hm(i * 30)]);
  const t = (k, l) => `<label>${l}<select id="${id(k)}" data-cfg="${k}">${opts(hours, C[k])}</select></label>`;
  const n = (k, l, v, s = .5) => `<label>${l}<input type="number" min="0" step="${s}" inputmode="decimal" id="${id(k)}" data-cfg="${k}" value="${v}"></label>`;
  const rates = (p, r, d = '') => [['gs', 'Giorno, socio €'], ['ge', 'Giorno, esterno €'], ['ss', 'Sera, socio €'], ['se', 'Sera, esterno €']].map(([k, l]) => n(p + k, l, r[d + k])).join('');
  return `${C.checked ? '' : '<div class="note"><b>Orari, tariffe e disdetta sono valori di esempio.</b> Controllali prima di usare i prezzi con i clienti.<div class="row"><button data-a="checked">Ho controllato, sono giusti</button></div></div>'}<p class="mut">Ogni valore si salva appena esci dalla casella e vale per tutti. Il prezzo vale per la durata indicata; per durate più lunghe cresce in proporzione. I prezzi già prenotati restano uguali.</p>
 <h3 style="margin-top:22px">Orari di apertura</h3><div class="two hrs">${[['', 'Dal lunedì al venerdì'], ['w', 'Sabato e domenica']].map(([p, l]) => `<div role="group" aria-label="${l}"><h4>${l}</h4><div class="set">${t(p + 'open', 'Apertura')}${t(p + 'close', 'Chiusura')}</div></div>`).join('')}</div>
 <h3>Regole e fasce</h3><div class="set">${t('sera', 'Tariffa serale dalle')}${t('luci', 'Luci dalle')}${n('adv', 'Giorni di anticipo', C.adv, 1)}${n('free', 'Disdetta gratuita (ore)', C.free, 1)}</div>
 ${R.sportsOf(C).map(k => { const s = SPORTS[k], p = 'sp.' + k + '.', r = C.sp[k]; return `<div class="sh" style="--c:var(--${k})"><i></i><h3>${s.n}</h3></div><div class="set">${n(p + 'dur', 'Durata minima (minuti)', r.dur, 30)}<label>Il giocatore può allungare<select id="${id(p + 'ext')}" data-cfg="${p}ext">${opts([['true', 'Sì'], ['false', 'No']], r.ext)}</select></label>${s.dbl ? `${n(p + 'l', 'Luci €', r.l)}</div><h4>Singolo</h4><div class="set">${rates(p, r)}</div><h4>Doppio</h4><div class="set">${rates(p + 'd', r, 'd')}` : rates(p, r) + n(p + 'l', 'Luci €', r.l)}</div>`; }).join('')}`;
}
/** I giorni di una chiusura: uno solo, oppure dal primo all'ultimo. */
const shutDays = c => { const o = { day: 'numeric', month: 'long', year: 'numeric' }, same = n => c.from.slice(0, n) === c.to.slice(0, n); return c.from === c.to ? fmt(c.from, { weekday: 'long', ...o }) : `dal ${fmt(c.from, same(7) ? { day: 'numeric' } : same(4) ? { day: 'numeric', month: 'long' } : o)} al ${fmt(c.to, o)}`; };
/** Prenotazioni che cadono in una chiusura. Con go ognuna porta al suo giorno nel calendario. */
const hitList = (bs, go) => `<ul class="dates" tabindex="0" aria-label="Prenotazioni">${bs.map(b => `<li><b>${fmt(b.date, { weekday: 'short', day: 'numeric', month: 'short' })}</b><span>${hm(b.start)}-${hm(b.start + b.dur)}</span><span>${go ? `<button class="link" data-a="shut-go" data-v="${b.date}">${esc(b.name || TYPES[b.type])}</button>` : esc(b.name || TYPES[b.type])}<small>${cn(b.court)}</small></span></li>`).join('')}</ul>`;
/** Chiusure straordinarie di tutto il circolo. */
function vShuts() {
  const old = S.cfg.closed.filter(c => c.to < today()), next = S.cfg.closed.filter(c => c.to >= today());
  const when = c => c.start == null ? 'Tutto il giorno' : `Dalle ${hm(c.start)} alle ${hm(c.end)}`;
  return `<div class="bar"><h2>Chiusure</h2><button class="main" data-a="shut-new">Nuova chiusura</button></div><p class="mut">Vale per tutti i campi: in quei giorni, o in quelle ore, non prenotano né i giocatori né la segreteria. Per chiudere un solo campo usa Prenotazioni continuative, categoria Chiusura.</p>
 ${next.length ? `<div class="users shuts"><table><thead><tr><th>Giorni</th><th>Ore</th><th>Prenotazioni da spostare</th></tr></thead><tbody>${next.map(c => { const n = S.hits?.filter(b => b.shut === c.id).length; return `<tr><td><button class="link" data-a="shut-edit" data-id="${c.id}" aria-label="Modifica la chiusura ${shutDays(c)}">${cap(shutDays(c))}</button></td><td>${when(c)}</td><td>${n ? `<button data-a="shut-hits" data-id="${c.id}">${n === 1 ? 'Vedi 1 prenotazione' : `Vedi ${n} prenotazioni`}</button>` : `<span class="mut">${S.hits ? 'Nessuna' : '…'}</span>`}</td></tr>`; }).join('')}</tbody></table></div>`
    : '<div class="closed" style="margin-top:12px"><h3>Nessuna chiusura in programma</h3><p class="mut">Con “Nuova chiusura” chiudi il circolo per uno o più giorni, oppure solo per alcune ore.</p></div>'}
 ${old.length ? `<details><summary>Chiusure passate (${old.length})</summary><ul class="log">${old.reverse().map(c => `<li>${cap(shutDays(c))}, ${when(c).toLowerCase()}</li>`).join('')}</ul></details>` : ''}`;
}
const listDays = ds => DAYS.filter(([d]) => ds.includes(d)).map(([, l]) => l);
/** I giorni di una regola, abbreviati quando sono la settimana intera o una delle sue due parti. */
const daysText = ds => { const k = [...ds].sort().join(''); return k === '0123456' ? 'Tutti i giorni' : k === '12345' ? 'Dal lunedì al venerdì' : k === '06' ? 'Sabato e domenica' : cap(listDays(ds).join(', ')); };
const cap = s => s[0].toUpperCase() + s.slice(1);
/** Turni fissi: regole di prenotazione solo per i giocatori. */
function vSlots() {
  const C = S.cfg, rank = Object.keys(SPORTS), rs = [...C.slots].sort((a, b) => rank.indexOf(a.sport) - rank.indexOf(b.sport) || a.turns[0][0] - b.turns[0][0]);
  return `<div class="bar"><h2>Turni fissi</h2><button class="main" data-a="slot-new">Nuova regola</button></div><p class="mut">Valgono solo per le prenotazioni fatte dai giocatori: un turno fisso si prenota per intero, senza iniziare prima o dopo. Gestore e segreteria prenotano come vogliono. Le prenotazioni già fatte restano come sono.</p>
 ${rs.length ? `<div class="users turns"><table><thead><tr><th>Sport</th><th>Giorni</th><th>Turni</th></tr></thead><tbody>${rs.map(r => `<tr><td><button class="link" data-a="slot-edit" data-id="${r.id}" aria-label="${esc(`${SPORTS[r.sport].n}, ${daysText(r.days)}: modifica`)}">${SPORTS[r.sport].n}</button></td><td>${daysText(r.days)}</td><td>${r.turns.map(t => `<span class="turn" style="--c:var(--${r.sport})">${R.turnText(t)}</span>`).join('')}${R.offTurns(C, r).map(x => `<small class="err">${R.turnText(x.turn)} non vale di ${listDays(x.days).join(' e di ')}: è fuori dall’orario di apertura.</small>`).join('')}</td></tr>`).join('')}</tbody></table></div>`
    : '<div class="closed" style="margin-top:12px"><h3>Nessun turno fisso</h3><p class="mut">I giocatori scelgono liberamente ora di inizio e durata. Con “Nuova regola” fissi i turni di uno sport, per esempio quelli serali.</p></div>'}`;
}
/** Tappabuchi: si attiva o no, e vale solo per i giocatori. */
function vFill() {
  const on = S.cfg.fill;
  return `<p class="mut">Il giocatore non può prenotare online se lascia 30 minuti vuoti tra la sua prenotazione e quella prima o dopo, perché nessuno potrebbe più prenotarli. Lo stesso vale tra la sua prenotazione e l’apertura o la chiusura del circolo.</p>
 <div class="set" style="margin:18px 0 8px"><label>Tappabuchi<select id="c-fill" data-cfg="fill">${opts([['false', 'Non attivo'], ['true', 'Attivo']], on)}</select></label></div>
 <p class="mut">${on ? 'I giocatori non vedono gli orari che lascerebbero un buco.' : 'I giocatori prenotano a qualsiasi ora libera, anche lasciando 30 minuti vuoti.'}</p>
 <h3 style="margin-top:26px">Quando non si applica</h3><ul class="log bul"><li>Gestore e segreteria prenotano come vogliono.</li><li>I turni fissi si possono sempre prenotare, perché il loro orario lo decide il circolo.</li><li>Se in uno spazio libero ogni scelta lascerebbe un buco, il giocatore può prenotare lo stesso. Per esempio, tra due prenotazioni restano 2 ore e il padel dura 90 minuti.</li></ul>`;
}
function vNames() {
  const C = S.cfg, x = (k, l, v, max = 40) => `<label>${l}<input maxlength="${max}" autocomplete="off" id="c-${k.replaceAll('.', '-')}" data-cfg="${k}" value="${esc(v)}"></label>`;
  const sel = (k, l, v, o) => `<label>${l}<select id="c-${k.replaceAll('.', '-')}" data-cfg="${k}">${opts([['', 'Da indicare'], ...o], v)}</select></label>`;
  return `<p class="mut">Ogni valore si salva appena esci dalla casella. I nomi compaiono nel calendario e ai giocatori; le prenotazioni già fatte restano al loro posto.</p>
 <div class="names"><h3>Circolo</h3>${x('name', 'Nome', C.name)}${x('addr', 'Indirizzo', C.addr ?? '', R.PLACE.addr)}${x('city', 'Città', C.city ?? '', R.PLACE.city)}<p class="mut small">Indirizzo e città li vedono i giocatori nell’elenco dei circoli. La sede legale sta in Aziende.</p></div>
 <h3 style="margin-top:26px">Foto del circolo</h3><div class="logo"><div class="pic cover">${C.photo ? photo('Foto del circolo') : '<span class="mut small">Nessuna foto</span>'}</div><div><div class="row"><label class="btn">${C.photo ? 'Cambia foto' : 'Carica foto'}<input type="file" id="photo" accept="image/png,image/jpeg,image/webp" aria-label="${C.photo ? 'Cambia' : 'Carica'} la foto del circolo"></label>${C.photo ? '<button class="danger" data-a="photo-del" aria-label="Togli la foto del circolo">Togli</button>' : ''}</div><p class="mut small">I giocatori la vedono come sfondo del circolo, nell’elenco in cui scelgono dove giocare. Meglio una foto orizzontale. PNG, JPG o WebP.</p></div></div>
 <div class="bar" style="margin:26px 0 4px"><h3>Campi</h3></div><p class="mut">I campi e i loro sport li imposta TheClub${us() ? ', dalla scheda del circolo' : ': per aggiungerne o toglierne uno contattaci'}. Superficie e copertura descrivono il campo ai giocatori: ciò che resta da indicare non si mostra. Dove le luci sono comprese il prezzo non aumenta con il buio e il giocatore lo legge accanto alla tariffa; dove sono a parte si aggiunge, dalle ${hm(C.luci)}, il costo scritto in Orari e tariffe.</p>
 <datalist id="floors">${R.FLOORS.map(f => `<option value="${f}">`).join('')}</datalist>
 <div class="courts">${courts().map(c => { const p = `about.${c.id}.`, d = R.about(C, c.id); return `<div class="nm" role="group" aria-label="${esc(c.n)}">${pic(c.sp)}<div>${x('courts.' + c.id, sportNames(c.sp).join(' e '), c.n)}${x(p + 'fondo', 'Superficie', d.fondo).replace('<input', '<input list="floors" placeholder="Da indicare"')}${sel(p + 'cop', 'Copertura', d.cop, [['si', 'Coperto'], ['no', 'Scoperto']])}${sel(p + 'luci', 'Luci in tariffa', d.luci, [['si', 'Comprese'], ['no', 'A parte']])}</div></div>`; }).join('')}</div>`;
}
/** La licenza di TheClub, in sola lettura anche per il gestore. Qui andranno anche i pacchetti abilitati e non. */
function vLicense() {
  const l = S.license, [k, state] = R.subState(l), left = k === 'quasi' ? Math.round((Date.parse(l.end) - Date.parse(today())) / 864e5) : 0, day = d => d ? itD(d) : '<span class="mut">Da impostare</span>';
  const note = { quasi: left ? `${left === 1 ? 'Manca 1 giorno' : `Mancano ${left} giorni`} alla scadenza.` : 'La licenza scade oggi.', scaduto: 'La licenza è scaduta.' }[k];
  return `<p class="mut">La licenza con cui il circolo usa TheClub.</p>
 <section class="card" aria-label="Licenza"><dl class="facts"><div><dt>Stato</dt><dd><span class="tag ${k}">${state}</span></dd></div><div><dt>Attivazione</dt><dd>${day(l.start)}</dd></div><div><dt>Scadenza</dt><dd>${day(l.end)}</dd></div></dl>${note ? `<p style="margin-top:12px"><b>${note}</b></p>` : ''}</section>
 <p class="mut small" style="margin-top:12px">${l.end ? 'La scadenza è l’ultimo giorno compreso. ' : ''}Le date le imposta TheClub${us() ? ', dalla scheda del circolo' : ': per cambiarle o rinnovare la licenza contattaci'}.</p>`;
}
/** Valori rifiutati: restano nella casella con il motivo, finché non si correggono. */
let badCo = {};
function vCoaches() {
  const ks = S.coaches.filter(k => k.active);
  return `<div class="bar"><h2>Maestri</h2><button class="main" data-a="coach-new">Nuovo maestro</button></div><p class="mut">Prenotando una lezione si sceglie tra i maestri di quella disciplina.</p>
 ${ks.length ? `<div class="users"><table><thead><tr><th>Cognome e nome</th><th>Discipline</th></tr></thead><tbody>${ks.map(k => `<tr><td><button class="link" data-a="coach" data-id="${k.id}">${esc(k.surname)} ${esc(k.name)}</button></td><td>${k.sports.map(s => SPORTS[s].n).join(', ')}</td></tr>`).join('')}</tbody></table></div>`
    : '<div class="closed" style="margin-top:12px"><h3>Nessun maestro inserito</h3><p class="mut">Inizia con “Nuovo maestro”: senza maestri non si possono prenotare lezioni.</p></div>'}`;
}
const howMany = n => n === 1 ? '1 persona' : n + ' persone';
function vLessonSet() {
  return `<p class="mut">Euro a persona per un’ora di lezione, campo e luce compresi. Per lezioni più lunghe o più corte cambia in proporzione. Ognuno paga la tariffa della sua categoria. Con la tariffa a 0 la lezione non si può prenotare. Ogni valore si salva appena esci dalla casella; le lezioni già prenotate mantengono il prezzo.</p>
 <div class="lessons">${sportOpts().map(([k]) => [k, SPORTS[k]]).map(([k, s]) => `<section aria-labelledby="les-${k}"><div class="sh" style="--c:var(--${k})"><i></i><h3 id="les-${k}">${s.n}</h3></div><table><thead><tr><th>Persone</th>${Object.values(R.CATS).map(l => `<th>${l} €</th>`).join('')}</tr></thead><tbody>${Array.from({ length: R.LESSON_MAX }, (_, i) => `<tr><th scope="row">${howMany(i + 1)}</th>${Object.entries(R.CATS).map(([c, l]) => `<td><input type="number" min="0" step=".5" inputmode="decimal" id="c-les-${k}-${c}-${i}" data-cfg="les.${k}.${c}.${i}" value="${S.cfg.les[k][c][i]}" aria-label="${s.n}, ${howMany(i + 1)}, ${l.toLowerCase()}, euro a persona"></td>`).join('')}</tr>`).join('')}</tbody></table></section>`).join('')}</div>`;
}
// ---------- corsi ----------
const times = n => n === 1 ? '1 volta' : n + ' volte';
const orList = xs => xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' o ' + xs.at(-1);
const range = cs => { const a = Math.min(...cs), z = Math.max(...cs); return a === z ? eur(a) : `da ${eur(a)} a ${eur(z)}`; };
function vCourses() {
  const row = c => {
    const cs = c.lengths.flatMap(R.coursePrices), rates = [...new Set(c.lengths.flatMap(l => c.freqs.filter(f => l.pr[f]).flatMap(f => l.pay[f])))].sort((a, b) => a - b), parts = c.lengths.length - 1;
    return `<tr class="${c.end < today() ? 'off' : ''}"><td><button class="link" data-a="course" data-id="${c.id}">${esc(c.name)}</button></td><td>${SPORTS[c.sport].n}</td><td>${itD(c.start)} - ${itD(c.end)}</td><td>${parts ? parts + ' periodi' : 'Intero'}</td><td>${c.freqs.length === 1 ? times(c.freqs[0]) : orList(c.freqs) + ' volte'}</td><td>${cs.length ? range(cs).replace(/^da (.*) € a /, '$1 - ') : '<span class="err">Da inserire</span>'}</td><td>${!cs.length ? '' : rates.at(-1) > 1 ? orList(rates.map(n => n === 1 ? 'Unico' : n)) + ' rate' : 'Unico'}</td></tr>`;
  };
  return `<div class="bar"><h2>Corsi</h2><button class="main" data-a="course-new">Nuovo corso</button></div><p class="mut">I corsi sono riservati ai soci. Le iscrizioni si prendono dalla barra in alto, con l’icona del cappello. Per ognuno si decidono periodo, volte alla settimana, prezzi e rate. Un corso può essere diviso in più periodi, per esempio due quadrimestri, ognuno con i suoi prezzi.</p>
 ${S.courses.length ? `<div class="users"><table><thead><tr><th>Corso</th><th>Disciplina</th><th>Quando</th><th>Divisione</th><th>Alla settimana</th><th>Prezzi</th><th>Pagamento</th></tr></thead><tbody>${S.courses.map(row).join('')}</tbody></table></div>`
    : '<div class="closed" style="margin-top:14px"><h3>Nessun corso</h3><p class="mut">Inizia con “Nuovo corso”.</p></div>'}`;
}
/** Nella finestra i prezzi sono testo in euro, vuoto se non si può scegliere. */
const newLength = l => ({ pr: {}, pay: {}, due: {}, ...l });
/** In quante rate si può pagare la frequenza f: all'inizio solo il pagamento unico. */
const payOf = (l, f) => l.pay[f] ?? [1];
const toCourse = t => ({ name: t.name, active: t.active, sport: t.sport, start: t.start, end: t.end, freqs: t.freqs, lengths: t.lengths.map(l => ({ name: l.name, start: l.start, end: l.end, due: l.due,
  pay: Object.fromEntries(t.freqs.map(f => [f, payOf(l, f)])), pr: Object.fromEntries(t.freqs.map(f => [f, Math.round(+(l.pr[f] || 0) * 100)])) })) });
const fromCourse = c => ({ ...structuredClone(c), lengths: c.lengths.map(l => ({ ...structuredClone(l), pr: Object.fromEntries(Object.entries(l.pr).map(([f, c]) => [f, c ? String(c / 100) : ''])) })) });
const datesOk = l => R.isDate(l.start) && R.isDate(l.end) && l.end > l.start;
const planDue = (l, n) => datesOk(l) ? R.rateDates(l.start, l.end, n) : Array(n - 1).fill('');
/** Un nome scritto dal gestore resta; quelli proposti (1° quadrimestre) seguono la nuova durata. */
const keepName = l => l?.name.trim() && !/^\d° (mese|(bi|tri|quadri|se)mestre|periodo)$/.test(l.name) ? { name: l.name } : {};
/** Dopo un cambio di date: periodi e scadenze rimasti fuori, o ancora vuoti, si ricalcolano; quelli che vanno bene restano. */
function tidyCourse() {
  const t = D.t, [all, ...ps] = t.lengths; Object.assign(all, { start: t.start, end: t.end });
  if (datesOk(all) && ps.length && !(ps[0].start === t.start && ps.at(-1).end === t.end && ps.every((p, i) => datesOk(p) && (!i || p.start > ps[i - 1].end)))) R.courseParts(t.start, t.end, ps.length).forEach((x, i) => Object.assign(ps[i], x, keepName(ps[i])));
  for (const l of t.lengths) tidyDue(l);
}
function tidyDue(l) { for (const n in l.due) if (datesOk(l) && l.due[n].some(d => !d || d < l.start || d > l.end)) l.due[n] = planDue(l, +n); }
/** Riscrive nomi e date dei periodi e scadenze senza ridisegnare: chi sta scrivendo una data non perde il punto. */
function syncCourse() {
  for (const i of dlg.querySelectorAll('.len input:is([data-k],[data-n])')) if (i !== document.activeElement) { const { l, k, n, j } = i.dataset, x = D.t.lengths[l]; i.value = n ? x.due[n][j] : x[k]; }
}
/** Quanto vale una rata per ogni frequenza che si può pagare così. La prima può avere un centesimo in più. */
const rateText = (l, n) => D.t.freqs.filter(f => payOf(l, f).includes(n) && +l.pr[f] > 0).map(f => `${times(f)}: ${eur(split(Math.round(+l.pr[f] * 100), n)[0])} a rata`).join(' · ');
function vCourse() {
  const t = D.t, parts = t.lengths.length > 1 ? t.lengths.length - 1 : 1;
  const block = (l, i) => {
    const id = 'h-l' + i, ns = R.COURSE_RATES.filter(n => n > 1 && t.freqs.some(f => payOf(l, f).includes(n))), title = i ? l.name || 'Periodo ' + i : parts > 1 ? 'Corso intero' : 'Prezzi e pagamento';
    return `<section class="len" aria-label="${esc(title)}">${i ? `<div class="f"><label>Nome del periodo<input id="${id}-name" data-l="${i}" data-k="name" maxlength="40" autocomplete="off" value="${esc(l.name)}"></label><label>Dal<input type="date" id="${id}-start" data-l="${i}" data-k="start" value="${l.start}"></label><label>Al<input type="date" id="${id}-end" data-l="${i}" data-k="end" value="${l.end}"></label></div>`
      : `<h3>${title}</h3>${parts > 1 ? '<p class="mut small">Per chi si iscrive a tutti i periodi insieme.</p>' : ''}`}
  <div class="prices">${t.freqs.map(f => `<div><label>${times(f)} a settimana €<input type="number" min="0" step="any" inputmode="decimal" id="${id}-${f}" data-l="${i}" data-f="${f}" value="${esc(l.pr[f] ?? '')}"></label>
  <div><p id="${id}-pay-${f}">Pagamento unico o a rate</p><div class="rates" role="group" aria-label="${times(f)} a settimana, pagamenti possibili">${R.COURSE_RATES.map(n => `<button id="${id}-rate-${f}-${n}" data-a="course-rate" data-id="${i}" data-f="${f}" data-v="${n}" ${on(payOf(l, f).includes(n))}${n > 1 ? ` aria-label="${n} rate"` : ''}>${n === 1 ? 'Unico' : n}</button>`).join('')}<span aria-hidden="true">rate</span></div></div></div>`).join('')}</div>
  ${ns.map(n => `<div class="plan"><p><b>In ${n} rate</b><span class="mut" id="${id}-sum-${n}">${rateText(l, n)}</span></p><div class="dues"><span>1ª all’iscrizione</span>${l.due[n].map((d, j) => `<label>${j + 2}ª entro il<input type="date" id="${id}-due-${n}-${j}" data-l="${i}" data-n="${n}" data-j="${j}" value="${d}"></label>`).join('')}</div></div>`).join('')}
  ${i === 1 ? '<button class="link" id="h-copy" data-a="course-copy">Usa questi prezzi e queste rate anche per gli altri periodi</button>' : ''}</section>`;
  };
  return `<h2 id="dt">${t.id ? esc(D.title) : 'Nuovo corso'}</h2><div class="f">
  <label>Nome<input id="h-name" maxlength="60" autocomplete="off" placeholder="Per esempio: Scuola tennis ragazzi" value="${esc(t.name)}"></label>
  <label>Disciplina<select id="h-sport">${opts(sportOpts(t.sport), t.sport)}</select></label>
  <label>Dal<input type="date" id="h-start" value="${t.start}"></label><label>Al<input type="date" id="h-end" value="${t.end}"></label></div>
  <h3 id="h-freq">Volte alla settimana tra cui scegliere</h3><div class="chips" role="group" aria-labelledby="h-freq">${R.COURSE_FREQS.map(n => `<button id="h-freq-${n}" data-a="course-freq" data-v="${n}" ${on(t.freqs.includes(n))}>${times(n)}</button>`).join('')}</div>
  <h3 id="h-part">Come si divide</h3><div class="chips" role="group" aria-labelledby="h-part">${R.COURSE_PARTS.map(n => `<button id="h-part-${n}" data-a="course-part" data-v="${n}" ${on(parts === n)}>${n === 1 ? 'Non si divide' : n + ' periodi'}</button>`).join('')}</div>
  <p class="mut small">Lascia vuoti i prezzi di ciò che non si può scegliere${parts > 1 ? ': se ci si iscrive solo al corso intero, lascia vuoti quelli dei periodi' : ''}.</p>
  <div class="lens">${t.lengths.map(block).join('')}</div>
  ${t.id ? `<label class="open-to">Iscrizioni<select id="h-active">${opts([['true', 'Aperte'], ['false', 'Chiuse']], t.active)}</select></label>` : ''}${t.n ? '<p class="mut small" style="margin-top:10px">Chi è già iscritto mantiene periodo, prezzo e scadenze di allora.</p>' : ''}
  <div class="foot"><p id="herr" class="err" role="alert">${esc(D.err ?? '')}</p>${D.sure ? '<p class="mut">Il corso verrà tolto dall’elenco, con prezzi e rate.</p>' : ''}<div class="row"><button class="main" data-a="course-save">Salva</button>${close}${t.id && !t.ever ? `<button class="danger" data-a="course-del">${D.sure ? 'Sì, elimina' : 'Elimina'}</button>` : ''}</div></div>`;
}
/** Pagina delle iscrizioni: elenco dei corsi con le rate scadute, oppure gli iscritti a quello scelto (U.course). */
function vCourseTab() {
  if (U.course) return S.course?.id === U.course ? vPupils(S.course) : '<p class="mut">Caricamento…</p>';
  const open = c => R.openLengths(c).length > 0, xs = [...S.courses.filter(open), ...S.courses.filter(c => !open(c))], late = S.late;
  return `<div class="bar"><h2>Corsi</h2></div>
 ${xs.length ? `<div class="users slips"><table><thead><tr><th>Corso</th><th>Disciplina</th><th>Quando</th><th>Iscritti</th><th>Pagato</th><th>Da incassare</th><th>Scaduto</th><th></th></tr></thead><tbody>${xs.map(c => `<tr class="${open(c) ? '' : 'off'}"><td><button class="link" data-a="crs" data-id="${c.id}">${esc(c.name)}</button></td><td>${SPORTS[c.sport].n}</td><td>${itD(c.start)} - ${itD(c.end)}</td><td>${c.n}</td><td>${c.cash ? eur(c.cash) : ''}</td><td>${c.due ? eur(c.due) : ''}</td><td class="err">${c.late ? eur(c.late) : ''}</td><td>${open(c) ? `<button data-a="crs-new" data-id="${c.id}" aria-label="Iscrivi un socio a ${esc(c.name)}">Iscrivi</button>` : c.end < today() ? 'Finito' : c.lengths.some(l => R.coursePrices(l).length) ? 'Iscrizioni chiuse' : 'Prezzi da inserire'}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="closed"><h3>Nessun corso</h3><p class="mut">${boss() ? 'Inseriscili in Configurazione, con periodo, prezzi e rate.' : 'Li inserisce il gestore in Configurazione.'}</p>${boss() ? '<button class="main" data-a="to-courses" style="margin-top:14px">Vai ai corsi</button>' : ''}</div>`}
 ${late.length ? `<h3 style="margin-top:26px">Rate scadute</h3><div class="users slips"><table><thead><tr><th>Cognome e nome</th><th>Telefono</th><th>Corso</th><th>Scadenza</th><th>Da pagare</th><th></th></tr></thead><tbody>${late.map(r => `<tr><td>${pupilName(r)}</td><td>${esc(r.phone ?? '')}</td><td>${esc(r.title)}</td><td>${itD(r.due)}</td><td>${eur(r.left)}</td><td><button data-a="crs-rates" data-id="${r.enrolment}" aria-label="Rate di ${esc(r.who ?? 'persona eliminata')}">Rate</button></td></tr>`).join('')}</tbody></table></div>` : ''}`;
}
const pupilName = e => e.who ? `<button class="link" data-a="card" data-id="${e.person}">${esc(e.who)}</button>` : 'Persona eliminata';
function vPupils(c) {
  const xs = S.pupils, open = R.openLengths(c).length > 0, parts = c.lengths.length > 1;
  const next = e => { const r = e.rates.find(r => r.paid < r.c); return !r ? '<span class="paid-all">Tutto pagato</span>' : `${eur(r.c - r.paid)} ${r.due < today() ? `<span class="tag">scaduta il ${itD(r.due)}</span>` : r.due === today() ? 'oggi' : 'entro il ' + itD(r.due)}`; };
  return `<button class="link back-to" id="crs-back" data-a="crs-back">‹ Corsi</button><div class="bar"><h2>${esc(c.name)}</h2>${open ? `<button class="main" id="crs-new" data-a="crs-new" data-id="${c.id}">Nuova iscrizione</button>` : ''}</div>
 <p class="mut">${SPORTS[c.sport].n} · Dal ${itD(c.start)} al ${itD(c.end)} · Solo per i soci${open ? '' : c.end < today() ? ' · Finito' : ' · Iscrizioni chiuse'}</p>
 <div class="figs acts-figs"><div><b>${c.n}</b>${c.n === 1 ? 'iscritto' : 'iscritti'}</div><div><b>${eur(c.cash)}</b>pagati</div><div><b>${eur(c.due)}</b>da incassare</div>${c.late ? `<div class="err"><b>${eur(c.late)}</b>scaduti</div>` : ''}</div>
 ${xs.length ? `<div class="users slips"><table><thead><tr><th>Cognome e nome</th>${parts ? '<th>Periodo</th>' : ''}<th>Alla settimana</th><th>Rate pagate</th><th>Prossima rata</th><th>Telefono</th><th></th></tr></thead><tbody>${xs.map(e => `<tr><td>${pupilName(e)}</td>${parts ? `<td>${esc(e.name)}</td>` : ''}<td>${times(e.freq)}</td><td>${e.rates.filter(r => r.paid >= r.c).length} di ${e.rates.length}</td><td>${next(e)}</td><td>${esc(e.phone ?? '')}</td><td><button id="crs-e-${e.id}" data-a="crs-rates" data-id="${e.id}" aria-label="Rate di ${esc(e.who ?? 'persona eliminata')}">Rate</button></td></tr>`).join('')}</tbody></table></div>`
    : `<div class="closed"><h3>Nessun iscritto</h3><p class="mut">${open ? 'Inizia con “Nuova iscrizione”.' : 'Le iscrizioni sono chiuse.'}</p></div>`}`;
}
// Iscrizione: chi, periodo, frequenza e pagamento. Le scelte senza prezzo non compaiono.
async function openPupil(id) {
  const { course } = await get('/api/courses/' + id);
  D = { k: 'pupil', c: course, list: [], sel: -1, f: { person: null, name: '', phone: '', len: 0, freq: 0, n: 0 } };
  tidyPupil(); show(); if (matchMedia('(pointer:fine)').matches) $('#v-name').focus();
}
/** Dopo ogni scelta: ciò che non è disponibile torna alla prima possibilità. */
function tidyPupil() {
  const f = D.f, ls = R.openLengths(D.c), l = ls.find(l => l.i === f.len) ?? ls[0]; D.l = l; if (!l) return;
  f.len = l.i; const fs = D.c.freqs.filter(x => l.pr[x]); if (!fs.includes(f.freq)) f.freq = fs[0];
  if (!l.pay[f.freq].includes(f.n)) f.n = l.pay[f.freq][0];
  D.rates = R.courseRates(l, f.freq, f.n);
}
const pupilWho = () => { const p = D.f.person; return !p ? 'Se non c’è, aggiungila con il +.' : !p.card ? '<span class="err">È Frequentatore: i corsi sono riservati ai soci.</span> <button class="link" data-a="enrol-sell">Vendi tessera</button>'
  : `Socio fino al ${itD(p.card)}${D.l && p.card < D.l.end ? '. <b>La tessera scade prima della fine del corso.</b>' : ''}`; };
const dueNow = rs => rs.filter(r => r.due <= today()).reduce((s, r) => s + r.c, 0);
function vPupil() {
  const { c, f, l, rates } = D; if (!l) return `<h2 id="dt">${esc(c.name)}</h2><p style="margin:12px 0">Le iscrizioni a questo corso sono chiuse.</p>${close}`;
  const ls = R.openLengths(c), fs = c.freqs.filter(x => l.pr[x]), sum = rates.reduce((s, r) => s + r.c, 0), late = sum < l.pr[f.freq], now = dueNow(rates), ok = f.person?.card ? '' : 'disabled', n = f.person?.card ? Math.min(f.person.credit, now) : 0;
  const chips = (k, label, xs) => `<h3 id="v-${k}">${label}</h3><div class="chips" role="group" aria-labelledby="v-${k}">${xs.map(([v, t]) => `<button id="v-${k}-${v}" data-a="crs-pick" data-k="${k}" data-v="${v}" ${on(f[k] === v)}>${t}</button>`).join('')}</div>`;
  return `<h2 id="dt">Iscrizione: ${esc(c.name)}</h2>
  <div class="combo buyer"><label for="v-name">Socio</label><div class="addp"><button type="button" data-a="quick" aria-label="Aggiungi una persona in anagrafica" title="Aggiungi una persona in anagrafica">+</button><input id="v-name" maxlength="130" autocomplete="off" spellcheck="false" value="${esc(f.name)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-describedby="v-who" placeholder="Cerca in anagrafica"></div><div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div></div><p id="v-who" class="mut small">${pupilWho()}</p>
  ${c.lengths.length > 1 ? chips('len', 'Periodo', ls.map(x => [x.i, esc(x.name)])) : ''}<p class="mut small when">Dal ${itD(l.start)} al ${itD(l.end)}</p>
  ${chips('freq', 'Volte alla settimana', fs.map(x => [x, `${times(x)}, ${eur(l.pr[x])}`]))}
  ${chips('n', 'Pagamento', l.pay[f.freq].map(x => [x, x === 1 ? 'Unico' : x + ' rate']))}
  <div class="tot"><b>${eur(sum)}</b>${late ? ` invece di ${eur(l.pr[f.freq])}: il corso è già iniziato` : ''}${rates.length > 1 || late ? `<ol class="rlist">${rates.map((r, i) => `<li><span>${f.n === 1 ? 'Pagamento unico' : i + 1 + 'ª rata'}, ${r.due <= today() ? 'oggi' : 'entro il ' + itD(r.due)}${r.c < r.full ? `<small>Giorni che restano fino al ${itD(r.to)}, ${f.n === 1 ? 'prezzo intero' : 'rata intera'} ${eur(r.full)}</small>` : ''}</span><span>${eur(r.c)}</span></li>`).join('')}</ol>` : ', tutto all’iscrizione'}</div>
  <div id="v-credit">${n > 0 ? `<button class="purse" id="v-purse" data-a="crs-ok" data-v="credit">${PURSE}<span>Iscrivi e paga con il conto, ${eur(n)}<small>Saldo ${eur(f.person.credit)}${n < now ? `, restano da pagare oggi ${eur(now - n)}` : ''}</small></span></button>` : ''}</div><p id="v-err" class="err" role="alert"></p>
  <div class="row"><button class="main enrol-ok" id="v-pay" data-a="crs-ok" data-v="1" ${ok}>Iscrivi e incassa ${eur(now)}</button><button class="enrol-ok" id="v-later" data-a="crs-ok" data-v="" ${ok}>Iscrivi, paga dopo</button>${close}</div>`;
}
const receiptUrl = id => `/api/course-enrolments/${id}/receipt.pdf`;
/** Le rate di un iscritto: si incassano una per volta. */
function vRates() {
  const e = D.e, purse = S.purse[e.person] ?? 0, who = esc(e.who ?? 'Persona eliminata'), sum = e.rates.reduce((s, r) => s + r.c, 0), got = e.rates.reduce((s, r) => s + r.paid, 0);
  const row = (r, i) => {
    const left = r.c - r.paid, b = (v, icon, n, t) => `<button id="rt-${v}-${r.id}" data-a="crs-pay" data-id="${r.id}" data-v="${v}" aria-label="${i + 1}ª rata: paga ${eur(n)}${t}" title="Paga ${eur(n)}${t}">${icon}<span>${eur(n)}</span></button>`;
    return `<li><div><b>${i + 1}ª rata, ${eur(r.c)}</b><span class="${left > 0 && r.due < today() ? 'err' : 'mut'}">${left > 0 && r.due < today() ? 'Scaduta il' : 'Entro il'} ${itD(r.due)}</span></div><div class="fee">${left <= 0
      ? `<button id="rt-off-${r.id}" data-a="crs-pay" data-id="${r.id}" data-v="off" aria-pressed="true" aria-label="${i + 1}ª rata pagata, segna come non pagata">Pagata</button>${r.credit ? `<span class="mut small">${r.credit < r.c ? eur(r.credit) + ' ' : ''}dal conto</span>` : ''}`
      : b('cash', CASH, left, '') + (purse > 0 ? b('credit', PURSE, Math.min(purse, left), ' con il conto crediti') : '') + (r.paid ? `<button class="back" data-a="crs-pay" data-id="${r.id}" data-v="off" aria-label="Restituisci ${eur(r.paid)} già pagati">già ${eur(r.paid)} <span aria-hidden="true">×</span></button>` : '')}</div></li>`;
  };
  return `<h2 id="dt">${who}</h2><p>${esc(e.title)}${e.name === 'Corso intero' ? '' : ', ' + esc(e.name)}, ${times(e.freq)} a settimana<br>Dal ${itD(e.start)} al ${itD(e.end)}${e.phone ? `<br>Telefono <a href="tel:${esc(e.phone.replace(/[^\d+]/g, ''))}">${esc(e.phone)}</a>` : ''}</p>
  ${e.who && !e.card ? '<p class="err" style="margin-top:8px">Oggi non ha una tessera valida.</p>' : ''}
  <p class="tot" style="margin-top:12px"><b>${eur(got)}</b> pagati su ${eur(sum)}</p><ol class="rates-list">${e.rates.map(row).join('')}</ol>
  <div class="row" style="margin-top:16px"><button class="main" data-a="x">Fatto</button><a class="btn" id="rt-pdf" href="${receiptUrl(e.id)}" target="_blank" rel="noopener">Ricevuta PDF</a><button class="danger" data-a="crs-quit">Annulla iscrizione</button></div>`;
}
function vQuit() {
  const e = D.e, got = e.rates.reduce((s, r) => s + r.paid, 0), cr = e.rates.reduce((s, r) => s + r.credit, 0);
  return `<h2 id="dt">Annullare l’iscrizione?</h2><p style="margin:10px 0 16px">${esc(e.who ?? 'Persona eliminata')}, ${esc(e.title)}.<br>Le rate non pagate non saranno più dovute.${got ? ` Finora ha pagato ${eur(got)}${cr ? `, di cui ${eur(cr)} con il conto crediti` : ''}: scegli se restituirli.` : ' Non c’è nulla da restituire.'}${cr && !e.person ? ' Il credito non può tornare sul conto, perché la persona è stata eliminata.' : ''}</p>
  <div class="row">${got ? `<button class="danger" data-a="crs-quit-ok" data-v="1">Annulla e restituisci ${eur(got)}</button><button class="danger" data-a="crs-quit-ok" data-v="">Annulla senza restituire</button>` : '<button class="danger" data-a="crs-quit-ok" data-v="">Annulla l’iscrizione</button>'}<button data-a="crs-quit-no">Tieni l’iscrizione</button></div>`;
}
const coId = (id, k) => `co-${id}-${k}`;
function vCompanies() {
  const field = (c, k, f) => {
    const id = coId(c.id, k), no = badCo[id], v = no ? no.v : (f.show ?? String)(c.data[k] ?? '');
    const a = `id="${id}" data-co="${c.id}" data-k="${k}" aria-describedby="${id}-e"${no ? ' aria-invalid="true"' : ''}`;
    return `<div class="${f.w ? 'w' : ''}"><label for="${id}">${f.l}</label>${f.list ? `<select ${a}>${opts([['', 'Scegli'], ...f.list.map(x => [x, x])], v)}</select>`
      : `<input ${a} type="${f.type === 'tel' ? 'tel' : 'text'}"${f.type ? ` inputmode="${f.type}"` : ''} autocomplete="off" spellcheck="false" placeholder="${esc(f.ph ?? '')}" value="${esc(v)}">`}<p id="${id}-e" class="err small" role="alert">${esc(no?.m ?? '')}</p></div>`;
  };
  return `<p class="mut">Ogni dato si salva appena esci dalla casella. Puoi lasciare vuoto quello che non serve e completarlo più avanti.</p><div class="two cos">${S.companies.map(c => {
    const { n, d } = CO.COMPANIES[c.id];
    return `<section aria-labelledby="co-${c.id}"><h3 id="co-${c.id}">${n}</h3><p class="mut">${d}</p>
 <div class="logo"><div class="pic">${c.logo ? `<img src="/api/companies/logo?id=${c.id}&amp;v=${c.logo}" alt="Logo: ${esc(c.data.name || n)}">` : '<span class="mut small">Nessun logo</span>'}</div><div><div class="row"><label class="btn">${c.logo ? 'Cambia logo' : 'Carica logo'}<input type="file" id="logo-${c.id}" data-logo="${c.id}" accept="image/png,image/jpeg,image/webp,image/svg+xml" aria-label="${c.logo ? 'Cambia' : 'Carica'} il logo, ${n.toLowerCase()}"></label>${c.logo ? `<button class="danger" data-a="logo-del" data-v="${c.id}" aria-label="Togli il logo, ${n.toLowerCase()}">Togli</button>` : ''}</div><p class="mut small">Andrà sulle stampe. PNG, JPG, WebP o SVG.</p></div></div>
 ${CO.GROUPS.map(([g, fs]) => `<div role="group" aria-label="${g}"><h4>${g}</h4><div class="f${fs.cap ? ' seat' : ''}">${Object.entries(fs).map(([k, f]) => field(c, k, f)).join('')}</div></div>`).join('')}</section>`;
  }).join('')}</div>`;
}
const putCompany = c => { S.companies = S.companies.map(x => x.id === c.id ? c : x); };
/** Salva una casella senza ridisegnare la pagina, perché chi scrive è già in quella dopo. */
async function saveCompany(id, key, value) {
  const at = coId(id, key), f = CO.FIELDS[key];
  let m = CO.read(key, value).error ?? '', v = value;
  if (!m) try { const { company } = await post('/api/companies', { id, key, value }); putCompany(company); v = (f.show ?? String)(company.data[key]); toast('Salvato'); } catch (e) { m = e.message; }
  if (m) badCo[at] = { v, m }; else delete badCo[at];
  const el = $('#' + at); if (!el) { if (m) toast(`${f.l} non salvato. ${m}`); return; }
  // Se nel frattempo è stata riscritta, ci pensa il prossimo salvataggio.
  if (el.value === value) el.value = v;
  if (m) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
  $(`#${at}-e`).textContent = m;
}
/** Converte l'immagine scelta in PNG (loghi) o JPEG (foto), rimpicciolita finché sta nel limite del server. Restituisce il contenuto in base64, senza i dati nascosti del file, come il luogo dello scatto. */
async function toImage(file, type, side, max) {
  const img = new Image();
  try {
    if (file.size > 20e6) throw 0;
    img.src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw 0;
  } catch { throw new Error('Non riesco a leggere questa immagine. Usa un file PNG, JPG, WebP o SVG fino a 20 MB.'); }
  const w = img.naturalWidth, h = img.naturalHeight, most = side / Math.max(w, h);
  // Un SVG si può ingrandire senza perdere qualità, una foto no.
  for (let k = file.type === 'image/svg+xml' ? most : Math.min(1, most); ; k *= .8) {
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; if (type === 'image/jpeg') { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); } x.drawImage(img, 0, 0, c.width, c.height);
    const s = c.toDataURL(type, .82).split(',')[1];
    if (s.length * .75 <= max) return s;
  }
}
async function saveLogo(id, file) {
  const { company } = await post('/api/companies/logo', { id, png: file ? await toImage(file, 'image/png', 1200, CO.LOGO_MAX) : null });
  putCompany(company); draw(); toast(file ? 'Logo caricato' : 'Logo tolto');
}
async function savePhoto(file) {
  const { cfg } = await post('/api/photo', { jpg: file ? await toImage(file, 'image/jpeg', 1600, R.PHOTO_MAX) : null });
  S.cfg = cfg; draw(); toast(file ? 'Foto caricata' : 'Foto tolta');
}
/** Foto del circolo. L'indirizzo cambia con la foto, così il browser può tenerne una copia. */
const photo = alt => `<img src="/api/photo?v=${S.cfg.photo}" alt="${alt}">`;
function vUsers() {
  return `<div class="bar"><h2>Accessi</h2><button data-a="pw">Cambia la mia password</button><button class="main" data-a="user-new">Nuovo accesso</button></div><p class="mut">Chi ha un accesso entra con nome utente e password. ${ME.role === 'gestore' ? 'Il gestore cambia anche tariffe e accessi del personale; la segreteria gestisce prenotazioni e giocatori.' : 'Qui gestisci gli accessi dei giocatori.'}</p>
 <div class="users"><table><thead><tr><th>Nome</th><th>Nome utente</th><th>Ruolo</th><th>In anagrafica</th><th>Telefono</th><th></th></tr></thead><tbody>${S.users.map(u => `<tr class="${u.active ? '' : 'off'}"><td>${esc(u.name)}</td><td>${esc(u.login)}</td><td>${u.super ? 'TheClub' : ROLES[u.role]}${u.active ? '' : ', disattivato'}</td><td>${u.person ? `${esc(u.who)}, ${u.card ? 'Socio' : 'Frequentatore'}` : u.role === 'giocatore' ? '<span class="mut">Da collegare</span>' : ''}</td><td>${esc(u.phone)}</td><td>${u.super && !us() ? '' : `<button data-a="user" data-id="${u.id}" aria-label="Modifica ${esc(u.name)}">Modifica</button>`}</td></tr>`).join('')}</tbody></table></div>`;
}

// ---------- persone ----------
const itD = k => k.split('-').reverse().join('/');
function vPeople() {
  const { people: ps, total } = S;
  return `<div class="bar"><h2>Persone</h2><input class="find" id="pfind" type="search" placeholder="Cerca una persona" aria-label="Cerca per nome, telefono, email o codice fiscale" value="${esc(U.who)}"><button class="main" data-a="person-new">Nuova persona</button></div>
 ${ps.length ? `<div class="users"><table><thead><tr><th>Cognome e nome</th><th>Categoria</th><th>Nascita</th><th>Codice fiscale</th><th>Telefono</th><th>Email</th></tr></thead><tbody>${ps.map(p => `<tr><td>${mark(p)}<button class="link" data-a="person" data-id="${p.id}">${esc(p.surname)} ${esc(p.name)}</button></td><td>${kind(p)}</td><td>${p.birth ? itD(p.birth) : ''}</td><td>${p.cf || '<span class="mut">Da completare</span>'}</td><td>${esc(p.phone)}</td><td>${esc(p.email)}</td></tr>`).join('')}</tbody></table></div>${total > ps.length ? `<p class="mut" style="margin-top:12px">Sono le prime ${ps.length} di ${total}: usa la ricerca per trovare le altre.</p>` : ''}`
    : `<div class="closed"><h3>${U.who.trim() ? 'Nessuna persona trovata' : 'Nessuna persona inserita'}</h3><p class="mut">${U.who.trim() ? 'Controlla la ricerca o inseriscila con “Nuova persona”.' : 'Inizia con “Nuova persona”.'}</p></div>`}`;
}
/** Stella piena per i soci, cerchio vuoto per i frequentatori. Il significato è scritto nella colonna Categoria. */
const mark = p => `<svg class="mark${p.card ? ' soc' : ''}" viewBox="0 0 24 24" aria-hidden="true">${p.card ? '<path d="m12 2.2 3 6.4 7 .9-5.1 4.8 1.3 6.9L12 17.8l-6.2 3.4 1.3-6.9L2 9.5l7-.9z"/>' : '<circle cx="12" cy="12" r="7"/>'}</svg>`;
const kind = p => p.card ? `<b>Socio</b> fino al ${itD(p.card)}` : 'Frequentatore';

// ---------- tessere ----------
const cardSt = m => m.st !== 'ok' ? 'Annullata' : m.end < today() ? 'Scaduta' : m.start > today() ? 'Non ancora iniziata' : 'Valida';
const formUrl = id => `/api/memberships/${id}/form.pdf`;
function vCards() {
  const { cards: ms, cardTotal: n } = S, q = U.card.trim();
  return `<div class="bar"><h2>Tessere</h2><input class="find" id="mfind" type="search" placeholder="Cerca una persona" aria-label="Cerca le tessere di una persona" value="${esc(U.card)}"><button class="main" data-a="sell">Vendi tessera</button></div>
 ${ms.length ? `<div class="users"><table><thead><tr><th>Persona</th><th>Tessera</th><th>Stato</th><th>Dal</th><th>Al</th><th>Costo</th><th></th></tr></thead><tbody>${ms.map(m => `<tr class="${['Valida', 'Non ancora iniziata'].includes(cardSt(m)) ? '' : 'off'}"><td>${m.person ? `<button class="link" data-a="card" data-id="${m.person}">${esc(m.who)}</button>` : 'Persona eliminata'}</td><td>${esc(m.name)}</td><td>${cardSt(m)}</td><td>${itD(m.start)}</td><td>${itD(m.end)}</td><td>${eur(m.price)}</td><td>${m.st === 'ok' && m.person ? `<a class="btn" href="${formUrl(m.id)}" target="_blank" rel="noopener" aria-label="Modulo di tesseramento di ${esc(m.who)}">Modulo</a> ` : ''}${m.st === 'ok' && m.end >= today() ? `<button class="danger" data-a="card-del" data-id="${m.id}" aria-label="Annulla la tessera di ${esc(m.who || 'persona eliminata')}">Annulla</button>` : ''}</td></tr>`).join('')}</tbody></table></div>${n > ms.length ? `<p class="mut" style="margin-top:12px">Sono le ultime ${ms.length} di ${n}: usa la ricerca per trovare le altre.</p>` : ''}`
    : `<div class="closed"><h3>${q ? 'Nessuna tessera trovata' : 'Nessuna tessera venduta'}</h3><p class="mut">${q ? 'Controlla la ricerca.' : 'Chi compra una tessera diventa Socio fino alla scadenza.'}</p></div>`}`;
}
const onSale = t => t.active && t.expires >= today();
function vTypes() {
  return `<div class="bar"><h2>Tipi di tessera</h2><button class="main" data-a="type-new">Nuovo tipo</button></div><p class="mut">Le modifiche valgono per le prossime vendite: le tessere già vendute mantengono costo e scadenza. Tutte le tessere di un tipo scadono nella data indicata: per il nuovo anno basta cambiarla.</p>
 ${S.types.length ? `<div class="users"><table><thead><tr><th>Tessera</th><th>Costo</th><th>Scadenza</th><th>In vendita</th><th></th></tr></thead><tbody>${S.types.map(t => `<tr class="${onSale(t) ? '' : 'off'}"><td>${esc(t.name)}</td><td>${eur(t.price)}</td><td>${itD(t.expires)}</td><td>${onSale(t) ? 'Sì' : t.active ? 'No, scadenza passata' : 'No'}</td><td><button data-a="type" data-id="${t.id}" aria-label="Modifica ${esc(t.name)}">Modifica</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="closed" style="margin-top:14px"><h3>Nessun tipo di tessera</h3><p class="mut">Inserisci il primo con “Nuovo tipo”, per poter vendere le tessere.</p></div>'}`;
}
function vArticles() {
  return `<div class="bar"><h2>Articoli in vendita</h2><button class="main" data-a="article-new">Nuovo articolo</button></div><p class="mut">Si vendono dal Proshop, nella barra in alto, oppure dalla finestra della prenotazione, con il carrello accanto al nome del giocatore. Se cambi un prezzo o elimini un articolo, quelli già venduti restano com’erano.</p>
 ${S.articles.length ? `<div class="users"><table><thead><tr><th>Articolo</th><th>Prezzo</th><th></th></tr></thead><tbody>${S.articles.map(a => `<tr><td>${esc(a.name)}</td><td>${eur(a.price)}</td><td><button data-a="article" data-id="${a.id}" aria-label="Modifica ${esc(a.name)}">Modifica</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="closed" style="margin-top:14px"><h3>Nessun articolo</h3><p class="mut">Inserisci il primo con “Nuovo articolo”, per poterlo vendere.</p></div>'}`;
}
// ---------- attività sociali ----------
const actWhen = a => !a.start ? '<span class="mut">Senza data</span>' : a.end ? `${itD(a.start)} - ${itD(a.end)}` : itD(a.start);
const actFee = n => n ? eur(n) : 'Gratuita';
const actSt = a => R.isOver(a) ? 'Finita' : a.active ? 'Aperte' : 'Chiuse';
/** Prima quelle a cui ci si può iscrivere, dalla più vicina; poi le altre, dalla più recente. Senza data in fondo al loro gruppo. */
const byDate = xs => { const k = a => a.start ?? '9999', open = xs.filter(R.canEnrol), rest = xs.filter(a => !R.canEnrol(a)); return [...open.sort((a, b) => k(a).localeCompare(k(b))), ...rest.sort((a, b) => (b.start ?? '').localeCompare(a.start ?? ''))]; };
function vActSet() {
  const xs = byDate(S.acts);
  return `<div class="bar"><h2>Attività sociali</h2><button class="main" data-a="act-new">Nuova attività</button></div><p class="mut">Tornei, gite e tutto ciò che prevede un’iscrizione. Le iscrizioni si prendono dalla barra in alto, con l’icona della coppa. Se cambi il costo, chi è già iscritto mantiene quello di prima.</p>
 ${xs.length ? `<div class="users"><table><thead><tr><th>Attività</th><th>Quando</th><th>Costo</th><th>Per chi</th><th>Iscrizioni</th><th></th></tr></thead><tbody>${xs.map(a => `<tr class="${R.canEnrol(a) ? '' : 'off'}"><td>${esc(a.name)}</td><td>${actWhen(a)}</td><td>${actFee(a.price)}</td><td>${a.members ? 'Solo soci' : 'Tutti'}</td><td>${actSt(a)}</td><td><button data-a="act-edit" data-id="${a.id}" aria-label="Modifica ${esc(a.name)}">Modifica</button></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="closed" style="margin-top:14px"><h3>Nessuna attività</h3><p class="mut">Inserisci la prima con “Nuova attività”, per poter prendere le iscrizioni.</p></div>'}`;
}
/** Elenco delle attività, oppure gli iscritti a quella scelta (U.act). */
function vActs() {
  if (U.act) return S.act?.id === U.act ? vEnrols(S.act) : '<p class="mut">Caricamento…</p>';
  const xs = byDate(S.acts);
  return `<div class="bar"><h2>Attività sociali</h2></div>
 ${xs.length ? `<div class="users"><table><thead><tr><th>Attività</th><th>Quando</th><th>Costo</th><th>Per chi</th><th>Iscritti</th><th>Da incassare</th><th></th></tr></thead><tbody>${xs.map(a => `<tr class="${R.canEnrol(a) ? '' : 'off'}"><td><button class="link" data-a="act" data-id="${a.id}">${esc(a.name)}</button></td><td>${actWhen(a)}</td><td>${actFee(a.price)}</td><td>${a.members ? 'Solo soci' : 'Tutti'}</td><td>${a.n}</td><td>${a.due ? eur(a.due) : ''}</td><td>${R.canEnrol(a) ? `<button data-a="enrol" data-id="${a.id}" aria-label="Iscrivi una persona a ${esc(a.name)}">Iscrivi</button>` : R.isOver(a) ? 'Finita' : 'Iscrizioni chiuse'}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="closed"><h3>Nessuna attività</h3><p class="mut">${boss() ? 'Inseriscile in Configurazione, con nome, date e costo.' : 'Le inserisce il gestore in Configurazione.'}</p>${boss() ? '<button class="main" data-a="to-acts" style="margin-top:14px">Vai alle attività</button>' : ''}</div>`}`;
}
function vEnrols(a) {
  const xs = S.enrols, slips = xs.some(e => e.todo || e.doc), pay = xs.some(e => e.price);
  const who = e => e.who ? `<button class="link" data-a="card" data-id="${e.person}">${esc(e.who)}</button>` : 'Persona eliminata';
  const cash = (e, v, icon, t, n = e.price - e.paid) => `<button data-a="enrol-pay" data-id="${e.id}" data-v="${v}" id="ep-${v}-${e.id}" aria-label="${esc(e.who || 'Persona eliminata')}: paga ${eur(n)}${t}" title="Paga ${eur(n)}${t}">${icon}<span>${eur(n)}</span></button>`;
  const paid = e => !e.price ? 'Gratuita' : e.paid >= e.price ? `<button data-a="enrol-pay" data-id="${e.id}" data-v="off" id="ep-off-${e.id}" aria-pressed="true" aria-label="${esc(e.who || 'Persona eliminata')}: pagato ${eur(e.price)}${e.credit ? ' con il conto crediti' : ''}, segna come non pagato">Pagato ${eur(e.price)}</button>${e.credit ? `<span class="mut small">${e.credit < e.price ? eur(e.credit) + ' ' : ''}dal conto</span>` : ''}`
    : cash(e, 'cash', CASH, '')
      + (S.purse[e.person] > 0 ? cash(e, 'credito', PURSE, ' con il conto crediti', Math.min(S.purse[e.person], e.price - e.paid)) : '')
      + (e.credit ? `<button class="back" data-a="enrol-pay" data-id="${e.id}" data-v="off" aria-label="${esc(e.who || 'Persona eliminata')}: rimetti ${eur(e.credit)} sul conto crediti" title="Rimetti sul conto crediti">già ${eur(e.credit)} dal conto <span aria-hidden="true">×</span></button>` : '');
  return `<button class="link back-to" id="acts-back" data-a="acts-back">‹ Attività sociali</button><div class="bar"><h2>${esc(a.name)}</h2>${R.canEnrol(a) ? `<button class="main" id="enrol-new" data-a="enrol" data-id="${a.id}">Nuova iscrizione</button>` : ''}</div>
 <p class="mut">${[a.start ? (a.end ? `Dal ${itD(a.start)} al ${itD(a.end)}` : longD(a.start) + ' ' + a.start.slice(0, 4)) : 'Senza data', a.price ? eur(a.price) + ' a persona' : 'Gratuita', a.members ? 'Solo per i soci' : 'Aperta a tutti', !R.canEnrol(a) && (R.isOver(a) ? 'Finita' : 'Iscrizioni chiuse')].filter(Boolean).join(' · ')}</p>
 <div class="figs acts-figs"><div><b>${a.n}</b>${a.n === 1 ? 'iscritto' : 'iscritti'}</div>${pay || a.price ? `<div><b>${eur(a.cash)}</b>pagati</div><div><b>${eur(a.due)}</b>da incassare</div>` : ''}</div>
 ${xs.length ? `<div class="users enrols"><table><thead><tr><th>Cognome e nome</th><th>Quota</th><th>Telefono</th><th>Categoria</th><th>Iscrizione</th>${slips ? '<th>Scontrino</th>' : ''}<th></th></tr></thead><tbody>${xs.map(e => `<tr><td>${who(e)}</td><td><div class="fee">${paid(e)}</div></td><td>${esc(e.phone ?? '')}</td><td>${e.who ? R.CATS[e.card ? 'socio' : 'esterno'] : ''}</td><td>${itD(R.clock(Date.parse(e.at)).date)}</td>${slips ? `<td>${e.todo < 0 ? '<button class="link" data-a="tab" data-v="docs">Da annullare</button>' : docCell('enrol', e)}</td>` : ''}<td><button class="danger" data-a="enrol-del" data-id="${e.id}" aria-label="Annulla l’iscrizione di ${esc(e.who || 'persona eliminata')}">Annulla</button></td></tr>`).join('')}</tbody></table></div>`
    : `<div class="closed"><h3>Nessun iscritto</h3><p class="mut">${R.canEnrol(a) ? 'Inizia con “Nuova iscrizione”.' : 'Le iscrizioni sono chiuse.'}</p></div>`}`;
}
/** Perché la persona scelta non si può iscrivere, oppure la sua categoria. */
const enrolNo = () => D.act.members && D.f.person && !D.f.person.card;
const enrolWho = () => { const p = D.f.person; return !p ? 'Se non c’è, aggiungila con il +.' : enrolNo() ? '<span class="err">È Frequentatore: questa attività è riservata ai soci.</span> <button class="link" data-a="enrol-sell">Vendi tessera</button>' : p.card ? `Socio fino al ${itD(p.card)}` : 'Frequentatore'; };
/** Pulsante per pagare con il conto, solo se la persona scelta ha del credito. */
const enrolCredit = () => {
  const p = D.f.person, { price } = D.act, n = p && !enrolNo() ? Math.min(p.credit, price) : 0;
  return n > 0 ? `<button class="purse" id="e-purse" data-a="enrol-ok" data-v="credit">${PURSE}<span>Iscrivi e paga con il conto, ${eur(n)}<small>Saldo ${eur(p.credit)}${n < price ? `, restano da pagare ${eur(price - n)}` : ''}</small></span></button>` : '';
};
async function openEnrol(id) {
  const { activity } = await get('/api/activities/' + id);
  D = { k: 'enrol', act: activity, list: [], sel: -1, f: { person: null, name: '', phone: '' } };
  show(); if (matchMedia('(pointer:fine)').matches) $('#e-name').focus();
}

// ---------- Proshop ----------
const itemsText = xs => xs.map(x => `${x.q > 1 ? x.q + ' × ' : ''}${esc(x.n)}`).join(', ');
const when = t => new Date(t).toLocaleString('it-IT', { timeZone: R.TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const firm = k => S.firms[k] || CO.COMPANIES[k].n;
function vShop() {
  const { sales: xs, saleTotal: n } = S, q = U.sale.trim(), slips = xs.some(s => s.todo || s.doc);
  return `<div class="bar"><h2>Proshop</h2><input class="find" id="sfind" type="search" placeholder="Cerca una persona" aria-label="Cerca le vendite a una persona" value="${esc(U.sale)}"><button class="main" id="till" data-a="till">Nuova vendita</button></div>
 ${xs.length ? `<div class="users sales"><table><thead><tr><th>Quando</th><th>Articoli</th><th>Chi ha comprato</th><th>Totale</th>${slips ? '<th>Scontrino</th>' : ''}</tr></thead><tbody>${xs.map(s => `<tr class="${s.st === 'ok' ? '' : 'off'}"><td>${when(s.at)}</td><td>${itemsText(s.items)}</td><td>${s.who ? `<button class="link" data-a="card" data-id="${s.person}">${esc(s.who)}</button>` : '<span class="mut">Senza nome</span>'}</td><td>${s.st === 'ok' ? eur(s.total) + (s.credit ? `<br><span class="mut small">${s.credit < s.total ? eur(s.credit) + ' ' : ''}con il conto crediti</span>` : '') : 'Annullata'}</td>${slips ? `<td>${docCell('sale', s)}</td>` : ''}</tr>`).join('')}</tbody></table></div>${n > xs.length ? `<p class="mut" style="margin-top:12px">Sono le ultime ${xs.length} di ${n}: usa la ricerca per trovare le altre.</p>` : ''}`
    : `<div class="closed"><h3>${q ? 'Nessuna vendita trovata' : 'Nessuna vendita'}</h3><p class="mut">${q ? 'Controlla la ricerca.' : 'Qui compaiono gli articoli venduti senza prenotazione.'}</p></div>`}`;
}
const buyerText = p => D.credit && p ? 'Il credito usato è già stato incassato con la ricarica.' : 'L’incasso va all’azienda fiscale.';
/** Nella finestra del Proshop l'elenco è uno solo e si sposta sotto la casella in uso: at = 'who' o 'art'. */
function listAt(at) { if (D.k !== 'till') return; D.at = at; box().closest('.combo').append($('#p-list')); }
/** L'elenco aperto è di articoli, non di persone. */
const artList = () => D.k === 'shop' || D.k === 'till' && D.at === 'art';
/** Articoli che corrispondono a ciò che è scritto nella casella; tutti, se è vuota. */
function listArticles() {
  listAt('art');
  const key = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), ws = key($('#a-find').value).split(/\s+/);
  D.list = D.arts.filter(a => ws.every(w => key(a.name).includes(w))); D.sel = -1; showList();
  $('#aerr').textContent = D.list.length ? '' : 'Nessun articolo trovato.';
}
function addArticle(a) { D.n[a.id] = Math.min(99, (D.n[a.id] || 0) + 1); D.list = []; D.sel = -1; show(); $('#s-more-' + a.id).scrollIntoView({ block: 'nearest' }); }
/** Totale degli articoli scelti e non ancora addebitati. */
const shopSum = () => D.arts.reduce((s, a) => s + a.price * (D.n[a.id] || 0), 0);
const shopText = () => {
  const sum = shopSum(), use = tillUse();
  return use ? (use < sum ? `Usa ${eur(use)} di credito e incassa ${eur(sum - use)}` : `Paga ${eur(sum)} con il conto`) : (D.k === 'till' ? 'Incassa' : 'Addebita') + (sum ? ' ' + eur(sum) : '');
};
/** Credito usato nella vendita del Proshop: quello che c'è, fino al totale. */
const tillUse = () => D.k === 'till' && D.credit && D.f.person ? Math.min(D.f.person.credit, shopSum()) : 0;
/** Come paga nel Proshop chi ha del credito: in denaro o con il conto. */
const tillPay = () => D.f.person?.credit > 0 ? `<div class="how" role="group" aria-label="Come paga"><button data-a="till-how" id="t-cash" data-v="" ${on(!D.credit)}>${CASH}<span>Pagamento</span></button><button data-a="till-how" id="t-credit" data-v="1" ${on(D.credit)}>${PURSE}<span>Conto crediti<small>Saldo ${eur(D.f.person.credit)}</small></span></button></div>` : '';
// ---------- scontrini ----------
/** Pulsante di stampa, o numero dello scontrino già stampato, per una vendita o una ricarica. */
const docCell = (k, x) => x.todo > 0 ? `<button data-a="print" data-k="${k}" data-id="${x.id}" data-n="${x.todo}" aria-label="Stampa lo scontrino di ${eur(x.todo)}">Stampa</button>` : x.doc ? (x.doc.st === 'emesso' ? R.docNo(x.doc) : 'Da controllare') : '';
/** Per il posto i di una prenotazione, o per tutti insieme (i = 'all'): quanto resta da mettere su uno scontrino. */
const docTodo = (b, i) => S.docs.todo.filter(t => t.b === b.id && t.n > 0 && (i === 'all' || t.i === i));
function vSlip(b, i) {
  const xs = docTodo(b, i), n = xs.reduce((s, t) => s + t.n, 0);
  if (i === 'all') return xs.length > 1 ? `<button data-a="print" data-k="booking" data-i="all" id="slip-all" class="slip all">${SLIP}<span>Scontrino unico, ${eur(n)}</span></button>` : '';
  const wrong = S.docs.todo.some(t => t.b === b.id && t.i === i && t.n < 0), done = S.docs.done.filter(r => r.b === b.id && r.seats.includes(i)), who = esc(R.playerName(b, i));
  return (n ? `<button data-a="print" data-k="booking" data-i="${i}" id="slip-${i}" class="slip" aria-label="Stampa lo scontrino di ${who}, posto ${i + 1}, ${eur(n)}" title="Stampa lo scontrino, ${eur(n)}">${SLIP}<span>Scontrino</span></button>` : '')
    + (done.length ? `<p class="small mut slipno">${done.map(r => r.st === 'emesso' ? `Scontrino ${R.docNo(r)}` : '').filter(Boolean).join(', ')}${done.some(r => r.st !== 'emesso') || wrong ? ` <button class="link" data-a="tab" data-v="docs">${wrong ? 'Da annullare' : 'Scontrino da controllare'}</button>` : ''}</p>` : '');
}
const docWhat = x => x.booking ? `${cn(x.court)}, ${itD(x.day ?? x.date)} ore ${hm(x.start)}` : x.enrol ? 'Iscrizione: ' + esc(x.activity) : x.sale ? 'Proshop' : 'Ricarica del conto crediti';
const docWho = x => x.who ? esc(x.who) : '<span class="mut">Senza nome</span>';
function vDocs() {
  const { todo, done } = S.slips, bad = done.filter(r => ['stampa', 'annullo'].includes(r.st)), ok = done.filter(r => !bad.includes(r));
  const head = last => `<thead><tr><th>Quando</th><th>Cliente</th><th>Per</th><th>Importo</th><th>${last}</th></tr></thead>`;
  return `<div class="bar"><h2>Scontrini</h2></div>${S.cfg.doc.on ? '' : '<div class="note"><b>Il registratore non è attivo.</b> Lo attiva il gestore in Configurazione, Scontrini.</div>'}
 ${bad.length ? `<h3>Da controllare</h3><p class="mut">Il registratore non ha confermato. Guarda se la carta è uscita, poi rispondi.</p><div class="users slips"><table>${head('È uscito?')}<tbody>${bad.map(r => `<tr><td>${when(r.at)}</td><td>${docWho(r)}</td><td>${docWhat(r)}</td><td>${eur(r.total)}</td><td><button data-a="slip-check" data-id="${r.id}">${r.st === 'stampa' ? 'Controlla lo scontrino' : 'Controlla l’annullo'}</button></td></tr>`).join('')}</tbody></table></div><br>` : ''}
 <h3>Da stampare</h3>${todo.length ? `<div class="users slips"><table>${head('')}<tbody>${todo.map(t => `<tr><td>${when(t.at)}</td><td>${docWho(t)}</td><td>${docWhat(t)}</td><td>${eur(t.total)}</td><td><button data-a="print" data-k="${t.booking ? 'booking' : t.sale ? 'sale' : t.enrol ? 'enrol' : 'credit'}" data-id="${t.booking ?? t.sale ?? t.enrol ?? t.credit}"${t.booking ? ` data-i="${t.i}"` : ''} data-n="${t.total}" aria-label="Stampa lo scontrino di ${eur(t.total)}">Stampa</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Nessuno: ogni incasso dell’azienda fiscale ha il suo scontrino.</p>'}
 ${ok.length ? `<br><h3>Stampati</h3><div class="users"><table>${head('Scontrino')}<tbody>${ok.map(r => `<tr class="${r.st === 'emesso' ? '' : 'off'}"><td>${when(r.at)}</td><td>${docWho(r)}</td><td>${docWhat(r)}</td><td>${eur(r.total)}<br><span class="mut small">${!r.card ? 'contanti' : r.card === r.total ? 'carta' : `${eur(r.card)} con carta`}</span></td><td>${R.docNo(r)} ${r.st === 'annullato' ? 'annullato' : `<button data-a="slip-void" data-id="${r.id}" aria-label="Annulla lo scontrino ${R.docNo(r)}">Annulla</button>${r.back ? ' <span class="tag">Quota restituita: va annullato</span>' : ''}`}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}
function vDocSet() {
  const d = S.cfg.doc, t = (k, l, v, a) => `<label>${l}<input id="c-doc-${k}" data-cfg="doc.${k}" autocomplete="off" spellcheck="false" value="${esc(v)}" ${a}></label>`, yes = [['false', 'No'], ['true', 'Sì']];
  return `<p class="mut">Per il registratore telematico Epson FP-81II RT. Lo scontrino si stampa solo per gli incassi dell’azienda fiscale, con il pulsante accanto a ogni pagamento. Ogni dato si salva appena esci dalla casella.</p>
 <h3 style="margin-top:20px">Collegamento</h3><div class="set credit">${t('ip', 'Indirizzo IP del registratore', d.ip, 'inputmode="decimal" placeholder="192.168.1.50" maxlength="15"')}${t('serial', 'Matricola', d.serial, 'placeholder="11 caratteri" maxlength="14" autocapitalize="characters"')}
 <label>Connessione protetta (https)<select id="c-doc-tls" data-cfg="doc.tls">${opts(yes, d.tls)}</select></label></div>
 <div class="row"><button data-a="doc-test" id="doc-test" ${d.ip ? '' : 'disabled'}>Prova il collegamento</button><span id="doc-res" class="mut" role="status"></span></div><p class="mut small" style="margin:10px 0 24px">La prova non stampa nulla. La prima volta il browser chiede il permesso di accedere alla rete locale: va accettato su ogni computer della segreteria, che deve essere nella stessa rete del registratore.</p>
 <h3>Reparti</h3><p class="mut">Il reparto decide l’aliquota IVA. Scrivi per ogni voce il numero del reparto programmato nel registratore: chiedilo a chi lo ha installato, le aliquote al commercialista.</p>
 <div class="set credit">${Object.entries(R.DEPS).map(([k, l]) => `<label>${l}<input type="number" min="1" max="99" step="1" inputmode="numeric" id="c-doc-dep-${k}" data-cfg="doc.dep.${k}" value="${d.dep[k] || ''}"></label>`).join('')}</div>
 <h3>Attivazione</h3><div class="set credit"><label>Stampa gli scontrini<select id="c-doc-on" data-cfg="doc.on">${opts(yes, d.on)}</select></label></div><p class="mut">${d.on && R.docMissing(d) ? `<span class="err">${R.docMissing(d)}</span> Le voci senza reparto non si possono stampare.` : d.on ? 'Attivo: accanto a ogni pagamento compare il pulsante per lo scontrino. Prima di stampare si sceglie contanti o carta, perché lo scontrino deve riportarlo.' : R.docMissing(d) || 'Tutto pronto: scegli Sì per iniziare. Vale per gli incassi da quel momento in poi.'}</p>`;
}
/** Il browser lascia parlare questa pagina solo con il registratore che era in Configurazione quando si è aperta. */
const samePrinter = () => (document.documentElement.dataset.printer ?? '') === R.printerUrl(S.cfg.doc);
/** Manda al registratore uno scontrino già riservato, o il suo annullo, e registra l'esito. */
async function deliver(r, st) {
  const res = await P.print(S.cfg.doc, st === 'stampa' ? P.saleXml(r) : P.voidXml(r));
  if (res && !res.ok) { await post(`/api/receipts/${r.id}/fail`, { st }); throw new Error(`Il registratore ha rifiutato il documento${res.code ? `: ${res.code}` : ''}. Non è stato registrato nulla, puoi riprovare.`); }
  if (st === 'stampa' && res?.z && res.n) {
    try { await post(`/api/receipts/${r.id}/done`, { st, z: res.z, n: res.n, date: res.date || today() }); return R.docNo(res); } catch { /* è uscito ma non è registrato: lo si conferma a mano */ }
  }
  // Esito sconosciuto, o annullo, di cui il registratore non garantisce l'esito: risponde chi vede la carta.
  D = { k: 'slip', r, st, back: D?.k === 'det' ? D : null, f: { z: res?.z || '', n: res?.n || '', date: res?.date || today() }, sure: false }; show();
  return '';
}
// ---------- conto crediti ----------
const pctText = n => n.toLocaleString('it-IT', { maximumFractionDigits: 2 }) + '%';
function vCreditSet() {
  const { pct } = S.cfg.credit;
  return `<h3>Sconto sulle ricariche</h3><p class="mut">Il conto crediti è solo per i soci. Lo sconto è credito in più: chi ricarica paga l’importo intero e sul conto ne trova di più. Vale per le prossime ricariche, quelle già fatte restano com’erano.</p>
 <div class="set credit"><label>Sconto in percentuale<input type="number" min="0" max="100" step="0.5" inputmode="decimal" id="c-credit-pct" data-cfg="credit.pct" value="${pct}"></label></div>
 <p class="tot">${pct ? `Con ${eur(10000)} pagati, sul conto arrivano <b>${eur(10000 + R.creditBonus(S.cfg, 10000))}</b>.` : 'Ora non c’è nessuno sconto: sul conto arriva l’importo pagato.'}</p>
 <h3>Rettifica del credito</h3><p class="mut">Aggiunge credito a un socio, o lo toglie a chiunque ne abbia, con una descrizione. È un’operazione di servizio: non conta negli incassi della giornata né nel bilancio e non prevede scontrino. Resta tra i movimenti del conto.</p>
 <button id="adjust" style="margin-top:12px" data-a="adjust">Aggiungi o togli credito</button>`;
}
/** Che cos'è un movimento: ricarica, rettifica, pagamento o restituzione, e per che cosa. */
const moveText = k => k.kind === 'ricarica' ? `Ricarica<br><span class="mut small">${eur(k.paid)} pagati${k.bonus ? ` + ${eur(k.bonus)} di sconto (${pctText(k.pct)})` : ''}</span>`
  : k.kind === 'rettifica' ? `Rettifica<br><span class="mut small">${k.note ? esc(k.note) : 'Fatta dal circolo'}</span>`
  : `${k.kind === 'uso' ? 'Pagamento' : 'Restituzione'}<br><span class="mut small">${k.enrol ? 'Iscrizione: ' + esc(k.activity) : k.rate ? 'Corso: ' + esc(k.course) : k.sale ? 'Proshop' : `${cn(k.court)}, ${itD(k.date)} ore ${hm(k.start)}`}</span>`;
function vCredits() {
  const { credits: xs, creditTotal: n } = S, q = U.credit.trim(), slips = xs.some(k => k.todo || k.doc);
  return `<div class="bar"><h2>Conto crediti</h2><input class="find" id="rfind" type="search" placeholder="Cerca una persona" aria-label="Cerca i movimenti di una persona" value="${esc(U.credit)}"><button class="main" id="topup" data-a="topup">Nuova ricarica</button></div>
 ${xs.length ? `<div class="users"><table><thead><tr><th>Quando</th><th>Persona</th><th>Movimento</th><th>Importo</th><th>Saldo dopo</th>${slips ? '<th>Scontrino</th>' : ''}</tr></thead><tbody>${xs.map(k => `<tr class="${k.person ? '' : 'off'}"><td>${when(k.at)}</td><td>${k.person ? `<button class="link" data-a="card" data-id="${k.person}">${esc(k.who)}</button>` : 'Persona eliminata'}</td><td>${moveText(k)}</td><td class="${k.amount > 0 ? 'in' : ''}">${k.amount > 0 ? '+' : '−'} ${eur(Math.abs(k.amount))}</td><td>${k.person ? `<b>${eur(k.balance)}</b>` : ''}</td>${slips ? `<td>${docCell('credit', k)}</td>` : ''}</tr>`).join('')}</tbody></table></div>${n > xs.length ? `<p class="mut" style="margin-top:12px">Sono le ultime ${xs.length} di ${n}: usa la ricerca per trovare le altre.</p>` : ''}`
    : `<div class="closed"><h3>${q ? 'Nessun movimento trovato' : 'Nessun movimento'}</h3><p class="mut">${q ? 'Controlla la ricerca.' : 'Qui compaiono le ricariche e i pagamenti fatti con il credito, con il saldo di ogni persona.'}</p></div>`}`;
}
/** Importo scritto nella finestra di ricarica, in centesimi; 0 se manca o non è valido. */
const topPaid = () => { const n = Math.round(+D.amount * 100); return n >= 1 && n <= 1e6 ? n : 0; };
const topWho = p => p ? '' : 'Possono ricaricare solo i soci.';
const NOT_MEMBER = '<span class="err">Il conto crediti è solo per i soci.</span>';
const topOk = () => D.f.person?.card && topPaid();
/** Il conto come una carta: di chi è, categoria e saldo, sopra le linee di un campo. acts = pulsanti. */
const wallet = (p, acts = '') => `<div class="wallet${p ? '' : ' off'}"><svg class="lines" viewBox="112 8 200 154" preserveAspectRatio="xMinYMid slice" aria-hidden="true"><path d="M120 18H306V152H120ZM120 40H306M120 130H306M168 40V130M168 85H258M258 40V130M213 6V164"/></svg>
 <div class="top"><span>Conto crediti</span>${p && 'card' in p ? `<span class="cat${p.card ? ' soc' : ''}">${p.card ? 'Socio' : 'Frequentatore'}</span>` : ''}</div>
 <div class="bal"><small>Saldo</small><b>${p ? eur(p.credit) : '- €'}</b></div>
 <div class="bot"><span>${p ? esc(p.surname + ' ' + p.name) : 'Scegli la persona'}</span>${acts && `<div class="row">${acts}</div>`}</div></div>`;
/** Un taglio, con sotto lo sconto che spetta alla persona scelta. */
const cutText = n => { const b = D.f.person?.card ? R.creditBonus(S.cfg, n) : 0; return eur(n) + (b ? `<small>+ ${eur(b)}</small>` : ''); };
function topSum() {
  const p = D.f.person, paid = topPaid(), bonus = R.creditBonus(S.cfg, paid);
  if (p && !p.card) return `${NOT_MEMBER} ${p.credit ? `I suoi ${eur(p.credit)} restano, e può ancora spenderli. ` : ''}Per ricaricare serve una tessera valida.<br>${sellBtn(p, 'id="r-sell" data-a="topup-sell"')}`;
  if (!p || !paid) return p ? 'Scegli un importo.' : 'Scegli la persona e l’importo.';
  return `<b>${eur(paid + bonus)}</b> sul conto<br>${bonus ? `${eur(paid)} pagati + ${eur(bonus)} di sconto (${pctText(S.cfg.credit.pct)}).` : 'Nessuno sconto.'} Il saldo diventa ${eur(p.credit + paid + bonus)}.`;
}
const topText = () => 'Incassa' + (topPaid() ? ' ' + eur(topPaid()) : '');
/** Aggiorna i conti senza ridisegnare la casella in cui si sta scrivendo. */
function showTop() {
  $('#r-who').textContent = topWho(D.f.person); $('#r-card').innerHTML = wallet(D.f.person); $('#r-sum').innerHTML = topSum(); $('#rerr').textContent = '';
  const b = $('#r-ok'); b.textContent = topText(); b.disabled = !topOk();
  for (const x of dlg.querySelectorAll('.cuts button')) { x.setAttribute('aria-pressed', +x.dataset.v === topPaid()); x.innerHTML = cutText(+x.dataset.v); }
}
function openTop(p) {
  D = { k: 'topup', list: [], sel: -1, amount: '', f: { person: p ?? null, name: p ? p.surname + ' ' + p.name : '', phone: '' } };
  show(); if (!p && matchMedia('(pointer:fine)').matches) $('#r-name').focus();
}
// Rettifica a mano del credito: D.sign = 1 aggiunge, -1 toglie.
const adjWho = p => p ? '' : 'Se non c’è, inseriscila prima in Persone.';
const adjOver = () => D.sign < 0 && D.f.person && topPaid() > D.f.person.credit;
/** Si aggiunge credito solo a un socio; toglierlo si può sempre. */
const adjNo = () => D.sign > 0 && D.f.person && !D.f.person.card;
const adjOk = () => D.f.person && topPaid() && D.note.trim() && !adjOver() && !adjNo();
function adjSum() {
  const p = D.f.person, n = topPaid();
  if (adjNo()) return NOT_MEMBER + ' Per aggiungere credito serve una tessera valida.';
  if (adjOver()) return `<span class="err">${p.credit ? `Si possono togliere al massimo ${eur(p.credit)}.` : 'Sul conto non c’è credito da togliere.'}</span>`;
  return p && n ? `Il saldo passa da ${eur(p.credit)} a <b>${eur(p.credit + D.sign * n)}</b>` : 'Scegli la persona e l’importo.';
}
const adjText = () => (D.sign < 0 ? 'Togli' : 'Aggiungi') + (topPaid() ? ' ' + eur(topPaid()) : '');
/** Come showTop: non ridisegna la casella in cui si sta scrivendo. */
function showAdj() {
  $('#j-who').textContent = adjWho(D.f.person); $('#j-card').innerHTML = wallet(D.f.person); $('#j-sum').innerHTML = adjSum(); $('#jerr').textContent = '';
  const b = $('#j-ok'); b.textContent = adjText(); b.disabled = !adjOk();
}

/** Chi ha già una tessera la rinnova solo se in vendita ce n'è una che dura di più. */
const sellBtn = (p, a) => p.card_last && !p.renew ? '' : `<button ${a}>${p.card_last ? 'Rinnova tessera' : 'Vendi tessera'}</button>`;
/** Una nuova tessera parte da oggi, o dal giorno dopo la scadenza di quella che ha già. */
const cardStart = p => p?.card_last ? add(p.card_last, 1) : today();
async function openSell(p) {
  const { types } = await get('/api/card-types'), on = types.filter(onSale), start = cardStart(p);
  D = { k: 'sell', list: [], sel: -1, types: on, f: { person: p ?? null, name: p ? p.surname + ' ' + p.name : '', type: (on.find(t => t.expires >= start) ?? on[0])?.id, start } };
  show();
}
const userWho = u => !u.person ? 'Senza collegamento paga la tariffa esterno.' : u.card ? `Socio fino al ${itD(u.card)}: paga la tariffa socio.` : 'Frequentatore: paga la tariffa esterno finché non ha una tessera.';
const sellType = (d = D) => d.types.find(t => t.id === d.f.type);
/** Chi diventa socio controlla e completa la sua scheda; chi rinnova solo se manca qualcosa per il modulo. */
const sellAsks = p => !p.card_last || R.missingForCard(p).length > 0;
const sellLong = p => !p.card_last || D.types.some(t => t.expires > p.card_last);
const sellWho = p => !p ? 'Se non c’è, inseriscila prima in Persone.' : p.card_last ? `Ha già una tessera fino al ${itD(p.card_last)}${sellLong(p) ? `: la nuova parte dal giorno dopo.${sellAsks(p) ? ' Prima si completano i suoi dati.' : ''}` : ' e in vendita non ce n’è una che dura di più.'}` : 'Ora è Frequentatore: con la tessera diventa Socio. Prima si completano i suoi dati.';
const sellSum = (d = D) => { const t = sellType(d), s = d.f.start; return `<b>${eur(t.price)}</b><br>${!R.isDate(s) ? 'Scegli da quando vale.' : s > t.expires ? `<span class="err">Questa tessera scade il ${itD(t.expires)}, prima dell’inizio.</span>` : `Valida dal ${itD(s)} al ${itD(t.expires)}`}`; };

/** Registra la vendita. details = scheda completata, salvata insieme alla tessera. */
async function saveSale(d, details) {
  const f = d.f, t = sellType(d), end = t.expires, { surname, name } = details ?? f.person;
  const { card } = await post('/api/memberships', { person: f.person.id, type: t.id, start: f.start, price: t.price, end, details });
  hide(); await refresh(); toast(`Tessera venduta: ${surname.trim()} ${name.trim()} è ${f.start > today() ? 'Socio dal ' + itD(f.start) + ' al ' : 'Socio fino al '}${itD(end)}.`, null, formUrl(card.id), 'Stampa modulo');
}
/** Costi e tessere possono essere cambiati nel frattempo: si prendono quelli di adesso. */
async function freshTypes(d) {
  const r = await get('/api/card-types').catch(() => null); if (!r) return;
  d.types = r.types.filter(onSale); if (!sellType(d)) d.f.type = d.types[0]?.id;
}

/** sale = la vendita di una tessera in corso, che si conclude con questa scheda. */
function openPerson(p, sale) {
  const auto = !p.cf || p.cf === CF.compute({ ...p, code: p.place?.code });
  D = { k: 'person', sale, title: p.id ? p.surname + ' ' + p.name : 'Nuova persona', p: { ...p, cf: auto ? '' : p.cf }, q: p.place?.label ?? '', list: [], sel: -1 };
  D.was = JSON.stringify(D.p); show(); showCf();
}
/** I dati di un giocatore che il circolo non ha ancora: li cambia tutti lui, tranne l'email, che è il suo nome utente. Il codice fiscale è sempre quello calcolato. */
function openOwn(p, back) {
  D = { k: 'person', own: true, back, title: 'I miei dati', p: { ...p, cf: '' }, q: p.place?.label ?? '', list: [], sel: -1 };
  show(); showCf();
}
/** Codice da mostrare e messaggio: calcolato dai dati, oppure scritto a mano da chi ha la tessera davanti. */
function cfInfo() {
  const p = D.p, calc = CF.compute({ ...p, code: p.place?.code }), typed = CF.clean(p.cf);
  const gone = p.place && p.birth && p.place.t.length && !CF.existed(p.place.t, p.birth) ? `${p.place.label} non esisteva come comune il ${itD(p.birth)}: cerca il comune di allora. ` : '';
  if (typed) {
    if (!CF.valid(typed)) return { v: p.cf, err: 1, m: 'Codice non valido: ricontrolla lettere e numeri.', use: calc };
    if (!calc) return { v: p.cf, m: 'Codice scritto a mano.' };
    if (typed === calc) return { v: p.cf, m: 'Corrisponde ai dati inseriti.' };
    if (CF.matches(typed, calc)) return { v: p.cf, m: 'Corrisponde ai dati: è un codice con omocodia, assegnato quando due persone avrebbero lo stesso.', use: calc };
    return { v: p.cf, err: 1, m: gone + 'Non corrisponde ai dati inseriti: ricontrollali con la tessera.', use: calc };
  }
  const miss = [[CF.letters(p.surname), 'cognome'], [CF.letters(p.name), 'nome'], [p.sex, 'sesso'], [p.birth, 'data di nascita'], [p.place, 'luogo di nascita']].filter(x => !x[0]).map(x => x[1]);
  if (miss.length) return { v: '', m: `Si calcola da solo. ${miss.length > 1 ? 'Mancano' : 'Manca'}: ${miss.join(', ')}.` };
  return { v: calc, err: !!gone, m: gone || D.own && 'Calcolato dai dati.' || 'Calcolato dai dati. Se sulla tessera sanitaria è diverso, scrivi quello della tessera.' };
}
function showCf() {
  const i = cfInfo(), el = $('#p-cf'), m = $('#p-msg');
  // Chi sta svuotando la casella per scrivere il suo codice non deve vedersela riempire: si ricalcola quando esce.
  if (el.value !== i.v && !(document.activeElement === el && !D.p.cf)) el.value = i.v;
  m.className = 'w small ' + (i.err ? 'err' : 'mut');
  m.innerHTML = esc(i.m) + (i.use ? ` <button type="button" class="link" data-a="cf-auto">Usa ${i.use}</button>` : '');
}
// ---------- ricerca del luogo di nascita ----------
let placeN = 0, placeT;
const isLes = () => D?.k === 'form' && D.f.type === 'lezione';
/** La casella con l'elenco, in ogni finestra che ne ha una. */
const box = () => $({ det: '#pl-' + D.at, form: isLes() ? '#l-' + D.at : '#f-name', series: '#g-name', sell: '#s-name', enrol: '#e-name', pupil: '#v-name', user: '#u-person', person: '#p-place', shop: '#a-find', till: D.at === 'who' ? '#b-name' : '#a-find', topup: '#r-name', adjust: '#j-name', merge: '#m-name' }[D.k]);
/** Elenco sotto una casella: i luoghi nella scheda di una persona, le persone nelle altre finestre. */
function showList() {
  const form = D.k !== 'person', l = $('#p-list'), i = box(); if (!l || !i) return;
  if (i.dataset.pl || i.dataset.ls) i.parentNode.append(l); // più caselle, un elenco solo
  const y = k => k.slice(0, 4), note = t => { if (!D.p.birth ? !t.at(-1)[1] : CF.existed(t, D.p.birth)) return ''; const [a, z] = t.at(-1); return z ? 'fino al ' + y(z) : 'dal ' + y(a); };
  l.innerHTML = D.list.map((p, n) => `<div role="option" id="p-o${n}" data-n="${n}" aria-selected="${n === D.sel}">${esc(artList() ? p.name : form ? p.surname + ' ' + p.name : p.label)}<small>${artList() ? eur(p.price) : form ? esc(p.phone || (p.birth ? itD(p.birth) : '')) : note(p.t)}</small></div>`).join('');
  l.hidden = !D.list.length; i.setAttribute('aria-expanded', !l.hidden);
  if (D.sel >= 0) { i.setAttribute('aria-activedescendant', 'p-o' + D.sel); $('#p-o' + D.sel).scrollIntoView({ block: 'nearest' }); } else i.removeAttribute('aria-activedescendant');
}
const pick = n => artList() ? addArticle(D.list[n]) : D.k !== 'person' ? chooseBooker(D.list[n]) : choosePlace(D.list[n]);
/** Chi prenota, cercato in anagrafica mentre si scrive. Un nome che non c'è si può scrivere lo stesso. */
function searchBooker() {
  const d = D, n = ++placeN; clearTimeout(placeT);
  const les = isLes(), name = les ? d.f.ls[d.at].name : d.f.name;
  if (d.k === 'form' && d.f.type !== 'gioco' && !les) return;
  if (name.trim().length < 2) { d.list = []; return showList(); }
  placeT = setTimeout(async () => {
    const r = await post('/api/people/search', { q: name, max: 6 }).catch(() => null);
    if (r && D === d && n === placeN && document.activeElement === box()) { d.list = d.k === 'merge' ? r.people.filter(p => p.id !== d.a.id) : r.people; d.sel = -1; showList(); }
  }, 180);
}
function chooseBooker(p) {
  clearTimeout(placeT); placeN++;
  if (D.k === 'merge') return act(() => compare(D.a, p.id));
  if (D.k === 'det') {
    const { id, at: i } = D;
    D.list = []; D.sel = -1; showList(); $('#pl-' + i).value = p.surname + ' ' + p.name;
    return act(() => setPlayer(id, i, { person: p.id }));
  }
  if (D.k === 'user') {
    const u = D.u; D.f.name = p.surname + ' ' + p.name;
    Object.assign(u, { person: p.id, card: p.card, name: u.name.trim() ? u.name : p.name + ' ' + p.surname, phone: u.phone || p.phone });
  } else if (['till', 'topup', 'adjust', 'enrol', 'pupil'].includes(D.k)) { D.credit = false; Object.assign(D.f, { person: p, name: p.surname + ' ' + p.name }); }
  else if (D.k === 'sell') D.form = null, Object.assign(D.f, { person: p, name: p.surname + ' ' + p.name, start: cardStart(p) }), D.f.type = [sellType(), ...D.types].find(t => t.expires >= D.f.start)?.id ?? D.f.type;
  else Object.assign(isLes() ? D.f.ls[D.at] : D.f, { person: p.id, name: p.surname + ' ' + p.name, phone: p.phone, ...(D.k === 'series' ? { card: p.card_last } : {}) });
  D.list = []; D.sel = -1;
  if (D.k === 'form') act(check); else show();
}
// ---------- unione di due schede della stessa persona ----------
const joined = (...xs) => xs.filter(Boolean).join(', ');
/** Ciò che si sceglie dall'una o dall'altra scheda (MERGE in api.js), com'è scritto per chi legge. */
const FACTS = {
  name: ['Cognome e nome', p => p.surname + ' ' + p.name], sex: ['Sesso', p => ({ F: 'Femmina', M: 'Maschio' })[p.sex] ?? ''], birth: ['Data di nascita', p => p.birth ? itD(p.birth) : ''],
  place: ['Luogo di nascita', p => p.place?.label ?? ''], cf: ['Codice fiscale', p => p.cf], phone: ['Telefono', p => p.phone], email: ['Email', p => p.email],
  address: ['Residenza', p => joined(p.address, [p.cap, p.city].filter(Boolean).join(' '), p.prov)], login: ['Accesso', p => p.login ?? ''],
};
/** Possibili doppioni: stesso nome, anche a parti invertite, o stesso telefono. */
async function openMerge(a) {
  const key = x => [...CF.words(x.surname), ...CF.words(x.name)].sort().join(' '), found = await Promise.all([a.surname + ' ' + a.name, a.phone].filter(q => q.trim()).map(q => post('/api/people/search', { q, max: 20 })));
  const like = new Map(found.flatMap(r => r.people).filter(p => p.id !== a.id && !p.card_last && (key(p) === key(a) || a.phone && p.phone === a.phone)).map(p => [p.id, p]));
  D = { k: 'merge', title: 'Unisci due schede', a, like: [...like.values()].slice(0, 5), f: { name: '' }, list: [], sel: -1 }; show();
}
/** Mette le due schede a confronto. Dove sono diverse si parte dai dati di chi ha un accesso, che li ha scritti di persona, o della scheda con il codice fiscale. */
async function compare(from, other) {
  const d = D, r = await post(`/api/people/${from.id}/compare`, { other }); if (D !== d) return;
  const rank = p => (p.login ? 2 : 0) + (p.cf ? 1 : 0), best = rank(r.b) > rank(r.a) ? 'b' : 'a';
  D = { k: 'merge', title: 'Unisci due schede', ...r, list: [], from: Object.fromEntries(Object.keys(FACTS).map(k => [k, best])) }; show();
}
function vMerge() {
  const { a, b } = D, back = '<button data-a="merge-back">Indietro</button>';
  if (!b) return `<h2 id="dt">Unisci due schede</h2><p style="margin:10px 0 14px">Cerca l’altra scheda di <b>${esc(a.surname + ' ' + a.name)}</b>. Prima di unirle le vedrai a confronto.</p>
  ${D.like.length ? `<h3>Si assomigliano</h3><div class="same">${D.like.map(p => `<button data-a="merge-with" id="m-with-${p.id}" data-id="${p.id}"><b>${esc(p.surname + ' ' + p.name)}</b><small>${esc(joined(p.phone, p.email) || 'Senza telefono né email')}</small></button>`).join('')}</div>` : ''}
  <div class="combo buyer"><label for="m-name">${D.like.length ? 'Oppure cerca un’altra persona' : 'Persona'}</label><input id="m-name" maxlength="130" autocomplete="off" spellcheck="false" value="${esc(D.f.name)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" placeholder="Cerca in anagrafica"><div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div></div>
  <div class="row" style="margin-top:14px">${back}</div>`;
  const sum = p => `<li><b>${esc(p.surname + ' ' + p.name)}</b>: ${p.games === 1 ? '1 prenotazione' : p.games + ' prenotazioni'}${p.credit ? `, ${eur(p.credit)} sul conto crediti` : ''}${p.login ? ', ha un accesso' : ''}</li>`;
  const head = `<h2 id="dt">Unisci due schede</h2><ul class="pairs">${sum(a)}${sum(b)}</ul>`;
  if (D.problem) return `${head}<p class="err" role="alert" style="margin-bottom:14px">${esc(D.problem)}</p><div class="row">${back}</div>`;
  const rows = Object.entries(FACTS).map(([k, [l, f]]) => {
    const x = f(a), y = f(b); if (!x && !y) return '';
    if (!x || !y || x === y) return `<dt>${l}</dt><dd>${esc(x || y)}</dd>`;
    return `<dt id="m-l-${k}">${l}</dt><dd class="ab" role="group" aria-labelledby="m-l-${k}">${[['a', x], ['b', y]].map(([s, v]) => `<button data-a="merge-take" id="m-${k}-${s}" data-k="${k}" data-v="${s}" ${on(D.from[k] === s)}>${esc(v)}</button>`).join('')}</dd>`;
  }).join('');
  const lost = a.login && b.login ? D.from.login === 'a' ? b.login : a.login : '';
  const warn = [a.cf && b.cf && !CF.matches(a.cf, b.cf) && !CF.matches(b.cf, a.cf) && 'I codici fiscali sono diversi.', D.together && `Hanno giocato insieme ${D.together === 1 ? 'in una prenotazione' : `in ${D.together} prenotazioni`}.`].filter(Boolean);
  return `${head}${warn.length ? `<p class="note"><b>Controlla che siano la stessa persona.</b> ${warn.join(' ')}</p>` : ''}
  <p>Dove i dati sono diversi, scegli quello giusto.</p><dl class="merge">${rows}</dl>
  <p class="mut small" style="margin-bottom:12px">Resta una scheda sola, con le prenotazioni, gli acquisti, le iscrizioni e il credito di tutte e due.${lost ? ` L’accesso ${esc(lost)} viene disattivato: le sue prenotazioni passano all’altro.` : ''}</p>
  ${D.sure ? '<p style="margin-bottom:10px"><b>Dopo l’unione non si può tornare a due schede.</b></p>' : ''}<p id="m-err" class="err" role="alert"></p>
  <div class="row"><button class="main" id="m-ok" data-a="merge-ok">${D.sure ? 'Sì, unisci per sempre' : 'Unisci le schede'}</button>${back}</div>`;
}
async function searchPlaces() {
  const n = ++placeN, d = D, { places } = await post(d.own ? '/api/register/places' : '/api/places', { q: d.q, birth: d.p.birth });
  if (n !== placeN || D !== d) return null; // superata da una ricerca più recente
  return places;
}
function choosePlace(p) { clearTimeout(placeT); placeN++; D.p.place = p && { code: p.code, label: p.label, t: p.t }; D.q = p?.label ?? D.q; D.list = []; D.sel = -1; $('#p-place').value = D.q; showList(); showCf(); }
/** Chi scrive il nome intero e passa oltre non deve anche sceglierlo, se è uno solo. */
async function settlePlace() {
  if (D?.k !== 'person' || D.p.place || !D.q.trim()) return;
  clearTimeout(placeT);
  const d = D, ps = await searchPlaces(), one = ps?.filter(p => p.exact) ?? [];
  if (D === d && ps && !d.p.place) { if (one.length === 1) choosePlace(one[0]); else { d.list = []; showList(); } }
}

// ---------- giocatore ----------
/** Il giocatore parte dall'elenco dei circoli; il circolo scelto sta nell'indirizzo, così ricaricando si resta lì e il tasto Indietro torna all'elenco. */
const IN = '#prenota', inClub = () => location.hash === IN;
/** Elenco dei circoli. Per ora ce n'è uno, quello di questa installazione. */
function vClubs() {
  const C = S.cfg;
  return `<div class="clubs"><h2 id="top" tabindex="-1">Dove vuoi giocare?</h2><p class="mut">Scegli il circolo in cui prenotare.</p>
 <ul><li><button id="club-1" data-a="club"${C.photo ? ' class="ph"' : ''}>${C.photo ? photo('') : ''}<span><b>${esc(C.name)}</b>${C.addr || C.city ? `<small>${esc([C.addr, C.city].filter(Boolean).join(', '))}</small>` : ''}<small>${sportNames(R.sportsOf(C)).map((n, i) => i ? n.toLowerCase() : n).join(', ')}</small></span>${S.purse > 0 ? `<em>Credito <b>${eur(S.purse)}</b></em>` : ''}</button></li></ul></div>`;
}
/** Dall'elenco al circolo e ritorno: si riparte dall'inizio della pagina. */
function moved() { hide(); draw(); scrollTo(0, 0); $('#top')?.focus({ preventScroll: true }); }
/** Ore libere con i campi (cs). Senza una durata vale la più breve che si può prenotare a quell'ora. */
function freeAt(sport, date, want, C = S.cfg) {
  const { open, close: shutAt } = R.hours(C, date), o = [];
  for (let t = open; t < shutAt; t += R.SLOT) {
    if (R.instant(date, t) <= Date.now()) continue;
    for (const dur of want ? [want] : R.playerDurations(C, sport, date, t)) {
      if (t + dur > shutAt || R.inShut(C, { date, start: t, dur })) continue;
      const cs = courts().filter(c => c.sp.includes(sport) && !clash(S.b, c.id, date, t, t + dur) && !R.gapProblem(C, S.b, { court: c.id, sport, date, start: t, dur }));
      if (cs.length) { o.push({ t, dur, cs }); break; }
    }
  }
  return o;
}
/** Tariffa di chi prenota, con ciò che cambia il prezzo: fascia serale e luci. */
function playRate({ court, sport, date, t, np }, dur) {
  const C = S.cfg, cat = R.catOn(S.mycards, date), lit = R.light(C, court, sport, t, dur), fee = at => R.fee(C, sport, cat, at, dur, np);
  return `Tariffa ${t >= C.sera && fee(t) !== fee(0) ? 'serale ' : ''}${cat}${lit ? `, con ${eur(lit)} in più per le luci` : R.about(C, court).luci === 'si' ? ', luci comprese' : ''}`;
}
/** Tariffe dello sport scelto, nella categoria che il giocatore ha quel giorno, per la durata base. */
function vPrices() {
  const C = S.cfg, sport = U.sport, sp = C.sp[sport], cat = R.catOn(S.mycards, U.pday), { open, close } = R.hours(C, U.pday), nps = SPORTS[sport].pl;
  const fee = (at, np) => R.fee(C, sport, cat, at, sp.dur, np), split2 = C.sera > open && C.sera < close && nps.some(n => fee(0, n) !== fee(C.sera, n));
  const rows = split2 ? [['Prima delle ' + hm(C.sera), 0], ['Dalle ' + hm(C.sera), C.sera]] : [['Tutto il giorno', open]];
  const cs = courts().filter(c => c.sp.includes(sport)), free = cs.filter(c => R.about(C, c.id).luci === 'si'), cost = Math.round(sp.l * 100);
  const lights = free.length === cs.length ? 'Luci comprese.' : cost && C.luci < close ? `Luci: ${eur(cost)} in più se si gioca dopo le ${hm(C.luci)}${free.length ? `, comprese su ${free.map(c => cn(c.id)).join(', ')}` : ''}.` : '';
  return `<div class="ptar" style="--c:var(--${sport})"><h3>Tariffe ${SPORTS[sport].n.toLowerCase()}</h3><p class="mut small">Tariffa ${cat}, ${sp.dur} minuti</p>
 <table>${nps[1] ? `<thead><tr><td></td>${formats(sport).map(([, l]) => `<th scope="col">${l}</th>`).join('')}</tr></thead>` : ''}<tbody>${rows.map(([l, at]) => `<tr><th scope="row">${l}</th>${nps.map(n => `<td><b>${eur(fee(at, n))}</b>${n > 1 ? `<small>${perHead(fee(at, n), n)}</small>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table>${lights ? `<p class="small">${lights}</p>` : ''}</div>`;
}
/** Descrizione di un campo per chi prenota: solo ciò che il gestore ha indicato. */
function aboutCourt(id) {
  const { fondo, cop } = R.about(S.cfg, id);
  return [esc(fondo), { si: 'Coperto', no: 'Scoperto' }[cop]].filter(Boolean);
}
function vPlay() {
  const C = S.cfg, ds = Array.from({ length: C.adv + 1 }, (_, i) => add(today(), i)); if (!ds.includes(U.pday)) U.pday = ds[0];
  const kinds = R.sportsFor(C, S.likes); if (!kinds.includes(U.sport)) U.sport = kinds[0];
  const fr = freeAt(U.sport, U.pday), hid = C.fill && freeAt(U.sport, U.pday, undefined, { ...C, fill: false }).length > fr.length;
  // Dove singolo e doppio, o le luci dei campi, costano diverso si mostra il prezzo più basso: la scelta si fa nella finestra.
  const fixed = R.turnsOn(C, U.sport, U.pday), from = ({ t, dur, cs }) => { const ps = cs.flatMap(c => SPORTS[U.sport].pl.map(n => R.price(C, c.id, U.sport, R.catOn(S.mycards, U.pday), t, dur, n))), lo = Math.min(...ps); return (ps.some(p => p !== lo) ? 'da ' : '') + eur(lo); };
  const parts = [['Mattina', 0, 780], ['Pomeriggio', 780, 1080], ['Sera', 1080, 1440]].map(([l, a, z]) => [l, fr.filter(f => f.t >= a && f.t < z)]).filter(x => x[1].length);
  const mine = S.b.filter(b => b.mine && live(b) && R.instant(b.date, b.start + b.dur) > Date.now()), owed = S.b.filter(b => b.mine && b.st === 'tardiva' && due(b));
  return `<div class="play"><section><h2 id="top" tabindex="-1">Prenota un campo</h2><button class="link toside" data-a="toside">Vai a tariffe${S.purse == null ? '' : ', credito'} e prenotazioni</button><div class="sports" role="group" aria-label="Sport">${kinds.map(k => { const s = SPORTS[k], q = courts().filter(c => c.sp.includes(k)).length; return `<button style="--c:var(--${k})" data-a="sport" data-v="${k}" ${on(U.sport === k)}>${pic([k])}<span>${s.n}<small>${q} ${q > 1 ? 'campi' : 'campo'}, ${C.sp[k].ext ? 'da ' : ''}${C.sp[k].dur} min</small></span></button>`; }).join('')}</div>${kinds.length < R.sportsOf(C).length ? '<p class="mut small only">Vedi solo gli sport che ti interessano. <button id="likes-open" class="link" data-a="me">Cambia</button></p>' : ''}
 <h3>${longD(U.pday)}</h3><div class="days" role="group" aria-label="Giorno">${ds.map(k => `<button data-a="pday" data-v="${k}" ${on(k === U.pday)} ${R.isClosed(C, k) ? 'disabled' : ''} aria-label="${longD(k)}${R.isClosed(C, k) ? ', chiuso' : ''}">${k === today() ? 'Oggi' : fmt(k, { weekday: 'short' })}<b>${day(k).getUTCDate()}</b>${R.isClosed(C, k) ? 'chiuso' : fmt(k, { month: 'short' })}</button>`).join('')}</div>${R.shutOn(C, U.pday).length && !R.isClosed(C, U.pday) ? `<p class="note">Quel giorno il circolo è chiuso ${R.shutText(C, U.pday)}.</p>` : ''}
 ${parts.map(([l, a]) => `<h3>${l}</h3><div class="hours">${a.map(f => `<button data-a="time" data-t="${f.t}"><b>${hm(f.t)}</b>${from(f)}<br>${f.dur !== C.sp[U.sport].dur || fixed.some(([a]) => a === f.t) ? `<span>fino alle ${hm(f.t + f.dur)}</span><br>` : ''}<span>${f.cs.length} ${f.cs.length > 1 ? 'liberi' : 'libero'}</span></button>`).join('')}</div>`).join('') || '<div class="closed"><h3>Nessuna ora libera</h3><p class="mut">Prova un altro giorno.</p></div>'}${hid ? '<p class="mut small" style="margin-top:14px">Alcuni orari non compaiono perché lascerebbero 30 minuti vuoti accanto a un’altra prenotazione, all’apertura o alla chiusura.</p>' : ''}</section>
 <aside id="side" tabindex="-1">${vPrices()}${S.purse == null ? '' : wallet({ credit: S.purse, surname: S.who || ME.name, name: '' }, '<button data-a="pmoves">Movimenti</button>')}<h3 style="margin:22px 0 8px">Le mie prenotazioni</h3>${mine.map(b => `<div class="mine"><b>${sn(b)}, ${cn(b.court)}</b><br>${longD(b.date)}<br>${hm(b.start)}-${hm(b.start + b.dur)}, ${due(b) ? 'da pagare al circolo ' + eur(due(b)) : 'pagata'}<br>${b.st === 'ok' && R.instant(b.date, b.start) > Date.now() ? R.isLate(S.cfg, b) ? `<span class="mut small">Mancano meno di ${S.cfg.free} ore: non si può più disdire.</span>` : `<button data-a="pcancel" data-id="${b.id}" class="danger">Disdici</button>` : ''}</div>`).join('') || '<p class="mut">Nessuna prenotazione. Scegli un’ora libera per iniziare.</p>'}${owed.map(b => `<div class="mine"><b>Disdetta tardiva</b><br>${longD(b.date)}, ${hm(b.start)}<br>Resta da pagare ${eur(due(b))}</div>`).join('')}</aside></div>`;
}

// ---------- finestre ----------
const close = '<button data-a="x">Chiudi</button>';
/** Sotto il nome: il telefono della scheda, o quello già scritto in una prenotazione vecchia. */
const whoText = f => f.phone ? 'Telefono ' + esc(f.phone) : f.person ? 'Dall’anagrafica, senza telefono.' : '';
const BULB = ico('<path class="glass" d="M9 17.5c0-2-3-3.6-3-7.5a6 6 0 0 1 12 0c0 3.9-3 5.5-3 7.5z"/><path d="M9.5 21h5"/><path class="rays" d="M12 1.5V1M3 10H1.5M22.5 10H21M5.3 3.8 4.2 2.7M18.7 3.8l1.1-1.1"/>');
const MOVE = ico('<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L8.5 19z"/><path d="M14 6.5l3.5 3.5"/>');
const BIN = ico('<path d="M4 6.5h16M9 6.5V4h6v2.5M6 6.5l1 14h10l1-14M10 10.5v6M14 10.5v6"/>');
const CART = ico('<path d="M2.5 3.5h3l2.4 11.2h10.4l2.2-8H6.4"/><circle cx="9" cy="19" r="1.6"/><circle cx="17" cy="19" r="1.6"/>');
const CROSS = ico('<path d="M6 6l12 12M18 6 6 18"/>');
const CASH = ico('<rect x="1.5" y="6" width="21" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M5.5 12h.01M18.5 12h.01"/>');
const CARD = ico('<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M2 10h20M6 15h4"/>');
const PURSE = func('credit');
/** Pulsanti per pagare un posto, o tutte le quote (i = 'all'): la banconota sempre, il conto crediti solo se c'è credito, con quanto se ne può usare. */
function vPay(b, i, who) {
  const all = i === 'all', seats = all ? b.pl.map((_, k) => k) : [i], q = shares(b), left = seats.reduce((s, k) => s + Math.max(0, q[k] - b.pl[k].paid), 0), use = R.creditUse(b, seats, S.purse).reduce((s, x) => s + x.n, 0);
  const btn = (v, icon, n, t) => `<button data-a="pay" data-i="${i}" data-v="${v}" id="${v}-${i}" aria-label="${who}: paga ${eur(n)}${t}" title="Paga ${eur(n)}${t}">${icon}<span>${eur(n)}${all ? '<small>per tutti</small>' : ''}</span></button>`;
  return btn('cash', CASH, left, '') + (use ? btn('credit', PURSE, use, ' con il conto crediti') : '');
}
/** Luce della prenotazione: se è nel prezzo, se è pagata, e il pulsante per aggiungerla o toglierla. */
function vLight(b) {
  const cost = R.lightCost(S.cfg, b.court, b.sport), left = R.courtDue(b), paid = !left, each = perHead(cost, b.pl.length) || eur(cost), head = perHead(b.light, b.pl.length);
  if (!b.light && !cost) return ''; // campo senza costo della luce
  const text = b.light ? `${eur(b.light)} in totale${head && ', ' + head}` : `Non compresa, ${eur(cost)} in totale`;
  const btn = !live(b) ? '' : b.light ? '<button id="light" data-a="light" aria-label="Togli la luce dalla prenotazione">Togli</button>' : `<button id="light" data-a="light" aria-label="Accendi la luce, ${each} in più">Accendi, + ${each}</button>`;
  return `<div class="light${b.light ? ' lit' : ''}">${BULB}<div><h3>${b.light ? 'Luce accesa' : 'Luce spenta'}${b.light ? ` <span class="tag${paid ? ' ok' : ''}">${paid ? 'Pagata ' + eur(b.light) : 'Da pagare ' + eur(Math.min(b.light, left))}</span>` : ''}</h3><p class="small">${text}</p></div>${btn}</div>`;
}
/** Sotto ogni persona della lezione: categoria e quanto paga, calcolati dal server. */
const seatText = i => { const q = D.f.ls[i].person && D.chk.seats?.[i]; return q ? `${R.CATS[q.cat]}, ${eur(q.c)}` : ''; };
/** Maestri che si possono scegliere: quelli della disciplina, più quello che la lezione ha già. */
const coachesFor = f => S.coaches.filter(k => k.active && k.sports.includes(f.sport) || f.old?.coach === k.id && f.old.sport === f.sport);
/** Con quante persone si può prenotare: solo dove c'è una tariffa, più il numero che la lezione ha già. */
const lessonSizes = f => Array.from({ length: R.LESSON_MAX }, (_, i) => i + 1).filter(n => R.hasLesson(S.cfg, f.sport, n) || f.old?.type === 'lezione' && f.old.sport === f.sport && f.old.pl.length === n);
/** Tiene insieme sport, maestro e numero di persone dopo ogni scelta. */
function tidyLesson(f) {
  const ks = coachesFor(f), ns = lessonSizes(f);
  if (!ks.some(k => k.id === f.coach)) f.coach = ks.length === 1 ? ks[0].id : null;
  if (!ns.includes(f.lp)) f.lp = ns[0] ?? 0;
}
function vLessonForm(f) {
  const ks = coachesFor(f), ns = lessonSizes(f), sport = SPORTS[f.sport].n.toLowerCase(), where = boss() ? 'in Configurazione' : 'dal gestore, in Configurazione';
  const miss = !ns.length ? `Le lezioni di ${sport} non hanno ancora una tariffa: va inserita ${where}, in Tariffe lezioni.` : !ks.length ? `Non c’è nessun maestro di ${sport}: va inserito ${where}, in Maestri.` : '';
  if (miss) return `<p class="w err">${miss}</p>`;
  return `<label>Maestro<select id="f-coach">${opts([...(f.coach ? [] : [['', 'Scegli']]), ...ks.map(k => [k.id, k.surname + ' ' + k.name])], f.coach ?? '')}</select></label>
  <label>Quante persone<select id="f-lp">${opts(ns.map(n => [n, howMany(n)]), f.lp)}</select></label>
  <div class="w"><h3 class="who">Allievi, ognuno paga la sua quota</h3><p class="mut small">Si possono anche aggiungere dopo.</p>${f.ls.slice(0, f.lp).map((p, i) => `<div class="combo addp"><button type="button" id="l-add-${i}" data-a="quick" data-i="${i}" aria-label="Aggiungi una persona in anagrafica, posto ${i + 1}" title="Aggiungi una persona in anagrafica">+</button><input id="l-${i}" data-ls="${i}" maxlength="130" autocomplete="off" spellcheck="false" value="${esc(p.name)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-label="Persona ${i + 1}, cerca in anagrafica" aria-describedby="l-who-${i}" placeholder="Cerca in anagrafica"></div><p id="l-who-${i}" class="mut small seatq">${seatText(i)}</p>`).join('')}<div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div></div>`;
}
/** Quanto pagano gli allievi già scelti. */
function lessonTot(f) {
  const on = f.ls.slice(0, f.lp).map((p, i) => p.person ? D.chk.seats?.[i] : null), miss = on.filter(x => !x).length;
  return miss < f.lp ? `<p class="tot"><b>${eur(on.reduce((s, x) => s + (x?.c ?? 0), 0))}</b> ${miss ? `finora, ${miss === 1 ? 'manca 1 allievo' : `mancano ${miss} allievi`}` : 'in totale'}</p>` : '';
}
/** Sport possibili sul campo scelto. Una prenotazione già fatta può tenere il suo, anche se il campo non lo ha più. */
const formSports = f => { const { sp } = court(f.court); return f.old?.court === f.court && !sp.includes(f.old.sport) ? [...sp, f.old.sport] : sp; };
function vDlg() {
  const C = S.cfg;
  if (D.k === 'form') {
    const f = D.f, sps = formSports(f), g = f.type === 'gioco', les = f.type === 'lezione', { open, close: shutAt } = R.hours(C, f.date), starts = []; for (let t = open; t < shutAt; t += 30) starts.push([t, hm(t)]); if (!starts.some(s => s[0] === f.start)) starts.push([f.start, hm(f.start)]);
    const lo = g ? C.sp[f.sport].dur : 30; if (f.dur < lo) f.dur = lo;
    const durs = [...new Set([...Array(16).keys()].map(i => 30 * (i + 1)).filter(d => d >= lo).concat(f.dur))].sort((a, b) => a - b).map(d => [d, d + ' minuti']);
    const first = !f.id && !les && matchMedia('(pointer:fine)').matches; // col mouse si parte dal nome; al tocco no, si aprirebbe la tastiera
    const k = D.chk, pr = f.old ? R.reprice(C, f.old, f, f.np).price : R.price(C, f.court, f.sport, f.cat, f.start, f.dur, f.np);
    return `<h2 id="dt">${f.id ? 'Modifica o sposta' : 'Nuova prenotazione'}</h2><div class="f">
  ${les ? '' : `<div class="w combo"><label for="f-name">${g ? 'Chi prenota' : 'Descrizione'}</label><div class="addp">${g ? '<button type="button" id="f-add" data-a="quick" aria-label="Aggiungi una persona in anagrafica" title="Aggiungi una persona in anagrafica">+</button>' : ''}<input id="f-name" ${first ? 'autofocus' : ''} maxlength="${f.person ? 130 : 60}" autocomplete="off" spellcheck="false" value="${esc(f.name)}" ${g ? 'role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-describedby="f-who" placeholder="Cerca in anagrafica o scrivi un nome"' : ''}></div>${g ? `<div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div><p id="f-who" class="mut small">${whoText(f)}</p>` : ''}</div>`}
  <label>Tipo<select id="f-type" ${first ? '' : 'autofocus'}>${opts(Object.entries(TYPES).filter(([t]) => !['corso', 'chiusura'].includes(t) || f.old?.type === t), f.type)}</select></label>
  <label>Campo<select id="f-court">${opts(courts(x => x.id === f.old?.court).map(c => [c.id, c.n]), f.court)}</select></label>
  ${sps[1] ? `<label class="w">Sport<select id="f-sport">${opts(sps.map(s => [s, SPORTS[s].n]), f.sport)}</select></label>` : ''}
  <label>Giorno<input type="date" id="f-date" value="${f.date}"></label><label>Inizio<select id="f-start">${opts(starts, f.start)}</select></label>
  <label>Durata<select id="f-dur">${opts(durs, f.dur)}</select></label>
  ${g && SPORTS[f.sport].dbl ? `<label>Singolo o doppio<select id="f-np">${opts(formats(f.sport), f.np)}</select></label>` : ''}${les ? '\n  ' + vLessonForm(f) : ''}</div>
  ${g ? `<p class="tot"><b>${eur(pr)}</b> in totale${f.np > 1 ? ', ' + perHead(pr, f.np) : ''}</p>` : les ? lessonTot(f) : ''}
  <p id="ferr" class="${k.err ? 'err' : 'mut'}" role="alert" style="margin-bottom:14px">${esc(k.msg)}</p>
  <div class="row"><button class="main" data-a="save" ${k.dates.length ? '' : 'disabled'}>${f.id ? 'Salva' : k.dates.length > 1 ? `Prenota ${k.dates.length} date` : 'Prenota'}</button>${close}</div>`;
  }
  if (D.k === 'course') return vCourse();
  if (D.k === 'pupil') return vPupil();
  if (D.k === 'rates') return D.quit ? vQuit() : vRates();
  if (D.k === 'series') return D.rows ? vSeriesList() : vSeries();
  if (D.k === 'det') {
    const b = cur(); if (!b) return null;
    // Gli altri campi della stessa serie cadono negli stessi giorni: basta guardare quelli già caricati.
    const q = shares(b), wide = b.series && S.b.some(x => x.series === b.series && x.court !== b.court && live(x));
    const les = b.type === 'lezione', coach = coachName(b.coach);
    return `<h2 id="dt">${coach ? 'Lezione con ' + esc(coach) : esc(b.name)}</h2><p>${sn(b)}, ${cn(b.court)}${b.type === 'gioco' ? ', tariffa ' + (b.rate != null ? 'concordata' : b.cat) : ', ' + TYPES[b.type].toLowerCase()}<br>${longD(b.date)}, ${hm(b.start)}-${hm(b.start + b.dur)}${b.phone ? `<br>Telefono ${les && q.length ? 'di ' + esc(b.name) + ' ' : ''}<a href="tel:${esc(b.phone.replace(/[^\d+]/g, ''))}">${esc(b.phone)}</a>` : ''}${b.series ? '<br>Prenotazione continuativa' : ''}${b.by ? '<br>Prenotata dal giocatore' : ''}${({ tardiva: '<br><span class="err">Disdetta tardiva: il campo è libero, la quota resta dovuta.</span>', assente: '<br><span class="err">Non si sono presentati: la quota resta dovuta.</span>', annullata: '<br><span class="err">Annullata: resta' + (refund(b) ? 'no quote da restituire' : 'no articoli da pagare') + '.</span>' })[b.st] || ''}</p>
  ${q.length ? `<div class="pl sum"><h3>${due(b) ? 'Da pagare ' + eur(due(b)) + (due(b) < R.total(b) ? ` <span class="mut">su ${eur(R.total(b))}</span>` : '') : refund(b) ? 'Da restituire ' + eur(refund(b)) : R.freeSeats(b) ? 'Allievi da inserire' : 'Pagato, ' + eur(R.total(b))}</h3>${due(b) && !(b.type === 'gioco' && q.length === 1) ? `<div class="cash">${vPay(b, 'all', 'Tutte le quote')}</div>` : ''}${vSlip(b, 'all')}</div>${b.pl.map((p, i) => { const none = les && !p.n, who = esc(R.playerName(b, i)), over = p.paid > q[i], ok = p.paid === q[i], sum = eur(over ? p.paid - q[i] : ok ? q[i] : q[i] - p.paid); return `<div class="pl"><div class="combo addp"><button type="button" data-a="quick" data-i="${i}" aria-label="Aggiungi una persona in anagrafica, posto ${i + 1}" title="Aggiungi una persona in anagrafica">+</button><input data-pl="${i}" id="pl-${i}" maxlength="130" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-label="${les ? `Persona ${i + 1}, cerca in anagrafica` : (i ? 'Giocatore ' + (i + 1) : 'Chi ha prenotato') + ', cerca in anagrafica o scrivi un nome'}" ${none ? 'placeholder="Aggiungi un allievo" ' : ''}value="${who}">${live(b) && !none ? `<button type="button" data-a="shop" data-i="${i}" id="shop-${i}" aria-label="Vendi articoli a ${who}, posto ${i + 1}" title="Vendi articoli">${CART}</button>` : ''}</div><div class="cash">${none ? '' : !ok && !over ? vPay(b, i, `${who}, posto ${i + 1}`) + (p.cr ? `<button class="back" data-a="pay" data-i="${i}" data-v="off" aria-label="Rimetti ${eur(p.cr)} sul conto crediti, posto ${i + 1}" title="Rimetti sul conto crediti">già ${eur(p.cr)} dal conto <span aria-hidden="true">×</span></button>` : '')
      : `<button data-a="pay" data-i="${i}" data-v="off" id="pay-${i}" ${on(ok)} aria-label="${who}, posto ${i + 1}: ${over ? `da rendere ${sum}, segna come restituito` : `pagato ${sum}, segna come non pagato`}"><span>${over ? 'Da rendere ' + sum : q[i] || b.st !== 'annullata' ? 'Pagato ' + sum : 'A posto'}${p.cr ? `<small>${p.cr < p.paid ? eur(p.cr) + ' ' : ''}con il conto crediti</small>` : ''}</span></button>`}${vSlip(b, i)}</div>${p.art ? `<div class="art">${p.art.map((x, k) => `<button data-a="unsell" data-i="${i}" data-k="${k}" aria-label="Togli ${x.q > 1 ? 'uno: ' : ''}${esc(x.n)} dal conto di ${who}" title="Togli dal conto">${x.q > 1 ? x.q + ' × ' : ''}${esc(x.n)}, ${eur(x.c * x.q)} <span aria-hidden="true">×</span></button>`).join('')}</div>` : ''}</div>`; }).join('')}<div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div>` : ''}
  ${b.type === 'gioco' && b.st !== 'annullata' ? vLight(b) : ''}
  ${R.isOldLesson(b) ? `<div class="row lesson"><h3>Pagamento della lezione</h3><button data-a="lesson" ${on(b.paid)} aria-label="${b.paid ? 'Pagata, segna come non pagata' : 'Da pagare, segna come pagata'}">${b.paid ? 'Pagata' : 'Da pagare'}</button></div>` : ''}
  <div class="acts">${live(b) ? `<button class="main" data-a="edit">${MOVE}Modifica o sposta</button><button class="danger" data-a="del">${BIN}Annulla ${b.series ? 'solo questa' : 'prenotazione'}</button>` : b.st === 'tardiva' ? `<button class="danger" data-a="del">${BIN}Non far pagare la quota</button>` : ''}<button data-a="x">${CROSS}Chiudi</button></div>
  ${live(b) && b.series ? `<button class="danger all" data-a="delall" data-v="${wide ? 'court' : ''}">Annulla questa e le successive${wide ? ', solo ' + cn(b.court) : ''}</button>${wide ? '<button class="danger all" data-a="delall">Annulla questa e le successive, tutti i campi</button>' : ''}` : ''}
  ${live(b) ? '<p class="mut small" style="margin-top:12px">Per spostarla puoi anche trascinarla nel calendario. Dal telefono tienila premuta, poi trascina.</p>' : ''}
  <details data-log="${b.id}"><summary>Chi l’ha modificata</summary><ul class="log"><li>Caricamento…</li></ul></details>`;
  }
  if (D.k === 'play' && D.ask) return `<h2 id="dt">Hai già una scheda?</h2><p style="margin:12px 0">${esc(D.ask)}</p><p class="note">Se è la tua, sarà aggiornata con i dati della tua registrazione e la prenotazione sarà confermata.</p>
  <div class="row"><button class="main" data-a="pbook" data-v="si">Sì, sono io</button><button data-a="pbook" data-v="no">No, è un’altra persona</button></div>`;
  if (D.k === 'play') {
    const can = d => freeAt(D.sport, D.date, d).find(f => f.t === D.t), ds = R.playerDurations(C, D.sport, D.date, D.t).filter(can); if (!ds.includes(D.dur)) D.dur = ds[0];
    const dur = D.dur, f = ds.length ? can(dur) : null; if (!f) return `<h2 id="dt">Ora non più disponibile</h2><p style="margin:12px 0">Qualcuno l’ha appena prenotata. Scegli un’altra ora.</p><button class="main" data-a="x">Torna alle ore libere</button>`;
    if (!f.cs.some(c => c.id === D.court)) D.court = f.cs[0].id; const pr = R.price(C, D.court, D.sport, R.catOn(S.mycards, D.date), D.t, dur, D.np);
    return `<h2 id="dt">${SPORTS[D.sport].n}, ore ${hm(D.t)}</h2><p>${longD(D.date)}, fino alle ${hm(D.t + dur)}</p><h3 style="margin-top:16px">Scegli il campo</h3><div class="pick">${f.cs.map(c => `<button data-a="pc" data-v="${c.id}" ${on(c.id === D.court)}>${pic(c.sp)}<span>${cn(c.id)}</span>${c.sp[1] ? `<small>${sportNames(c.sp).join(' e ').toLowerCase()}</small>` : ''}${aboutCourt(c.id).map(x => `<small>${x}</small>`).join('')}</button>`).join('')}</div>
  ${ds.length > 1 ? `<label style="margin-bottom:14px">Durata<select id="d-dur">${opts(ds.map(d => [d, d + ' minuti']), dur)}</select></label>` : ''}${SPORTS[D.sport].dbl ? `<label style="margin-bottom:14px">Singolo o doppio<select id="d-np">${opts(formats(D.sport), D.np)}</select></label>` : ''}
  <p class="tot"><b>${eur(pr)}</b> in totale${D.np > 1 ? ', ' + perHead(pr, D.np) : ''}<br><span class="small">${playRate(D, dur)}. Si paga al circolo${D.np > 1 ? ', ognuno la sua quota' : ''}.</span></p>
  <p class="mut small" style="margin-bottom:14px">Prenoti a nome di ${esc(S.who || ME.name)}. ${R.isLate(C, { date: D.date, start: D.t }) ? `Mancano meno di ${C.free} ore: dopo la conferma non si può disdire.` : `Disdetta gratuita fino a ${C.free} ore prima.`}</p>
  ${S.share ? `<p class="note">È la tua prima prenotazione in questo circolo. Confermando, i dati della tua registrazione (nome, sesso, data e luogo di nascita, codice fiscale, indirizzo, telefono ed email) saranno condivisi con la gestione dell’impianto, <b>${esc(C.name)}</b>. Se ha già una tua scheda, sarà aggiornata con questi dati.</p>` : ''}${D.err ? `<p class="err" role="alert" style="margin-bottom:14px">${esc(D.err)}</p>` : ''}
  ${S.need ? '<p class="note">Prima di prenotare servono i tuoi dati: li compili una volta sola, poi torni qui a confermare.</p>' : ''}
  <div class="row">${S.need ? '<button class="main" data-a="pdata">Compila i tuoi dati</button>' : '<button class="main" data-a="pbook">Conferma la prenotazione</button>'}<button data-a="x">Indietro</button></div>`;
  }
  if (D.k === 'pmoves') return `<h2 id="dt">Movimenti del conto</h2><p>Saldo <b>${eur(S.purse ?? 0)}</b></p><ul class="rlist pmoves">${D.moves.map(k => `<li><div>${moveText(k)}<small>${when(k.at)}</small></div><div><b class="${k.amount > 0 ? 'in' : ''}">${k.amount > 0 ? '+' : '−'} ${eur(Math.abs(k.amount))}</b><small>saldo ${eur(k.balance)}</small></div></li>`).join('')}</ul>${D.moves.length === 200 ? '<p class="mut small">Sono gli ultimi 200 movimenti.</p>' : ''}<button class="main" data-a="x">Chiudi</button>`;
  if (D.k === 'done') { const b = D.b; return `<div class="row" style="flex-wrap:nowrap;gap:20px"><div style="width:84px;flex:none">${pic(court(b.court).sp)}</div><div><h2 id="dt">Campo prenotato</h2><p style="margin:10px 0 16px"><b>${cn(b.court)}, ${sn(b).toLowerCase()}</b><br>${longD(b.date)}<br>${hm(b.start)}-${hm(b.start + b.dur)}<br>${eur(b.price)} da pagare al circolo</p></div></div><button class="main" data-a="x">Fatto</button>`; }
  if (D.k === 'pcancel') {
    const b = cur(); if (!b) return null;
    return `<h2 id="dt">Disdire la prenotazione?</h2><p style="margin:10px 0 16px">${cn(b.court)}, ${longD(b.date)}, ore ${hm(b.start)}.<br>La disdetta è gratuita.</p><div class="row"><button class="main" data-a="pcancel-ok">Disdici</button><button data-a="x">Tieni la prenotazione</button></div>`;
  }
  if (D.k === 'user') {
    const u = D.u, me = u.id === ME.id, roles = ME.role === 'gestore' ? Object.entries(ROLES) : [['giocatore', 'Giocatore']];
    return `<h2 id="dt">${u.id ? esc(D.title) : 'Nuovo accesso'}</h2><div class="f">
  <label class="w">Nome e cognome<input id="u-name" maxlength="60" autocomplete="off" value="${esc(u.name)}"></label>
  ${u.id ? '' : `<label class="w">Nome utente o email<input id="u-login" maxlength="80" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(u.login)}"></label>`}
  ${me ? '' : `<label>Ruolo<select id="u-role">${opts(roles, u.role)}</select></label>`}
  ${u.role === 'giocatore' ? `<div class="w combo"><label for="u-person">Persona in anagrafica</label><input id="u-person" maxlength="130" autocomplete="off" spellcheck="false" value="${esc(D.f.name)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-describedby="u-who" placeholder="Cerca in anagrafica"><div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div><p id="u-who" class="mut small">${userWho(u)}</p></div>` : ''}
  <label class="w">Telefono (facoltativo)<input id="u-phone" type="tel" maxlength="25" autocomplete="off" value="${esc(u.phone)}"></label></div>
  <div class="row"><button class="main" data-a="user-save">${u.id ? 'Salva' : 'Crea accesso'}</button>${u.id && !me ? `<button data-a="user-reset">Nuova password</button><button class="${u.active ? 'danger' : ''}" data-a="user-active">${u.active ? 'Disattiva' : 'Riattiva'}</button>` : ''}${close}</div>`;
  }
  if (D.k === 'person') {
    const p = D.p, t = (k, l, a) => `<label${a.includes('data-w') ? ' class="w"' : ''}>${l}<input id="p-${k}" autocomplete="off" value="${esc(p[k])}" ${a}></label>`;
    return `<h2 id="dt">${esc(D.title)}</h2>${D.own ? `${D.back ? '' : likesBox()}<p class="mut" style="margin-bottom:12px">I dati qui sotto sono tutti obbligatori. Li conserva TheClub: un circolo li riceve quando prenoti lì per la prima volta.</p>` : D.sale ? `<p class="mut" style="margin-bottom:12px">Controlla e completa i dati: servono tutti per diventare socio. Solo i minorenni possono non avere l’email.</p><p class="tot">${esc(sellType(D.sale).name)}, ${sellSum(D.sale)}</p>`
      : `<div class="row kind"><span>Categoria: ${kind(p)}</span>${p.id ? sellBtn(p, 'data-a="person-sell"') : ''}</div>`}${p.id && !D.sale && (p.card || p.credit) ? wallet(p, '<button data-a="person-moves">Movimenti</button>' + (p.card ? '<button class="go" data-a="person-topup">Ricarica</button>' : '')) : ''}<div class="f">
  ${t('surname', 'Cognome', 'maxlength="60" autocapitalize="words"')}${t('name', 'Nome', 'maxlength="60" autocapitalize="words"')}
  <label>Sesso<select id="p-sex">${opts([['', 'Scegli'], ['F', 'Femmina'], ['M', 'Maschio']], p.sex)}</select></label>
  ${t('birth', 'Data di nascita', `type="date" min="1900-01-01" max="${today()}"`)}
  <div class="w combo"><label for="p-place">Comune o Stato estero di nascita</label><input id="p-place" autocomplete="off" spellcheck="false" maxlength="80" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" placeholder="Scrivi le prime lettere" value="${esc(D.q)}"><div id="p-list" role="listbox" aria-label="Luoghi trovati" hidden></div></div>
  <label class="w">Codice fiscale<input id="p-cf" class="cf" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="20" aria-describedby="p-msg"${D.own ? ' readonly' : ''}></label>
  <p id="p-msg" class="w small mut" aria-live="polite"></p>
  ${t('address', 'Residenza: via e numero civico', 'data-w maxlength="120"')}
  <div class="w town">${t('cap', 'CAP', 'maxlength="12"')}${t('city', 'Comune', 'maxlength="80"')}${t('prov', 'Prov.', 'maxlength="2" autocapitalize="characters" class="up"')}</div>
  ${t('phone', 'Telefono', 'type="tel" maxlength="25"')}${D.own ? '' : t('email', 'Email', 'type="email" maxlength="120" autocapitalize="none" spellcheck="false"')}</div>${D.own && p.email ? `<p class="mut" style="margin-bottom:12px">Email: ${esc(p.email)}. È il tuo nome utente e non si cambia da qui.</p>` : ''}
  ${D.sure ? '<p class="mut" style="margin-bottom:10px">Le sue prenotazioni restano nel calendario, con il nome.' + (p.card_last ? ` <b>Ha una tessera fino al ${itD(p.card_last)}</b>: l’incasso resta, ma non si saprà più di chi era.` : '') + (p.credit ? ` <b>Ha ${eur(p.credit)} sul conto crediti</b>: il credito va perso, gli incassi restano.` : '') + '</p>' : ''}<p id="perr" class="err" role="alert"></p>
  <div class="row">${D.sale ? '<button class="main" data-a="person-save">Registra vendita e incasso</button><button data-a="sell-back">Indietro</button>' : '<button class="main" data-a="person-save">Salva</button>'}${close}${p.id && !D.sale && !p.card_last ? '<button data-a="person-merge">Unisci a un’altra scheda</button>' : ''}${p.id && !D.sale ? `<button class="danger" data-a="person-del">${D.sure ? 'Sì, elimina per sempre' : 'Elimina'}</button>` : ''}</div>`;
  }
  if (D.k === 'merge') return vMerge();
  if (D.k === 'quick') {
    const x = D.dup, t = (k, l, a) => `<label class="w">${l}<input id="q-${k}" autocomplete="off" value="${esc(D.p[k])}" ${a}></label>`;
    return `<h2 id="dt">Nuova persona</h2><div class="f">${t('surname', 'Cognome', 'maxlength="60" autocapitalize="words"')}${t('name', 'Nome', 'maxlength="60" autocapitalize="words"')}${t('phone', 'Telefono', 'type="tel" maxlength="25"')}</div>
  <p id="qerr" class="err" role="alert">${x ? `In anagrafica c’è già ${esc(x.surname + ' ' + x.name)}${x.phone ? ', telefono ' + esc(x.phone) : ', senza telefono'}.` : ''}</p>
  <div class="row" style="margin-top:14px">${x ? '<button class="main" data-a="quick-use">Usa questa persona</button><button data-a="quick-save">Inserisci comunque</button>' : '<button class="main" data-a="quick-save">Salva e scegli</button>'}<button data-a="quick-back">Indietro</button></div>`;
  }
  if (D.k === 'paid') return `<h2 id="dt">${D.title}</h2><p class="tot" style="margin-top:14px">Incassati <b>${eur(D.n)}</b></p><div class="row"><button class="main" id="slip-go" data-a="print" data-k="${D.kind}" data-id="${D.id}" data-n="${D.n}">Stampa lo scontrino</button>${close}</div>`;
  if (D.k === 'ask') return `<h2 id="dt">Come ha pagato ${eur(D.q.total)}?</h2><p style="margin:10px 0 14px">Lo scontrino deve riportarlo.</p><div class="how" role="group" aria-labelledby="dt">${[['contanti', CASH, 'Contanti'], ['carta', CARD, 'Carta']].map(([v, i, l]) => `<button data-a="print-ok" id="how-${v}" data-v="${v}">${i}<span>${l}</span></button>`).join('')}</div><div class="row"><button data-a="print-no">Indietro</button></div>`;
  if (D.k === 'slip') {
    const { r, st, f } = D;
    if (st === 'annullo') return `<h2 id="dt">È uscito il documento di annullo?</h2><p style="margin:10px 0 16px">Scontrino ${R.docNo(r)} da ${eur(r.total)}. Controlla la carta del registratore.</p><div class="row"><button class="main" data-a="slip-yes">Sì, è uscito</button><button data-a="slip-no">No, non è uscito</button></div>`;
    return `<h2 id="dt">Lo scontrino è uscito?</h2><p style="margin:10px 0">Da ${eur(r.total)}. Il registratore non ha confermato: controlla la carta. Se è uscito, scrivi il numero che riporta, per esempio 0012-0034.</p>
  <div class="f"><label>Prime quattro cifre<input id="v-z" type="number" min="1" max="9999" inputmode="numeric" value="${f.z}"></label><label>Ultime quattro cifre<input id="v-n" type="number" min="1" max="9999" inputmode="numeric" value="${f.n}"></label><label class="w">Data<input id="v-date" type="date" value="${f.date}"></label></div>
  <p id="verr" class="err" role="alert"></p><div class="row"><button class="main" data-a="slip-yes">Sì, è uscito</button><button data-a="slip-no">No, non è uscito</button></div>`;
  }
  if (D.k === 'svoid') return `<h2 id="dt">Annullare lo scontrino?</h2><p style="margin:10px 0 16px">${R.docNo(D.r)} del ${itD(D.r.date)}, ${eur(D.r.total)}. Il registratore stampa un documento di annullo. L’incasso resta registrato: se non è stato restituito, si potrà stampare un nuovo scontrino.</p><div class="row"><button class="main" data-a="slip-void-ok">Annulla lo scontrino</button><button data-a="x">Tieni lo scontrino</button></div>`;
  if (D.k === 'shop' || D.k === 'till') {
    const till = D.k === 'till', b = till ? null : cur(); if (!till && (!b || !live(b) || !b.pl[D.i])) return null;
    const who = till ? '<h2 id="dt">Proshop</h2>' : `<h2 id="dt">Vendi articoli</h2><p>Sul conto di <b>${esc(R.playerName(b, D.i))}</b></p>`;
    if (!D.arts.length) return `${who}<p style="margin:12px 0 16px">Non c’è ancora nessun articolo in vendita. ${boss() ? 'Inseriscili in Configurazione, con nome e prezzo.' : 'Li inserisce il gestore in Configurazione.'}</p><div class="row">${boss() ? '<button class="main" data-a="to-articles">Vai agli articoli</button>' : ''}${till ? close : '<button data-a="shop-back">Indietro</button>'}</div>`;
    const some = D.arts.filter(a => D.n[a.id]), list = at => !till || D.at === at ? '<div id="p-list" role="listbox" aria-label="Elenco" hidden></div>' : '';
    const buyer = till ? `<div class="combo buyer"><label for="b-name">Chi compra (facoltativo)</label><div class="addp"><button type="button" data-a="quick" aria-label="Aggiungi una persona in anagrafica" title="Aggiungi una persona in anagrafica">+</button><input id="b-name" maxlength="130" autocomplete="off" spellcheck="false" value="${esc(D.f.name)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-describedby="b-who" placeholder="Cerca in anagrafica"></div>${list('who')}</div><p id="b-who" class="mut small">${buyerText(D.f.person)}</p>` : '';
    return `${who}${buyer}<div class="combo find-art"><label for="a-find">Aggiungi un articolo</label><input id="a-find" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" placeholder="Scegli dall’elenco o scrivi per cercare">${list('art')}</div>
  <div class="shop">${some.map(a => `<div><span>${esc(a.name)}<br><span class="mut small">${eur(a.price)}</span></span><button data-a="qty" data-id="${a.id}" data-v="-1" id="s-less-${a.id}" aria-label="Uno in meno: ${esc(a.name)}">−</button><output>${D.n[a.id]}</output><button data-a="qty" data-id="${a.id}" data-v="1" id="s-more-${a.id}" aria-label="Uno in più: ${esc(a.name)}">+</button></div>`).join('') || '<p class="mut">Nessun articolo scelto.</p>'}</div>
  ${till ? `<div id="t-how">${tillPay()}</div>` : ''}<p id="aerr" class="err" role="alert"></p><div class="row"><button class="main" id="s-ok" data-a="${till ? 'till-ok' : 'shop-ok'}" ${shopSum() ? '' : 'disabled'}>${shopText()}</button>${till ? close : '<button data-a="shop-back">Indietro</button>'}</div>`;
  }
  if (D.k === 'topup') {
    const { f } = D, paid = topPaid();
    return `<h2 id="dt">Ricarica il conto</h2><div id="r-card">${wallet(f.person)}</div>
  <div class="combo buyer"><label for="r-name">Socio</label><input id="r-name" maxlength="130" autocomplete="off" spellcheck="false" value="${esc(f.name)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-describedby="r-who" placeholder="Cerca in anagrafica"><div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div></div><p id="r-who" class="mut small">${topWho(f.person)}</p>
  <div class="cuts" role="group" aria-label="Importo della ricarica">${R.TOPUPS.map(n => `<button id="r-cut-${n}" data-a="cut" data-v="${n}" ${on(n === paid)}>${cutText(n)}</button>`).join('')}</div>
  <label class="other">Oppure scrivi l’importo €<input id="r-amount" type="number" min="0.01" max="10000" step="0.01" inputmode="decimal" autocomplete="off" value="${esc(D.amount)}"></label>
  <p class="tot" id="r-sum" aria-live="polite">${topSum()}</p><p id="rerr" class="err" role="alert"></p>
  <div class="row"><button class="main" id="r-ok" data-a="topup-ok" ${topOk() ? '' : 'disabled'}>${topText()}</button>${close}</div>`;
  }
  if (D.k === 'adjust') {
    const { f } = D;
    return `<h2 id="dt">Rettifica del credito</h2><div id="j-card">${wallet(f.person)}</div>
  <div class="combo buyer"><label for="j-name">Persona</label><input id="j-name" maxlength="130" autocomplete="off" spellcheck="false" value="${esc(f.name)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-describedby="j-who" placeholder="Cerca in anagrafica"><div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div></div><p id="j-who" class="mut small">${adjWho(f.person)}</p>
  <div class="chips kinds" role="group" aria-label="Che cosa fare"><button id="j-add" data-a="adj-sign" data-v="1" ${on(D.sign > 0)}>Aggiungi credito</button><button id="j-sub" data-a="adj-sign" data-v="-1" ${on(D.sign < 0)}>Togli credito</button></div>
  <div class="f"><label class="w">Importo €<input id="j-amount" type="number" min="0.01" max="10000" step="0.01" inputmode="decimal" autocomplete="off" value="${esc(D.amount)}"></label>
  <label class="w">Descrizione<input id="j-note" maxlength="100" autocomplete="off" placeholder="Per esempio: correzione di una ricarica" value="${esc(D.note)}"></label></div>
  <p class="tot" id="j-sum" aria-live="polite">${adjSum()}</p><p id="jerr" class="err" role="alert"></p>
  <div class="row"><button class="main" id="j-ok" data-a="adjust-ok" ${adjOk() ? '' : 'disabled'}>${adjText()}</button>${close}</div>`;
  }
  if (D.k === 'article') {
    const t = D.t;
    return `<h2 id="dt">${t.id ? esc(D.title) : 'Nuovo articolo'}</h2><div class="f">
  <label class="w">Nome<input id="a-name" maxlength="40" autocomplete="off" value="${esc(t.name)}"></label>
  <label>Prezzo €<input id="a-price" type="number" min="0.01" step="0.01" inputmode="decimal" value="${t.price}"></label></div>
  <p id="aerr" class="err" role="alert"></p><div class="row"><button class="main" data-a="article-save">Salva</button>${close}${t.id ? `<button class="danger" data-a="article-del">${D.sure ? 'Sì, elimina' : 'Elimina'}</button>` : ''}</div>`;
  }
  if (D.k === 'sell') {
    const f = D.f;
    if (!D.types.length) return `<h2 id="dt">Vendi tessera</h2><p style="margin:10px 0 16px">Non c’è nessuna tessera in vendita. ${boss() ? 'Inserisci un tipo con costo e scadenza, o aggiorna la scadenza se è passata.' : 'I tipi, con costo e scadenza, li inserisce il gestore.'}</p><div class="row">${boss() ? '<button class="main" data-a="to-types">Vai ai tipi di tessera</button>' : ''}${close}</div>`;
    return `<h2 id="dt">Vendi tessera</h2><div class="f">
  <div class="w combo"><label for="s-name">Persona</label><input id="s-name" maxlength="130" autocomplete="off" spellcheck="false" value="${esc(f.name)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-describedby="s-who" placeholder="Cerca in anagrafica"><div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div><p id="s-who" class="mut small">${sellWho(f.person)}</p></div>
  <label>Tessera<select id="s-type">${opts(D.types.map(t => [t.id, t.name]), f.type)}</select></label>
  <label>Valida dal<input type="date" id="s-start" value="${f.start}"></label></div>
  <p class="tot" id="s-sum">${sellSum()}</p><p id="serr" class="err" role="alert"></p>
  <div class="row"><button class="main" data-a="sell-ok" ${f.person && !sellLong(f.person) ? 'disabled' : ''}>${f.person && sellAsks(f.person) ? 'Avanti' : 'Registra vendita e incasso'}</button>${close}</div>`;
  }
  if (D.k === 'enrol') {
    const { act: a, f } = D, ok = f.person && !enrolNo() ? '' : 'disabled';
    return `<h2 id="dt">Nuova iscrizione</h2><p>${esc(a.name)}${a.start ? ', ' + actWhen(a) : ''}</p>
  <div class="combo buyer"><label for="e-name">Persona</label><div class="addp"><button type="button" data-a="quick" aria-label="Aggiungi una persona in anagrafica" title="Aggiungi una persona in anagrafica">+</button><input id="e-name" maxlength="130" autocomplete="off" spellcheck="false" value="${esc(f.name)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-describedby="e-who" placeholder="Cerca in anagrafica"></div><div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div></div><p id="e-who" class="mut small">${enrolWho()}</p>
  <p class="tot"><b>${actFee(a.price)}</b></p><div id="e-credit">${enrolCredit()}</div><p id="eerr" class="err" role="alert"></p>
  <div class="row">${a.price ? `<button class="main enrol-ok" id="e-pay" data-a="enrol-ok" data-v="1" ${ok}>Iscrivi e incassa ${eur(a.price)}</button><button class="enrol-ok" id="e-later" data-a="enrol-ok" data-v="" ${ok}>Iscrivi, paga dopo</button>` : `<button class="main enrol-ok" id="e-pay" data-a="enrol-ok" data-v="" ${ok}>Iscrivi</button>`}${close}</div>`;
  }
  if (D.k === 'edel') { const e = D.e; return `<h2 id="dt">Annullare l’iscrizione?</h2><p style="margin:10px 0 16px">${esc(e.who || 'Persona eliminata')}, ${esc(S.act.name)}.<br>${[e.credit && (e.person ? `${eur(e.credit)} tornano sul conto crediti.` : `${eur(e.credit)} di credito vanno persi, perché la persona è stata eliminata.`), e.paid > e.credit && `Vanno restituiti ${eur(e.paid - e.credit)}, che vengono tolti dagli incassi di oggi.`, e.paid > e.credit && e.doc && 'Va annullato anche lo scontrino, dalla pagina Scontrini.', !e.paid && 'Non c’è nulla da restituire.'].filter(Boolean).join(' ')}</p><div class="row"><button class="main" data-a="enrol-del-ok">Annulla l’iscrizione</button><button data-a="x">Tieni l’iscrizione</button></div>`; }
  if (D.k === 'activity') {
    const t = D.t;
    return `<h2 id="dt">${t.id ? esc(D.title) : 'Nuova attività'}</h2><div class="f">
  <label class="w">Nome<input id="y-name" maxlength="60" autocomplete="off" placeholder="Per esempio: Torneo sociale di doppio" value="${esc(t.name)}"></label>
  <label>Dal (facoltativo)<input id="y-start" type="date" value="${t.start ?? ''}"></label><label>Al (facoltativo)<input id="y-end" type="date" value="${t.end ?? ''}"></label>
  <label>Costo a persona €<input id="y-price" type="number" min="0" step="0.01" inputmode="decimal" value="${t.price}"></label>
  <label>Chi si può iscrivere<select id="y-members">${opts([['true', 'Solo i soci'], ['false', 'Tutti']], t.members)}</select></label>
  ${t.id ? `<label class="w">Iscrizioni<select id="y-active">${opts([['true', 'Aperte'], ['false', 'Chiuse']], t.active)}</select></label>` : ''}</div>
  <p class="mut small" style="margin-bottom:12px">Con il costo a 0 l’iscrizione è gratuita. Dopo l’ultimo giorno le iscrizioni si chiudono da sole.</p>
  <p id="yerr" class="err" role="alert"></p><div class="row"><button class="main" data-a="act-save">Salva</button>${close}${t.id && !t.n ? `<button class="danger" data-a="act-del">${D.sure ? 'Sì, elimina' : 'Elimina'}</button>` : ''}</div>`;
  }
  if (D.k === 'mdel') { const m = D.m; return `<h2 id="dt">Annullare la tessera?</h2><p style="margin:10px 0 16px">${esc(m.who || 'Persona eliminata')}, ${esc(m.name)}, dal ${itD(m.start)} al ${itD(m.end)}.<br>${m.price ? `Vanno restituiti ${eur(m.price)}, che vengono tolti dagli incassi di oggi.` : 'Non c’è nulla da restituire.'}</p><div class="row"><button class="main" data-a="card-del-ok">Annulla la tessera</button><button data-a="x">Tieni la tessera</button></div>`; }
  if (D.k === 'ctype') {
    const t = D.t;
    return `<h2 id="dt">${t.id ? esc(D.title) : 'Nuovo tipo di tessera'}</h2><div class="f">
  <label class="w">Nome<input id="t-name" maxlength="40" autocomplete="off" placeholder="Per esempio: Socio adulto" value="${esc(t.name)}"></label>
  <label>Costo €<input id="t-price" type="number" min="0" step="0.01" inputmode="decimal" value="${t.price}"></label>
  <label>Scadenza, uguale per tutti<input id="t-expires" type="date" min="${today()}" value="${t.expires}"></label>
  ${t.id ? `<label class="w">In vendita<select id="t-active">${opts([['true', 'Sì'], ['false', 'No, le tessere già vendute restano valide']], t.active)}</select></label>` : ''}</div>
  <p id="terr" class="err" role="alert"></p><div class="row"><button class="main" data-a="type-save">Salva</button>${close}</div>`;
  }
  if (D.k === 'coach') {
    const t = D.t;
    return `<h2 id="dt">${t.id ? esc(D.title) : 'Nuovo maestro'}</h2><div class="f">
  <label>Cognome<input id="k-surname" maxlength="60" autocomplete="off" autocapitalize="words" value="${esc(t.surname)}"></label><label>Nome<input id="k-name" maxlength="60" autocomplete="off" autocapitalize="words" value="${esc(t.name)}"></label></div>
  <h3 id="k-sp">Discipline</h3><div class="chips" role="group" aria-labelledby="k-sp">${sportOpts(...t.sports).map(([k, n]) => `<button id="k-${k}" data-a="coach-sport" data-v="${k}" ${on(t.sports.includes(k))}>${n}</button>`).join('')}</div>
  ${D.sure ? '<p class="mut" style="margin-bottom:10px">Non si potrà più scegliere per nuove lezioni. Quelle già prenotate restano con il suo nome.</p>' : ''}<p id="kerr" class="err" role="alert"></p>
  <div class="row"><button class="main" data-a="coach-save">Salva</button>${close}${t.id ? `<button class="danger" data-a="coach-del">${D.sure ? 'Sì, elimina' : 'Elimina'}</button>` : ''}</div>`;
  }
  if (D.k === 'slot') {
    const t = D.t, times = (a, z, v) => opts(Array.from({ length: (z - a) / R.SLOT + 1 }, (_, i) => a + i * R.SLOT).map(m => [m, hm(m)]), v);
    return `<h2 id="dt">${t.id ? 'Turni fissi, ' + esc(D.title) : 'Nuova regola'}</h2>
  <label style="margin:16px 0">Sport<select id="n-sport">${opts(sportOpts(t.sport), t.sport)}</select></label>
  <h3 id="n-days">Giorni della settimana</h3><div class="chips week" role="group" aria-labelledby="n-days">${DAYS.map(([v, l]) => `<button id="n-day-${v}" data-a="slot-day" data-v="${v}" ${on(t.days.includes(v))} aria-label="${l}">${l.slice(0, 3)}</button>`).join('')}</div>
  <h3 id="n-turns">Turni</h3><div class="turnset" role="group" aria-labelledby="n-turns">${t.turns.map(([a, z], i) => `<div><label>Dalle<select id="n-from-${i}" data-turn="${i}" data-side="0">${times(0, 1440 - R.SLOT, a)}</select></label><label>Alle<select id="n-to-${i}" data-turn="${i}" data-side="1">${times(R.SLOT, 1440, z)}</select></label><button data-a="slot-less" data-i="${i}" aria-label="Togli il turno ${R.turnText([a, z])}" title="Togli il turno"${t.turns.length > 1 ? '' : ' disabled'}>${CROSS}</button></div>`).join('')}</div>
  <button id="n-more" data-a="slot-more" style="margin-bottom:14px">Aggiungi un turno</button>
  <p id="nerr" class="err" role="alert"></p><div class="row"><button class="main" data-a="slot-save">Salva</button>${close}${t.id ? `<button class="danger" data-a="slot-del">${D.sure ? 'Sì, elimina' : 'Elimina'}</button>` : ''}</div>`;
  }
  if (D.k === 'shut') {
    const t = D.t, times = (a, z, v) => opts(Array.from({ length: (z - a) / R.SLOT + 1 }, (_, i) => a + i * R.SLOT).concat(v < a || v > z ? v : []).map(m => [m, hm(m)]), v), lo = Math.min(C.open, C.wopen), hi = Math.max(C.close, C.wclose);
    if (D.hits) return `<h2 id="dt">Ci sono già prenotazioni</h2><p style="margin:10px 0">In questa chiusura ${D.hits.length === 1 ? 'cade 1 prenotazione' : `cadono ${D.hits.length} prenotazioni`}. Se confermi ${D.hits.length === 1 ? 'resta' : 'restano'} in calendario: poi vanno spostate o annullate a mano.</p>${hitList(D.hits)}
  <p id="oerr" class="err" role="alert"></p><div class="row"><button class="main" data-a="shut-save">Chiudi il circolo lo stesso</button><button data-a="shut-back">Indietro</button></div>`;
    return `<h2 id="dt">${t.id ? 'Chiusura, ' + esc(D.title) : 'Nuova chiusura'}</h2>
  <div class="f"><label>Primo giorno<input type="date" id="o-from" value="${t.from}"></label><label>Ultimo giorno<input type="date" id="o-to" min="${t.from}" value="${t.to}"></label></div>
  <div class="chips kinds" role="group" aria-label="Durata della chiusura"><button id="o-all" data-a="shut-part" data-v="all" ${on(!D.part)}>Tutto il giorno</button><button id="o-part" data-a="shut-part" data-v="part" ${on(D.part)}>Solo alcune ore</button></div>
  ${D.part ? `<div class="f"><label>Chiuso dalle<select id="o-start">${times(lo, hi - R.SLOT, t.start)}</select></label><label>Alle<select id="o-end">${times(lo + R.SLOT, hi, t.end)}</select></label></div>${t.to > t.from ? '<p class="mut small" style="margin-bottom:14px">Le stesse ore in ognuno di questi giorni.</p>' : ''}` : ''}
  <p id="oerr" class="err" role="alert"></p><div class="row"><button class="main" data-a="shut-save">Salva</button>${close}${t.id ? `<button class="danger" data-a="shut-del">${D.sure ? 'Sì, elimina' : 'Elimina'}</button>` : ''}</div>`;
  }
  if (D.k === 'hits') return `<h2 id="dt">Da spostare o annullare</h2><p style="margin:10px 0">Chiusura: ${esc(D.title)}. Scegli una prenotazione per aprire il calendario di quel giorno.</p>${hitList(D.hits, true)}<div class="row">${close}</div>`;
  if (D.k === 'temp') return `<h2 id="dt">Password provvisoria</h2><p style="margin:10px 0">Per ${esc(D.user.name)}, nome utente <b>${esc(D.user.login)}</b>:</p><p class="tot temp">${esc(D.temp)}</p><p class="mut" style="margin-bottom:14px">Comunicala adesso: non si potrà rivedere. Al primo accesso ne sceglierà una sua.</p><button class="main" data-a="x">Fatto</button>`;
  if (D.k === 'me') {
    const p = D.me, x = (k, l, o, c = '') => `<label${c && ` class="${c}"`}>${l}<input name="${k}" id="me-${k}" value="${esc(p[k])}" ${o} required></label>`;
    return `<h2 id="dt">I miei dati</h2>${likesBox()}<dl class="facts">${[['Nome', `${p.name} ${p.surname}`], ['Nascita', [p.birth && itD(p.birth), p.birth_place].filter(Boolean).join(', ')], ['Codice fiscale', p.cf], ['Email', p.email]].filter(([, v]) => v).map(([l, v]) => `<div><dt>${l}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl><p class="mut small">Per correggere questi dati chiedi alla segreteria.</p>
 <form data-f="me"><div class="f me-f">${x('phone', 'Telefono', 'type="tel" autocomplete="tel" maxlength="25"', 'w')}${x('address', 'Via e numero civico', 'autocomplete="street-address" maxlength="120"', 'w')}${x('city', 'Comune', 'autocomplete="address-level2" maxlength="80"', 'w')}${x('cap', 'CAP', 'autocomplete="postal-code" maxlength="12"')}${x('prov', 'Provincia (EE per l’estero)', 'autocomplete="address-level1" maxlength="2" autocapitalize="characters"')}</div>
 <p class="err" role="alert"></p><div class="row"><button class="main">Salva</button><button type="button" data-a="x">Chiudi</button></div></form>`;
  }
  if (D.k === 'pw') return `<h2 id="dt">Cambia password</h2>${pwForm()}`;
}
/** Gli sport che interessano al giocatore: si salvano appena toccati, anche se il resto della scheda è incompleto. */
const likesBox = () => `<fieldset class="likes" aria-describedby="likes-h"><legend>Sport che ti interessano</legend><p class="mut small" id="likes-h">Quando prenoti vedi solo i campi di questi sport. Se non scegli nulla li vedi tutti. La scelta si salva subito.</p>${picks(S.likes)}</fieldset>`;
async function saveLikes() {
  try { S.likes = (await post('/api/play/sports', { sports: picked(dlg) })).likes; draw(); toast('Salvato'); }
  catch (e) { for (const i of dlg.querySelectorAll('.picks input')) i.checked = S.likes.includes(i.value); throw e; }
}
/** La segreteria la apre da Configurazione, Accessi; il giocatore, che non ha l'ingranaggio, dalla barra in alto. */
const pwForm = () => `<form class="login" style="margin:16px 0 0;max-width:none" data-f="password"><input type="text" autocomplete="username" value="${esc(ME.login)}" hidden>
 <label>Password attuale<input type="password" id="p-cur" name="current" autocomplete="current-password" required></label>
 <label>Nuova password, almeno 10 caratteri<input type="password" id="p-new" name="next" autocomplete="new-password" minlength="10" required></label>
 <p class="err" role="alert"></p><div class="row"><button class="main">Salva la nuova password</button>${D ? '<button type="button" data-a="x">Chiudi</button>' : ''}</div></form>`;
const cur = () => S.b.find(b => String(b.id) === String(D.id));

/** Dati da inviare: per una lezione anche il maestro e chi la prende. */
const formBody = ({ old, ls, lp, coach, ...f }) => f.type === 'lezione' ? { ...f, coach, pl: ls.slice(0, lp).map(p => ({ p: p.person })) } : f;
/** Chiede al server se il campo è libero, anche fuori dal periodo già caricato. */
async function check() {
  const d = D, f = d.f, C = S.cfg, me = d.n = (d.n || 0) + 1;
  if (f.type === 'lezione') tidyLesson(f);
  // Finché il server risponde restano visibili gli importi di prima, salvo per chi è cambiato.
  const set = c => { d.chk = { dates: [], seats: d.chk.seats, ...c }; if (D === d) show(); };
  if (!f.date) return set({ err: 1, msg: 'Scegli il giorno.' });
  if (f.type === 'gioco' && f.dur < C.sp[f.sport].dur) f.dur = C.sp[f.sport].dur;
  const why = R.timeProblem(C, f); if (why) return set({ err: 1, msg: why });
  if (f.type === 'lezione' && !(f.lp && coachesFor(f).length)) return set({ msg: '' });
  set({ msg: 'Controllo se il campo è libero…' });
  let r; try { r = await post('/api/check', formBody(f)); } catch (e) { return d.n === me && set({ err: 1, msg: e.message }); }
  if (d.n !== me) return;
  if (r.cat) f.cat = r.cat;
  set(r.why ? { err: 1, msg: r.why, seats: r.seats } : { seats: r.seats, dates: [f.date], msg: 'Il campo è libero.' });
}

// ---------- prenotazioni continuative: prima la richiesta, poi l'elenco delle date da confermare ----------
const DAYS = [[1, 'lunedì'], [2, 'martedì'], [3, 'mercoledì'], [4, 'giovedì'], [5, 'venerdì'], [6, 'sabato'], [0, 'domenica']];
function openSeries() {
  D = { k: 'series', list: [], sel: -1, err: '', rows: null, f: { type: 'gioco', courts: [], days: [], from: U.date < today() ? today() : U.date, to: '', start: 1080, end: 1170, sport: 'tennis', np: 2, name: '', phone: '', person: null, title: '', card: null, rates: {} } };
  show();
}
/** Campi scelti con più sport: ci si gioca a uno solo, uguale per tutti (f.sport). */
const multis = f => R.isPlay(f.type) ? courts().filter(c => c.sp[1] && f.courts.includes(c.id)) : [];
/** Se sui campi multisport si gioca a uno sport senza singolo e doppio, una prenotazione normale non può comprendere i campi solo da tennis: così la scelta si chiede solo per il tennis. */
const fits = (f, c) => !multis(f).length || (c.sp[1] ? c.sp.includes(f.sport) : f.type !== 'gioco' || !!SPORTS[f.sport].dbl || !SPORTS[c.sp[0]].dbl);
/** Dopo ogni scelta: senza campi multisport lo sport torna quello di partenza, e i campi non adatti si tolgono. */
function tidySeries() {
  const f = D.f, ms = multis(f); if (!ms.some(c => c.sp.includes(f.sport))) f.sport = ms[0]?.sp[0] ?? 'tennis';
  f.courts = f.courts.filter(id => fits(f, court(id)));
}
/** Sport di una prenotazione normale sui campi scelti, con quante quote: ognuno ha la sua tariffa. */
const seriesSports = f => f.type !== 'gioco' ? [] : [...new Set(courts().filter(c => f.courts.includes(c.id)).map(c => c.sp[1] ? f.sport : c.sp[0]))].map(sport => ({ sport, np: SPORTS[sport].dbl ? f.np : SPORTS[sport].pl[0] }));
/** Tariffa base in centesimi, luci escluse, con la categoria che chi prenota ha il primo giorno. */
const seriesCat = f => f.card && f.card >= (f.from || today()) ? 'socio' : 'esterno';
const baseRate = (f, { sport, np }) => R.fee(S.cfg, sport, seriesCat(f), f.start, Math.max(0, f.end - f.start), np);
const inCents = v => Math.round(+v * 100);
/** Tariffe cambiate a mano: solo queste si inviano, le altre le calcola il server giorno per giorno. */
const ownRates = f => Object.fromEntries(seriesSports(f).filter(x => f.rates[x.sport] && inCents(f.rates[x.sport]) !== baseRate(f, x)).map(x => [x.sport, inCents(f.rates[x.sport])]));
/** Una casella per sport, già compilata con la tariffa base finché non si scrive altro. */
function vSeriesRates() {
  const f = D.f, xs = seriesSports(f), own = ownRates(f); if (!xs.length) return '';
  return `<div class="sfees">${xs.map(x => { const { sport, np } = x, b = baseRate(f, x); return `<label>Tariffa ${SPORTS[sport].n.toLowerCase()}${SPORTS[sport].dbl ? ' ' + R.formatName(np).toLowerCase() : ''} €<input id="g-rate-${sport}" data-rate="${sport}" type="number" min="0" max="10000" step="0.01" inputmode="decimal" autocomplete="off" aria-describedby="g-rate-t" value="${esc(f.rates[sport] || b / 100)}"><small class="mut">${sport in own ? 'Base: ' + eur(b) : 'Tariffa base'}</small></label>`; }).join('')}</div>
  <p id="g-rate-t" class="mut small">Per ogni prenotazione, ${seriesCat(f) === 'socio' ? 'da socio' : 'da frequentatore'}. Puoi cambiarla. Le luci, se servono, si aggiungono a parte.${seriesCat(f) === 'socio' && f.to > f.card ? ` La tessera scade il ${itD(f.card)}: dopo, la base è quella da frequentatore.` : ''}</p>`;
}
const showRates = () => { const el = $('#g-rates'); if (el) el.innerHTML = vSeriesRates(); };
function vSeries() {
  const C = S.cfg, f = D.f, g = f.type === 'gioco', cs = courts().filter(c => f.courts.includes(c.id)), ms = multis(f), dual = ms.length > 0;
  const dbl = g && cs.some(c => SPORTS[c.sp[1] ? f.sport : c.sp[0]].dbl), lo = Math.min(C.open, C.wopen), hi = Math.max(C.close, C.wclose);
  const times = (a, z, v) => opts([...new Set([...Array((z - a) / R.SLOT + 1).keys()].map(i => a + i * R.SLOT).concat(v))].sort((x, y) => x - y).map(t => [t, hm(t)]), v);
  return `<h2 id="dt">Prenotazioni continuative</h2>
  <div class="chips kinds" role="group" aria-label="Categoria">${Object.entries(R.SERIES).map(([k, l]) => `<button id="g-type-${k}" data-a="g-type" data-v="${k}" ${on(f.type === k)}>${l}</button>`).join('')}</div>
  <h3 id="g-courts">Campi</h3><div class="chips many" role="group" aria-labelledby="g-courts">${courts().map(c => `<button id="g-court-${c.id}" data-a="g-court" data-v="${c.id}" ${on(f.courts.includes(c.id))}${fits(f, c) ? '' : ' disabled title="Non adatto allo sport scelto"'}>${cn(c.id)}</button>`).join('')}<button class="link" id="g-court-all" data-a="g-court" data-v="all">${cs.length === courts().filter(c => fits(f, c)).length ? 'Nessuno' : 'Tutti'}</button></div>
  <h3 id="g-days">Giorni della settimana</h3><div class="chips week" role="group" aria-labelledby="g-days">${DAYS.map(([v, l]) => `<button id="g-day-${v}" data-a="g-day" data-v="${v}" ${on(f.days.includes(v))} aria-label="${l}">${l.slice(0, 3)}</button>`).join('')}</div>
  <div class="f"><label>Dal<input type="date" id="g-from" min="${today()}" value="${f.from}"></label><label>Al<input type="date" id="g-to" min="${f.from || today()}" value="${f.to}"></label>
  <label>Dalle ore<select id="g-start">${times(lo, hi - R.SLOT, f.start)}</select></label><label>Alle ore<select id="g-end">${times(lo + R.SLOT, hi, f.end)}</select></label>
  ${dual ? `<label>Sport nei campi multisport<select id="g-sport">${opts(ms[0].sp.filter(s => ms.every(c => c.sp.includes(s))).map(s => [s, SPORTS[s].n]), f.sport)}</select></label>` : ''}${dbl ? `<label>Singolo o doppio<select id="g-np">${opts(formats('tennis'), f.np)}</select></label>` : ''}
  ${g ? `<div class="w combo"><label for="g-name">Chi prenota</label><div class="addp"><button type="button" id="g-add" data-a="quick" aria-label="Aggiungi una persona in anagrafica" title="Aggiungi una persona in anagrafica">+</button><input id="g-name" maxlength="130" autocomplete="off" spellcheck="false" value="${esc(f.name)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" aria-describedby="g-who" placeholder="Cerca in anagrafica"></div><div id="p-list" role="listbox" aria-label="Persone trovate" hidden></div><p id="g-who" class="mut small">${whoText(f)}</p></div><div class="w" id="g-rates">${vSeriesRates()}</div>`
    : `<label class="w">Nome sul tabellone<input id="g-title" maxlength="60" autocomplete="off" placeholder="Per esempio: ${f.type === 'corso' ? 'Scuola tennis' : 'Rifacimento del fondo'}" value="${esc(f.title)}"></label>`}</div>
  <p id="gerr" class="err" role="alert">${esc(D.err)}</p><div class="row"><button class="main" data-a="g-check">Controlla le date</button>${close}</div>`;
}
function vSeriesList() {
  const f = D.f, rows = D.rows, free = rows.filter(r => !r.why), no = rows.length - free.length, sum = free.reduce((s, r) => s + r.price, 0), full = free.reduce((s, r) => s + r.full, 0), year = rows[0].date.slice(0, 4) !== rows.at(-1).date.slice(0, 4);
  const days = DAYS.filter(([v]) => f.days.includes(v)).map(([, l]) => l).join(', ');
  return `<h2 id="dt">Controlla e conferma</h2><p>${R.SERIES[f.type] === 'Normale' ? '' : R.SERIES[f.type] + ': '}<b>${esc(f.type === 'gioco' ? f.name : f.title.trim())}</b><br>${days[0].toUpperCase() + days.slice(1)}, ${hm(f.start)}-${hm(f.end)}</p>
  <p class="tot" style="margin-top:12px"><b>${free.length === 1 ? '1 prenotazione' : free.length + ' prenotazioni'}</b>${full || sum ? `, ${eur(sum)} in tutto` : ''}${full !== sum ? `<br>Con la tariffa base: ${eur(full)}` : ''}${no ? `<br><span class="err">${no === 1 ? '1 non disponibile, non verrà prenotata' : no + ' non disponibili, non verranno prenotate'}</span>` : ''}</p>
  <ul class="dates" tabindex="0" aria-label="Date">${rows.map((r, i) => `<li${r.why ? ' class="no"' : ''}><b>${rows[i - 1]?.date === r.date ? '' : fmt(r.date, { weekday: 'short', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) })}</b><span>${cn(r.court)}</span><span>${r.why ? 'Non disponibile<small>' + esc(r.why) + '</small>' : 'Disponibile' + (r.price || r.full ? ', ' + eur(r.price) : '')}</span></li>`).join('')}</ul>
  <p id="gerr" class="err" role="alert">${esc(D.err)}</p><div class="row"><button class="main" data-a="g-ok" ${free.length ? '' : 'disabled'}>Conferma</button><button data-a="g-back">Indietro</button></div>`;
}
/** Dati da inviare: solo quelli che servono alla categoria scelta. */
const seriesForm = () => { const { name, phone, card, ...f } = D.f; return { ...f, rates: ownRates(D.f) }; };
function openForm(o) {
  const c = court(o.court) ?? courts()[0], sp = o.sport || (c.sp.includes(U.filter) ? U.filter : c.sp[0]);
  D = { k: 'form', list: [], sel: -1, chk: { dates: [], msg: '' }, f: { type: 'gioco', court: c.id, sport: sp, date: U.date, start: 1080, dur: S.cfg.sp[sp].dur, cat: 'esterno', name: '', phone: '', person: null, np: SPORTS[sp].pl[0], coach: null, lp: 1, ls: Array.from({ length: R.LESSON_MAX }, (_, i) => ({ person: o.old?.pl[i]?.p ?? null, name: o.old?.pl[i]?.n ?? '', phone: '' })), ...o } };
  return check();
}

// ---------- disegno ----------
const caret = el => { try { return el && el.selectionStart !== null ? [el.selectionStart, el.selectionEnd] : null; } catch { return null; } };
function refocus(root, id, sel) { const el = id && root.querySelector('#' + CSS.escape(id)); if (!el) return; el.focus({ preventScroll: true }); if (sel) try { el.setSelectionRange(...sel); } catch { /* caselle senza cursore */ } }
function draw() {
  const a = document.activeElement, f = a?.id, sel = caret(a); // prima di ridisegnare anche l'intestazione
  // Dopo l'accesso, accanto al logo c'è il nome del circolo. Dove lo spazio è poco il logo si riduce alla sua icona.
  // Il giocatore lo vede dopo averlo scelto, e lo preme per cambiarlo.
  const club = ME && (staff() || inClub()) && S.cfg?.name;
  document.title = club ? `${club} - TheClub` : 'TheClub';
  $('#club').innerHTML = club ? `<picture><source media="(max-width:1200px)" srcset="/icon.svg"><img src="/logo.svg" alt="TheClub"></picture>${staff() ? `<span>${esc(club)}</span>` : `<button id="club-change" data-a="clubs" aria-label="${esc(club)}, cambia circolo" title="Cambia circolo">${esc(club)}</button>`}` : '<img src="/logo.svg" alt="TheClub">';
  $('#nav').innerHTML = ME ? nav() : '';
  $('#who').innerHTML = ME ? staff() ? `<span>${esc(ME.name)}</span><span class="row">${us() ? '<a class="btn" href="/">Torna a TheClub</a>' : ''}<button data-a="logout">Esci</button></span>`
    : `<details class="me"${$('#who details')?.open ? ' open' : ''}><summary id="me-menu" aria-label="Menu di ${esc(ME.name)}">${ico('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>')}<span>${esc(ME.name)}</span></summary><div><p class="nm2">${esc(ME.name)}</p><button data-a="me">I miei dati</button><button data-a="pw">Cambia password</button><button data-a="logout">Esci</button></div></details>` : '';
  const cal = $('#cal'), pos = cal && [cal.scrollLeft, cal.scrollTop], days = $('.days')?.scrollLeft;
  app.innerHTML = staff() ? vSeg() : inClub() ? vPlay() : vClubs();
  const c2 = $('#cal'); if (c2) { if (pos) c2.scrollTo(...pos); else c2.scrollTop = Math.max(0, px(Math.min(R.clock().min, 1020) - R.hours(S.cfg, U.date).open - 60)); }
  if (days && $('.days')) $('.days').scrollLeft = days;
  if (!dlg.open) refocus(document, f, sel);
}
function show() {
  const a = document.activeElement, f = a?.id, sel = caret(a), open = !!dlg.querySelector('details[open]'), h = vDlg();
  if (!h) return hide();
  dlg.innerHTML = h; if (!dlg.open) dlg.showModal();
  if (open) dlg.querySelector('details')?.setAttribute('open', '');
  refocus(dlg, f, sel);
  if (D.list?.length) showList();
}
function hide() { D = null; if (dlg.open) dlg.close(); }
/** op si può annullare, pdf è l'indirizzo di una stampa da aprire. */
let tt; function toast(m, op, pdf, label = 'Ricevuta PDF') { undoOp = op || null; const t = $('#toast'); t.innerHTML = `<span>${esc(m)}</span>${op ? '<button data-a="undo">Ripristina</button>' : ''}${pdf ? `<a href="${pdf}" target="_blank" rel="noopener">${label}</a>` : ''}`; t.hidden = false; if (t.showPopover) { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; undoOp = null; }, op || pdf ? 9000 : 5000); }

// ---------- azioni ----------
/** Mette al suo posto la prenotazione aggiornata dal server e ridisegna. */
function put(b) { S.b = S.b.map(x => x.id === b.id ? b : x); show(); draw(); }
const at = b => `/api/bookings/${b.id}`;
const goto = async d => { U.date = d; if (S.from <= d && add(d, 6) <= S.to) draw(); await refresh(); };
const ACT = {
  async tab(e) { if (D) hide(); U.tab = e.v; U.act = U.course = 0; U.menu = e.v === 'conf'; U.conf = conf() || U.conf; if (['people', 'cards', 'acts', 'courses', 'shop', 'credit', 'docs'].includes(U.tab) || ['bal', 'users', 'cards', 'acts', 'co', 'lic', 'art', 'courses'].includes(conf())) await load(); draw(); if (e.v === 'shop') await ACT.till(); if (e.v === 'credit') openTop(); },
  async conf(e) { U.conf = e.v; U.menu = false; badCo = {}; if (['bal', 'shut', 'users', 'cards', 'acts', 'co', 'lic', 'art', 'courses'].includes(conf())) await load(); draw(); scrollTo(0, 0); $('#conf-back')?.focus({ preventScroll: true }); },
  'conf-menu'() { U.menu = true; draw(); scrollTo(0, 0); $('#sec-' + conf()).focus({ preventScroll: true }); },
  filter(e) { U.filter = e.v; draw(); const k = $('#cal'); k.scrollLeft = 0; if (e.v === 'tutti') k.focus({ preventScroll: true }); }, range(e) { U.range = +e.v; draw(); }, all() { U.all = !U.all; draw(); },
  go: e => goto(+e.v ? add(U.date, +e.v) : today()),
  new() { return openForm({ court: courts().find(c => U.filter === 'tutti' || c.sp.includes(U.filter)).id }); },
  slot: e => openForm({ court: e.c, start: +e.t }), open(e) { D = { k: 'det', id: e.id, list: [], sel: -1, at: 0, f: { name: '' } }; show(); }, x() { hide(); },
  async save() {
    const f = D.f, g = f.type === 'gioco';
    if (f.type === 'lezione') {
      const i = f.ls.slice(0, f.lp).findIndex(p => !p.person && p.name.trim()), stop = (m, id) => { const p = $('#ferr'); p.className = 'err'; p.textContent = m; $(id).focus(); };
      if (!f.coach) return stop('Scegli il maestro.', '#f-coach');
      if (i >= 0) return stop('Scegli l’allievo dall’elenco, oppure svuota la casella. Chi non c’è si inserisce con il +.', '#l-' + i);
    } else if (!f.name.trim()) { const p = $('#ferr'); p.className = 'err'; p.textContent = g ? 'Scrivi il nome di chi prenota.' : 'Scrivi una descrizione.'; $('#f-name').focus(); return; }
    let r; try { r = await post(f.id ? at(f) : '/api/bookings', { ...formBody(f), dates: D.chk.dates }); }
    catch (e) { if (D?.f === f) { D.chk = { dates: e.status ? [] : D.chk.dates, err: 1, msg: e.message }; show(); } if (e.status === 409) load().catch(() => {}); return; }
    U.date = f.id ? r.b.date : r.b[0].date; hide(); await refresh();
    const old = f.old?.price;
    toast(f.id ? (r.moved ? 'Prenotazione spostata.' : 'Prenotazione aggiornata.') + (r.b.price !== old ? ` Il prezzo passa da ${eur(old)} a ${eur(r.b.price)}.` : '') : r.b.length > 1 ? `Prenotate ${r.b.length} date` : g || f.type !== 'lezione' ? 'Prenotazione inserita.' : 'Lezione prenotata' + (r.b[0].price ? `, ${eur(r.b[0].price)} da pagare.` : '. Per aggiungere gli allievi aprila dal calendario.'), r.op);
  },
  series() { if (U.tab !== 'cal') { U.tab = 'cal'; draw(); } openSeries(); },
  'g-type'(e) { D.f.type = e.v; D.err = ''; D.list = []; tidySeries(); show(); },
  'g-court'(e) { const f = D.f, a = f.courts, all = courts().filter(c => fits(f, c)); f.courts = e.v === 'all' ? (a.length === all.length ? [] : all.map(c => c.id)) : a.includes(e.v) ? a.filter(x => x !== e.v) : [...a, e.v]; tidySeries(); show(); },
  'g-day'(e) { const f = D.f, v = +e.v; f.days = f.days.includes(v) ? f.days.filter(x => x !== v) : [...f.days, v]; show(); },
  async 'g-check'() {
    const d = D, f = d.f, fail = (m, id) => { d.err = m; if (D === d) { show(); if (id) $(id).focus(); } };
    if (!f.courts.length) return fail('Scegli almeno un campo.', '#g-court-' + courts()[0].id);
    if (!f.days.length) return fail('Scegli almeno un giorno della settimana.', '#g-day-1');
    if (!f.from) return fail('Scegli la data di inizio.', '#g-from');
    if (!f.to) return fail('Scegli la data di fine.', '#g-to');
    if (f.end <= f.start) return fail('L’ora di fine deve essere dopo quella di inizio.', '#g-end');
    if (f.type === 'gioco' ? !f.person : !f.title.trim()) return f.type === 'gioco' ? fail('Scegli dall’elenco chi prenota. Se non c’è, inseriscilo con il +.', '#g-name') : fail('Scrivi il nome da mostrare sul tabellone.', '#g-title');
    const wrong = [...document.querySelectorAll('[data-rate]')].find(x => !x.checkValidity());
    if (wrong) return fail('Scrivi la tariffa in euro, da 0 a 10.000.', '#' + wrong.id);
    try { const r = await post('/api/series/check', seriesForm()); d.err = ''; Object.assign(d, r); if (D === d) { show(); dlg.scrollTop = 0; } } catch (e) { fail(e.message); }
  },
  'g-back'() { D.rows = null; D.err = ''; show(); },
  async 'g-ok'() {
    const d = D;
    let r; try { r = await post('/api/series', { ...seriesForm(), sig: d.sig }); }
    catch (e) {
      d.err = e.message;
      // Qualcuno ha prenotato nel frattempo: si mostra l'elenco di adesso, da confermare di nuovo.
      if (e.status === 409) try { Object.assign(d, await post('/api/series/check', seriesForm())); } catch (x) { d.rows = null; d.err = x.message; }
      if (D === d) show(); else throw e;
      return;
    }
    if (D === d) hide();
    U.filter = 'tutti'; await goto(r.date); toast(r.n === 1 ? 'Inserita 1 prenotazione.' : `Inserite ${r.n} prenotazioni.`);
  },
  edit() { const b = cur(); return openForm({ id: b.id, rev: b.rev, old: b, type: b.type, court: b.court, sport: b.sport, date: b.date, start: b.start, dur: b.dur, cat: b.cat, name: b.type === 'lezione' && b.coach && !b.person ? '' : b.name, phone: b.phone, person: b.person, np: b.type === 'gioco' ? b.pl.length : SPORTS[b.sport].pl[0], ...(b.type === 'lezione' && b.pl.length ? { coach: b.coach, lp: b.pl.length } : {}) }); },
  /** i = posto, o 'all'. v = cash, credit, oppure off per togliere il pagamento o rendere ciò che è di troppo. */
  async pay(e) {
    const old = cur(), all = e.i === 'all', cr = b => b.pl.reduce((s, p) => s + (p.cr ?? 0), 0);
    const r = await post(at(old) + '/pay', { rev: old.rev, ...(all ? { all } : { i: +e.i, paid: e.v !== 'off' || old.pl[e.i].paid > shares(old)[e.i] }), credit: e.v === 'credit' }), n = cr(r.b) - cr(old);
    Object.assign(S.purse, r.purse); put(r.b); $(`#pay-${e.i}, #cash-${e.i}`)?.focus(); const d = D;
    if (n > 0) toast(`${eur(n)} pagati con il conto crediti.${due(r.b) ? ` Restano da pagare ${eur(due(r.b))}.` : ''}`);
    if (n < 0) toast(r.lost ? `${eur(r.lost)} di credito non tornano a nessuno: la persona è stata eliminata.` : `${eur(-n)} restituiti sul conto crediti.`);
    await refresh(); if (D && D === d) show(); // ora si sa se serve lo scontrino
  },
  async lesson() { const b = cur(); put((await post(at(b) + '/lesson-paid', { rev: b.rev, paid: !b.paid })).b); await refresh(); },
  async light() {
    const old = cur(), { b } = await post(at(old) + '/light', { rev: old.rev, on: !old.light });
    put(b); await refresh();
    toast(`Luce ${b.light ? 'aggiunta' : 'tolta'}: il totale passa da ${eur(old.price)} a ${eur(b.price)}.`);
  },
  async shop(e) { const back = D, { articles } = await get('/api/articles'); if (D !== back) return; D = { k: 'shop', back, id: back.id, i: +e.i, arts: articles, n: {}, list: [], sel: -1 }; show(); if (matchMedia('(pointer:fine)').matches) $('#a-find')?.focus(); },
  'shop-back'() { const { back, i } = D; D = back; show(); $('#shop-' + i)?.focus(); },
  qty(e) {
    const top = $('.shop').scrollTop;
    D.n[e.id] = Math.max(0, Math.min(99, D.n[e.id] + +e.v)); show();
    $('.shop').scrollTop = top; if (!D.n[e.id]) $('#a-find').focus();
  },
  async 'shop-ok'() {
    const d = D, old = cur(), items = d.arts.filter(a => d.n[a.id]).map(a => ({ id: a.id, q: d.n[a.id], price: a.price })), sum = eur(shopSum());
    let b; try { ({ b } = await post(at(old) + '/sell', { rev: old.rev, i: d.i, items })); }
    catch (e) {
      // Prezzi o prenotazione cambiati nel frattempo: si mostrano quelli di adesso, con le scelte già fatte.
      if (e.status === 409) { const r = await get('/api/articles').catch(() => null); await load().catch(() => {}); if (D === d) { if (r) d.arts = r.articles; show(); } draw(); }
      if (D !== d || !$('#aerr')) throw e;
      $('#aerr').textContent = e.message; return;
    }
    if (D === d) D = d.back;
    S.b = S.b.map(x => x.id === b.id ? b : x); if (D) show(); draw(); $('#shop-' + d.i)?.focus(); await refresh();
    toast(`${sum} sul conto di ${R.playerName(b, d.i)}.`);
  },
  async till() { const { articles } = await get('/api/articles'); if (U.tab !== 'shop' || D) return; D = { k: 'till', at: 'art', arts: articles, n: {}, list: [], sel: -1, f: { person: null, name: '', phone: '' } }; show(); if (matchMedia('(pointer:fine)').matches) $('#a-find')?.focus(); },
  'till-how'(e) { D.credit = e.v === '1'; show(); },
  async 'till-ok'() {
    const d = D, f = d.f; $('#aerr').textContent = '';
    if (!f.person && f.name.trim()) { $('#aerr').textContent = 'Scegli la persona dall’elenco, oppure svuota la casella.'; $('#b-name').focus(); return; }
    const q = { person: f.person?.id ?? null, items: d.arts.filter(a => d.n[a.id]).map(a => ({ id: a.id, q: d.n[a.id], price: a.price })), credit: tillUse() }, sig = JSON.stringify(q);
    if (d.sig !== sig) { d.sig = sig; d.key = crypto.randomUUID(); } // riprovando la stessa vendita non se ne registra un'altra
    let r; try { r = await post('/api/sales', { ...q, key: d.key }); }
    catch (e) {
      // Prezzi o credito cambiati nel frattempo: si mostrano quelli di adesso, con le scelte già fatte.
      if (e.status === 409) {
        const [a, p] = await Promise.all([get('/api/articles'), f.person && get('/api/people/' + f.person.id)].map(x => Promise.resolve(x).catch(() => null)));
        if (D === d) { if (a) d.arts = a.articles; if (p) f.person = p.person; show(); }
      }
      if (D !== d || !$('#aerr')) throw e;
      $('#aerr').textContent = e.message; return;
    }
    const { total, credit, company, todo } = r.sale;
    if (D === d) { if (todo > 0) paidDlg('sale', r.sale.id, todo, 'Venduto'); else hide(); }
    toast('Venduto: ' + [credit && `${eur(credit)} dal conto crediti`, total > credit && `incassati ${eur(total - credit)}, ${firm(company)}`].filter(Boolean).join(', ') + '.');
    await refresh(); if (!D) $('#till')?.focus();
  },
  /** Prima di stampare chiede contanti o carta. k = booking, sale, enrol o credit. Per una prenotazione i = posto, o 'all' per uno scontrino solo. */
  print(e) {
    if (!samePrinter()) throw new Error('L’indirizzo del registratore è cambiato: ricarica la pagina e riprova.');
    const b = e.k === 'booking' && !e.id ? cur() : null, xs = b ? docTodo(b, e.i === 'all' ? 'all' : +e.i) : [];
    const q = e.k === 'booking' ? { booking: b?.id ?? +e.id, seats: b ? xs.map(t => t.i) : [+e.i], total: b ? xs.reduce((s, t) => s + t.n, 0) : +e.n } : { [e.k]: +e.id, total: +e.n };
    D = { k: 'ask', q, back: D }; show();
  },
  'print-no'() { D = D.back; if (D) show(); else hide(); },
  async 'print-ok'(e) {
    const { q, back } = D; D = back; if (D) show(); else hide();
    toast('Invio al registratore…');
    await P.check(S.cfg.doc);
    let no; try { no = await deliver((await post('/api/receipts', { ...q, how: e.v })).receipt, 'stampa'); } finally { await refresh().catch(() => {}); if (D?.k === 'det') show(); }
    if (!no) return;
    if (D?.k === 'paid') hide();
    toast(`Scontrino ${no} stampato.`);
  },
  'slip-check'(e) { const r = S.slips.done.find(r => r.id === +e.id); D = { k: 'slip', r, st: r.st, back: null, f: { z: '', n: '', date: r.at.slice(0, 10) } }; show(); },
  async 'slip-yes'() {
    const { r, st, back } = D, v = k => $('#v-' + k).value;
    if (st === 'stampa') {
      if (![v('z'), v('n')].every(x => /^\d{1,4}$/.test(x) && +x > 0) || !R.isDate(v('date'))) { $('#verr').textContent = 'Scrivi numero e data come sono sullo scontrino.'; return; }
      try { await post(`/api/receipts/${r.id}/done`, { st, z: +v('z'), n: +v('n'), date: v('date') }); } catch (x) { if ($('#verr')) { $('#verr').textContent = x.message; return; } throw x; }
    } else await post(`/api/receipts/${r.id}/done`, { st });
    D = back; await refresh(); if (D) show(); else hide(); toast(st === 'stampa' ? 'Scontrino registrato.' : 'Scontrino annullato.');
  },
  async 'slip-no'() { const { r, st, back } = D; await post(`/api/receipts/${r.id}/fail`, { st }); D = back; await refresh(); if (D) show(); else hide(); toast(st === 'stampa' ? 'Lo scontrino resta da stampare.' : 'Lo scontrino resta valido.'); },
  'slip-void'(e) { D = { k: 'svoid', r: S.slips.done.find(r => r.id === +e.id) }; show(); },
  async 'slip-void-ok'() {
    const { r } = D;
    if (!samePrinter()) throw new Error('L’indirizzo del registratore è cambiato: ricarica la pagina e riprova.');
    await P.check(S.cfg.doc);
    try { await deliver((await post(`/api/receipts/${r.id}/void`)).receipt, 'annullo'); } finally { await refresh().catch(() => {}); }
  },
  /** Se l'indirizzo è appena cambiato la pagina si ricarica da sola e la prova riparte. */
  async 'doc-test'() {
    if (!samePrinter()) { try { sessionStorage.setItem('doc-test', '1'); } catch { /* si riprova a mano */ } return location.reload(); }
    const p = $('#doc-res'); p.className = 'mut'; p.textContent = 'Provo…';
    try { await P.check(S.cfg.doc); p.className = ''; p.textContent = 'Collegato: il registratore risponde.'; } catch (x) { p.className = 'err'; p.textContent = x.message; }
  },
  topup: () => openTop(),
  'topup-sell': () => openSell(D.f.person),
  async 'person-topup'() {
    if (JSON.stringify(D.p) !== D.was) { $('#perr').textContent = 'Prima salva le modifiche alla scheda.'; return; }
    openTop((await get('/api/people/' + D.p.id)).person);
  },
  /** I movimenti di questa persona, nella pagina del conto crediti. */
  async 'person-moves'() {
    if (JSON.stringify(D.p) !== D.was) { $('#perr').textContent = 'Prima salva le modifiche alla scheda.'; return; }
    U.credit = D.p.surname + ' ' + D.p.name; U.tab = 'credit'; hide(); await refresh();
  },
  cut(e) { D.amount = String(e.v / 100); $('#r-amount').value = D.amount; showTop(); },
  async 'topup-ok'() {
    const d = D, p = d.f.person, paid = topPaid(), q = { person: p.id, paid, bonus: R.creditBonus(S.cfg, paid) }, sig = JSON.stringify(q);
    if (d.sig !== sig) { d.sig = sig; d.key = crypto.randomUUID(); } // riprovando la stessa ricarica non se ne registra un'altra
    let r; try { r = await post('/api/credits', { ...q, key: d.key }); }
    catch (e) {
      // Sconto o tessera cambiati nel frattempo: si mostrano quelli di adesso.
      if (e.status === 409) { await load().catch(() => {}); const x = await get('/api/people/' + p.id).catch(() => null); if (D === d) { if (x) d.f.person = x.person; show(); } }
      if (D !== d || !$('#rerr')) throw e;
      $('#rerr').textContent = e.message; return;
    }
    if (D === d) hide();
    toast(`Incassati ${eur(r.credit.paid)}, ${firm(r.credit.company)}. Conto di ${d.f.name}: ${eur(r.balance)}.`);
    await refresh(); if (!D) $('#topup')?.focus();
  },
  adjust() {
    D = { k: 'adjust', list: [], sel: -1, sign: 1, amount: '', note: '', f: { person: null, name: '' } };
    show(); if (matchMedia('(pointer:fine)').matches) $('#j-name').focus();
  },
  'adj-sign'(e) { D.sign = +e.v; show(); },
  async 'adjust-ok'() {
    const d = D, p = d.f.person, q = { person: p.id, amount: d.sign * topPaid(), note: d.note.trim() }, sig = JSON.stringify(q);
    if (d.sig !== sig) { d.sig = sig; d.key = crypto.randomUUID(); } // riprovando la stessa rettifica non se ne registra un'altra
    let r; try { r = await post('/api/credits/adjust', { ...q, key: d.key }); }
    catch (e) {
      // Il credito è cambiato nel frattempo: si mostra quello di adesso.
      if (e.status === 409) { const x = await get('/api/people/' + p.id).catch(() => null); if (D === d && x) { d.f.person = x.person; show(); } }
      if (D !== d || !$('#jerr')) throw e;
      $('#jerr').textContent = e.message; return;
    }
    if (D === d) hide();
    toast(`${q.amount > 0 ? 'Aggiunti' : 'Tolti'} ${eur(Math.abs(q.amount))}. Conto di ${d.f.name}: ${eur(r.balance)}.`);
    await refresh(); if (!D) $('#adjust')?.focus();
  },
  async unsell(e) {
    const old = cur(), i = +e.i, k = +e.k, { b } = await post(at(old) + '/unsell', { rev: old.rev, i, k });
    put(b); await refresh(); toast(`Tolto dal conto di ${R.playerName(b, i)}: ${old.pl[i].art[k].n}.`);
  },
  async 'to-articles'() { hide(); U.tab = 'conf'; U.conf = 'art'; U.menu = false; await refresh(); },
  async 'to-acts'() { U.tab = 'conf'; U.conf = 'acts'; U.menu = false; await refresh(); },
  async act(e) { U.act = +e.id; await refresh(); scrollTo(0, 0); $('#acts-back')?.focus({ preventScroll: true }); },
  async 'acts-back'() { U.act = 0; await refresh(); },
  enrol: e => openEnrol(+e.id),
  'enrol-sell': () => openSell(D.f.person),
  /** v = 1 incassa subito, credit paga con il conto, vuoto si paga dopo. Dopo l'iscrizione si vede l'elenco degli iscritti. */
  async 'enrol-ok'(e) {
    const d = D, { act: a, f } = d, pay = !!e.v; $('#eerr').textContent = '';
    let r; try { r = await post('/api/enrolments', { activity: a.id, person: f.person.id, price: a.price, pay, credit: e.v === 'credit' }); }
    catch (x) {
      // Costo, iscrizioni o tessera cambiati nel frattempo: si mostrano quelli di adesso.
      if (x.status === 409) {
        const [y, p] = await Promise.all([get('/api/activities/' + a.id), get('/api/people/' + f.person.id)].map(q => q.catch(() => null)));
        if (D === d) { if (y) d.act = y.activity; if (p) f.person = p.person; show(); }
      }
      if (D !== d || !$('#eerr')) throw x;
      $('#eerr').textContent = x.message; return;
    }
    const { id, paid, credit, todo } = r.enrolment;
    if (D === d) { if (todo > 0) paidDlg('enrol', id, todo, 'Iscrizione registrata'); else hide(); }
    toast(`${f.name} è tra gli iscritti.` + (credit ? ` ${eur(credit)} pagati con il conto crediti.` : paid ? ` Incassati ${eur(paid)}.` : '') + (paid < a.price ? ` Restano da pagare ${eur(a.price - paid)}.` : ''));
    if (U.tab === 'acts') U.act = a.id;
    await refresh(); if (!D) $('#enrol-new')?.focus();
  },
  /** v = cash per incassare, credito per il conto, off per segnare la quota come non pagata. */
  async 'enrol-pay'(e) {
    const off = e.v === 'off', credit = e.v === 'credito', old = S.enrols.find(x => x.id === +e.id), { enrolment: x, lost } = await post(`/api/enrolments/${e.id}/pay`, { paid: !off, credit }), back = old.credit - lost, left = x.price - x.paid;
    await refresh(); $(`#ep-${off ? 'cash' : 'off'}-${e.id}`)?.focus();
    toast(off ? 'Quota segnata come non pagata.' + (back ? ` ${eur(back)} tornati sul conto crediti.` : '') + (lost ? ` ${eur(lost)} di credito non tornano a nessuno: la persona è stata eliminata.` : '')
      : credit ? `${eur(x.credit - old.credit)} pagati con il conto crediti.${left ? ` Restano da pagare ${eur(left)}.` : ''}` : `Incassati ${eur(x.paid - old.paid)}.`);
  },
  'enrol-del'(e) { D = { k: 'edel', e: S.enrols.find(x => x.id === +e.id) }; show(); },
  async 'enrol-del-ok'() { const { back, credit, lost } = await post(`/api/enrolments/${D.e.id}/cancel`); hide(); await refresh(); toast('Iscrizione annullata.' + (back ? ` Da restituire ${eur(back)}.` : '') + (credit > lost ? ` ${eur(credit)} tornati sul conto crediti.` : '')); },
  'act-new'() { D = { k: 'activity', t: { name: '', start: '', end: '', price: '', members: true, active: true } }; show(); },
  'act-edit'(e) { const a = S.acts.find(a => a.id === +e.id); D = { k: 'activity', title: a.name, t: { ...a, price: a.price / 100 } }; show(); },
  async 'act-save'() {
    const t = D.t, fail = (m, id) => { $('#yerr').textContent = m; if (id) $(id).focus(); };
    if (!t.name.trim()) return fail('Scrivi il nome dell’attività.', '#y-name');
    for (const k of ['start', 'end']) if ($('#y-' + k).validity.badInput) return fail('Completa la data, oppure svuotala.', '#y-' + k);
    if (t.end && !t.start) return fail('Scegli anche la data di inizio.', '#y-start');
    if (t.end && t.end < t.start) return fail('La data di fine deve essere dopo quella di inizio.', '#y-end');
    if (t.price === '' || !(+t.price >= 0 && +t.price <= 10000)) return fail('Scrivi il costo in euro, da 0 a 10.000.', '#y-price');
    try { await post('/api/activities' + (t.id ? '/' + t.id : ''), { name: t.name, start: t.start || null, end: t.end || null, price: Math.round(+t.price * 100), members: t.members, active: t.active }); }
    catch (e) { if (D?.t === t) return fail(e.message); throw e; }
    hide(); await refresh(); toast('Salvato');
  },
  async 'act-del'() {
    if (!D.sure) { D.sure = true; show(); return; }
    const d = D; try { await post(`/api/activities/${d.t.id}/delete`); } catch (e) { if (D === d && $('#yerr')) { $('#yerr').textContent = e.message; return; } throw e; }
    hide(); await refresh(); toast('Attività eliminata.');
  },
  async 'to-courses'() { U.tab = 'conf'; U.conf = 'courses'; U.menu = false; await refresh(); },
  async crs(e) { U.course = +e.id; await refresh(); scrollTo(0, 0); $('#crs-back')?.focus({ preventScroll: true }); },
  async 'crs-back'() { U.course = 0; await refresh(); },
  'crs-new': e => openPupil(+e.id),
  'crs-pick'(e) { D.f[e.k] = +e.v; tidyPupil(); show(); },
  /** v = 1 incassa ciò che scade oggi, credit paga con il conto, vuoto si paga dopo. */
  async 'crs-ok'(e) {
    const d = D, { c, l, f, rates } = d; $('#v-err').textContent = '';
    let r; try { r = await post('/api/course-enrolments', { course: c.id, person: f.person.id, len: l.i, start: l.start, freq: f.freq, n: f.n, rates, pay: !!e.v, credit: e.v === 'credit' }); }
    catch (x) {
      // Corso o tessera cambiati nel frattempo, o passata la mezzanotte: si mostrano quelli di adesso.
      if (x.status === 409) {
        const [y, p] = await Promise.all([get('/api/courses/' + c.id), get('/api/people/' + f.person.id)].map(q => q.catch(() => null)));
        if (D === d) { if (y) d.c = y.course; if (p) f.person = p.person; tidyPupil(); show(); }
      }
      if (D !== d || !$('#v-err')) throw x;
      $('#v-err').textContent = x.message; return;
    }
    const got = r.enrolment.rates.reduce((s, x) => s + x.paid, 0);
    if (D === d) hide();
    toast(`${f.name} è tra gli iscritti.` + (got ? e.v === 'credit' ? ` ${eur(got)} pagati con il conto crediti.` : ` Incassati ${eur(got)}.` : ''), null, receiptUrl(r.enrolment.id));
    if (U.tab === 'courses') U.course = c.id;
    await refresh(); if (!D) $('#crs-new')?.focus();
  },
  async 'crs-rates'(e) { const { enrolment } = await get('/api/course-enrolments/' + e.id); D = { k: 'rates', e: enrolment }; show(); },
  /** v = cash incassa, credit usa il conto, off segna la rata come non pagata. */
  async 'crs-pay'(e) {
    const d = D, r = await post(`/api/course-enrolments/${d.e.id}/pay`, { rate: +e.id, paid: e.v !== 'off', credit: e.v === 'credit' }), was = d.e.rates.find(x => x.id === +e.id), now = r.enrolment.rates.find(x => x.id === +e.id);
    d.e = r.enrolment; await refresh(); if (D === d) { show(); $(`#rt-${now.paid < now.c ? 'cash' : 'off'}-${e.id}`)?.focus(); }
    toast(e.v !== 'off' ? `${e.v === 'credit' ? 'Pagati con il conto crediti' : 'Incassati'} ${eur(now.paid - was.paid)}.` : 'Rata segnata come non pagata.' + backText(r));
  },
  'crs-quit'() { D.quit = true; show(); },
  'crs-quit-no'() { D.quit = false; show(); },
  async 'crs-quit-ok'(e) { const r = await post(`/api/course-enrolments/${D.e.id}/cancel`, { refund: !!e.v }); hide(); await refresh(); toast('Iscrizione annullata.' + backText(r)); },
  'course-new'() { D = { k: 'course', t: { name: '', active: true, sport: 'tennis', start: '', end: '', freqs: [1], lengths: [newLength({ name: 'Corso intero', start: '', end: '' })] } }; show(); },
  course(e) { const c = S.courses.find(c => c.id === +e.id); D = { k: 'course', title: c.name, t: fromCourse(c) }; show(); },
  'course-freq'(e) { const t = D.t, n = +e.v; t.freqs = t.freqs.includes(n) ? t.freqs.filter(f => f !== n) : [...t.freqs, n].sort(); show(); },
  /** Toccare di nuovo lo stesso numero di periodi rifà le date in parti uguali. Prezzi e rate già scritti restano. */
  'course-part'(e) {
    const t = D.t, n = +e.v, [all, ...ps] = t.lengths; D.err = '';
    if (n > 1 && !datesOk(t)) { D.err = 'Prima scegli i giorni di inizio e di fine del corso.'; show(); return $(R.isDate(t.start) ? '#h-end' : '#h-start').focus(); }
    t.lengths = n === 1 ? [all] : [all, ...R.courseParts(t.start, t.end, n).map((x, i) => newLength({ ...ps[i], ...x, ...keepName(ps[i]) }))];
    for (const l of t.lengths) tidyDue(l);
    show();
  },
  'course-rate'(e) { const l = D.t.lengths[+e.id], n = +e.v, had = payOf(l, e.f); l.pay[e.f] = had.includes(n) ? had.filter(x => x !== n) : [...had, n]; if (n > 1) l.due[n] ??= planDue(l, n); show(); },
  'course-copy'() { const [, a, ...ps] = D.t.lengths; for (const p of ps) { p.pr = structuredClone(a.pr); p.pay = structuredClone(a.pay); p.due = Object.fromEntries(Object.keys(a.due).map(n => [n, planDue(p, +n)])); } show(); toast('Copiati in tutti i periodi.'); },
  async 'course-save'() {
    const d = D, t = d.t, fail = (m, at) => { $('#herr').textContent = m; if (at) $('#h-' + at)?.focus(); };
    const wrong = [...dlg.querySelectorAll('input')].find(i => i.validity.badInput); if (wrong) { fail(wrong.type === 'date' ? 'Completa la data.' : 'Scrivi un prezzo valido.'); return wrong.focus(); }
    const q = toCourse(t), { error, at } = R.checkCourse(q); if (error) return fail(error, at);
    try { await post('/api/courses' + (t.id ? '/' + t.id : ''), q); }
    catch (e) { if (D === d) return fail(e.message); throw e; }
    hide(); await refresh(); toast('Salvato');
  },
  async 'course-del'() {
    if (!D.sure) { D.sure = true; show(); return; }
    const d = D; try { await post(`/api/courses/${d.t.id}/delete`); } catch (e) { if (D === d && $('#herr')) { $('#herr').textContent = e.message; return; } throw e; }
    hide(); await refresh(); toast('Corso eliminato.');
  },
  'coach-new'() { D = { k: 'coach', t: { surname: '', name: '', sports: [] } }; show(); },
  coach(e) { const k = S.coaches.find(k => k.id === +e.id); D = { k: 'coach', title: k.surname + ' ' + k.name, t: structuredClone(k) }; show(); },
  'coach-sport'(e) { const t = D.t; t.sports = t.sports.includes(e.v) ? t.sports.filter(s => s !== e.v) : [...t.sports, e.v]; show(); },
  async 'coach-save'() {
    const t = D.t, fail = (m, id) => { $('#kerr').textContent = m; if (id) $(id).focus(); };
    if (!t.surname.trim()) return fail('Scrivi il cognome.', '#k-surname');
    if (!t.name.trim()) return fail('Scrivi il nome.', '#k-name');
    if (!t.sports.length) return fail('Scegli almeno una disciplina.', '#k-tennis');
    try { await post('/api/coaches' + (t.id ? '/' + t.id : ''), { surname: t.surname, name: t.name, sports: t.sports }); }
    catch (e) { if (D?.t === t) return fail(e.message); throw e; }
    hide(); await refresh(); toast('Salvato');
  },
  async 'coach-del'() {
    if (!D.sure) { D.sure = true; show(); return; }
    const { n } = await post(`/api/coaches/${D.t.id}/delete`); hide(); await refresh();
    toast('Maestro eliminato.' + (n ? ` ${n === 1 ? 'Resta 1 lezione già prenotata' : `Restano ${n} lezioni già prenotate`} con il suo nome.` : ''));
  },
  'article-new'() { D = { k: 'article', t: { name: '', price: '' } }; show(); },
  article(e) { const a = S.articles.find(a => a.id === +e.id); D = { k: 'article', title: a.name, t: { ...a, price: a.price / 100 } }; show(); },
  async 'article-save'() {
    const t = D.t, fail = (m, id) => { $('#aerr').textContent = m; if (id) $(id).focus(); }, price = Math.round(+t.price * 100);
    if (!t.name.trim()) return fail('Scrivi il nome dell’articolo.', '#a-name');
    if (!(price >= 1 && price <= 1e6)) return fail('Scrivi il prezzo in euro, fino a 10.000.', '#a-price');
    try { await post('/api/articles' + (t.id ? '/' + t.id : ''), { name: t.name, price }); }
    catch (e) { if (D?.t === t) return fail(e.message); throw e; }
    hide(); await refresh(); toast('Salvato');
  },
  async 'article-del'() {
    if (!D.sure) { D.sure = true; show(); return; }
    await post(`/api/articles/${D.t.id}/delete`); hide(); await refresh(); toast('Articolo eliminato.');
  },
  async del() { const b = cur(), r = await post(at(b) + '/cancel', { rev: b.rev }); hide(); await refresh(); toast(refund({ ...b, st: 'annullata' }) ? 'Annullata. Ci sono quote da restituire: le trovi nel Riepilogo, dall’ingranaggio.' : due({ ...b, st: 'annullata' }) ? 'Annullata. Restano articoli da incassare: li trovi nel Riepilogo, dall’ingranaggio.' : 'Prenotazione annullata.', r.op); },
  async delall(e) { const b = cur(), r = await post(at(b) + '/cancel', { rev: b.rev, following: true, court: e.v === 'court' }); hide(); await refresh(); toast(r.n > 1 ? `Annullate ${r.n} prenotazioni` : 'Prenotazione annullata.', r.op); },
  async undo() { const op = undoOp; if (!op) return; undoOp = null; $('#toast').hidden = true; await post('/api/undo', { op }); await refresh(); toast('Ripristinata.'); },
  'logo-del': e => saveLogo(e.v), 'photo-del': () => savePhoto(),
  async cfg(e) { await saveCfg(e.k, e.v); },
  checked: () => saveCfg('checked', true),

  'user-new'() { D = { k: 'user', list: [], sel: -1, f: { name: '' }, u: { name: '', login: '', phone: '', role: 'giocatore', person: null, active: true } }; show(); },
  user(e) { const u = S.users.find(u => u.id === +e.id); D = { k: 'user', list: [], sel: -1, title: u.name, f: { name: u.who ?? '' }, u: { ...u } }; show(); },
  async 'user-save'() { const u = D.u; if (u.role === 'giocatore' && !u.person && D.f.name.trim()) { $('#u-person').focus(); throw new Error('Scegli la persona dall’elenco, oppure svuota la casella.'); }
    const r = await post('/api/users' + (u.id ? '/' + u.id : ''), u); if (u.id === ME.id) ME.name = r.user.name; if (r.temp) { D = { k: 'temp', ...r }; show(); } else { hide(); toast('Salvato'); } await refresh(); },
  async 'user-active'() { const u = S.users.find(x => x.id === D.u.id), r = await post('/api/users/' + u.id, { ...u, active: !u.active }); hide(); await refresh(); toast(r.user.active ? 'Accesso riattivato' : 'Accesso disattivato'); },
  async 'user-reset'() { D = { k: 'temp', ...await post(`/api/users/${D.u.id}/reset`) }; show(); },

  'person-new'() { openPerson({ surname: '', name: '', sex: '', birth: '', place: null, cf: '', address: '', cap: '', city: '', prov: '', phone: '', email: '' }); },
  person(e) { openPerson(S.people.find(p => p.id === +e.id)); },
  async card(e) { openPerson((await get('/api/people/' + e.id)).person); },
  'cf-auto'() { D.p.cf = ''; $('#p-cf').blur(); showCf(); },
  async 'person-save'() {
    await settlePlace();
    const p = D.p, fail = (m, f) => { $('#perr').textContent = m; if (f) $('#p-' + f).focus(); };
    if (!p.surname.trim()) return fail('Scrivi il cognome.', 'surname');
    if (!p.name.trim()) return fail('Scrivi il nome.', 'name');
    if (!p.phone.trim()) return fail('Scrivi il telefono.', 'phone');
    if ($('#p-birth').validity.badInput) return fail('Completa la data di nascita.', 'birth');
    if (D.q.trim() && !p.place) return fail('Scegli il luogo di nascita dall’elenco, oppure svuota la casella.', 'place');
    if (D.own) {
      if (!p.sex) return fail('Scegli il sesso: serve per il codice fiscale.', 'sex');
      const d = D, [first, ...more] = R.missingData({ ...p, cf: cfInfo().v });
      if (first) return fail(`${more.length ? 'Mancano' : 'Manca'}: ${[first, ...more].map(x => x[1]).join(', ')}.`, first[0]);
      try { await post('/api/play/me', p); ME = (await get('/api/me')).user; } catch (e) { if (D === d) return fail(e.message); throw e; }
      await refresh(); if (D !== d) return;
      if (d.back) { D = d.back; show(); } else hide(); // si torna alla prenotazione, che ora mostra l'avviso
      toast('Dati salvati'); return;
    }
    if (D.sale) {
      const d = D, { sale } = d, [first, ...more] = R.missingForCard({ ...p, cf: cfInfo().v });
      if (first) return fail(`Per la tessera ${more.length ? 'mancano' : 'manca'}: ${[first, ...more].map(x => x[1]).join(', ')}.`, first[0]);
      try { await saveSale(sale, p); }
      catch (e) {
        if (D !== d) throw e;
        if (e.status === 409) { await freshTypes(sale); if (D !== d) return; if (!sale.types.length) { D = sale; show(); return; } show(); showCf(); }
        fail(e.message);
      }
      return;
    }
    try { await post('/api/people' + (p.id ? '/' + p.id : ''), p); } catch (e) { if (D?.p === p) return fail(e.message); throw e; }
    hide(); await refresh(); toast(p.id ? 'Persona aggiornata.' : 'Persona inserita.');
  },
  async 'person-del'() {
    if (!D.sure) { D.sure = true; show(); showCf(); return; }
    await post(`/api/people/${D.p.id}/delete`, { rev: D.p.rev }); hide(); await refresh(); toast('Persona eliminata.');
  },

  /** Il giocatore si è registrato con un'altra email, o è stato inserito due volte: le due schede diventano una. */
  async 'person-merge'() {
    if (JSON.stringify(D.p) !== D.was) { $('#perr').textContent = 'Prima salva le modifiche alla scheda.'; return; }
    await openMerge((await get('/api/people/' + D.p.id)).person);
  },
  'merge-with': e => compare(D.a, +e.id),
  'merge-take'(e) { D.from[e.k] = e.v; D.sure = false; show(); $(`#m-${e.k}-${e.v}`)?.focus(); },
  async 'merge-back'() { const { id } = D.a, { b } = D, { person } = await get('/api/people/' + id); if (b) await openMerge(person); else openPerson(person); },
  async 'merge-ok'() {
    if (!D.sure) { D.sure = true; show(); $('#m-ok').focus(); return; }
    const d = D, { a, b, from } = d, login = a.login && b.login ? (from.login === 'b' ? b : a).login : undefined;
    let r;
    try { r = await post(`/api/people/${a.id}/merge`, { rev: a.rev, other: b.id, other_rev: b.rev, login, take: Object.keys(FACTS).filter(k => k !== 'login' && from[k] === 'b') }); }
    catch (e) { if (D === d) { $('#m-err').textContent = e.message; return; } throw e; }
    if (D === d) hide();
    await refresh(); if (!D) openPerson(r.person); toast('Schede unite.');
  },

  /** Dalla prenotazione: inserisce chi non è in anagrafica e torna con la persona già scelta. */
  quick(e) {
    clearTimeout(placeT); placeN++; D.list = []; D.sel = -1;
    if (D.k === 'till') D.at = 'who';
    let f = isLes() ? D.f.ls[D.at = +e.i] : D.f;
    if (D.k === 'det') {
      const b = cur(), i = D.at = +e.i, el = box(), v = el.value, known = i ? b.pl[i].p || !b.pl[i].n : b.person;
      el.value = el.defaultValue; // il nome scritto passa alla nuova finestra, qui non va salvato
      f = known && v === el.value ? { name: '', phone: '' } : { name: v, phone: i || v !== b.name ? '' : b.phone };
    }
    const [surname = '', ...rest] = f.person ? [] : f.name.trim().split(/\s+/); // l'elenco mostra prima il cognome
    D = { k: 'quick', back: D, dup: null, p: { surname, name: rest.join(' '), phone: f.person ? '' : f.phone } };
    show(); $(surname && !rest.length ? '#q-name' : '#q-surname').focus();
  },
  'quick-back'() { D = D.back; show(); box()?.focus(); if (D?.k === 'form') act(check); },
  'quick-use'() { quickDone(D, D.dup); },
  async 'quick-save'() {
    const d = D, p = d.p, fail = (m, k) => { $('#qerr').textContent = m; if (k) $('#q-' + k).focus(); };
    if (!p.surname.trim()) return fail('Scrivi il cognome.', 'surname');
    if (!p.name.trim()) return fail('Scrivi il nome.', 'name');
    if (!p.phone.trim()) return fail('Scrivi il telefono.', 'phone');
    let r;
    try {
      if (!d.dup) {
        const key = x => [...CF.words(x.surname), ...CF.words(x.name)].join(' '), { people } = await post('/api/people/search', { q: p.surname + ' ' + p.name });
        if (D !== d) return;
        d.dup = people.find(x => key(x) === key(p)) ?? null;
        if (d.dup) { show(); return; }
      }
      r = await post('/api/people', p);
    } catch (e) { if (D === d) return fail(e.message); throw e; }
    if (D !== d) return;
    quickDone(d, r.person); toast('Persona inserita in anagrafica.');
  },

  sell: () => openSell(),
  async 'person-sell'() {
    if (JSON.stringify(D.p) !== D.was) { $('#perr').textContent = 'Prima salva le modifiche alla scheda.'; return; }
    await openSell((await get('/api/people/' + D.p.id)).person);
  },
  async 'to-types'() { hide(); U.tab = 'conf'; U.conf = 'cards'; U.menu = false; await refresh(); },
  async 'sell-ok'() {
    const d = D, f = d.f, t = sellType(), fail = (m, id) => { $('#serr').textContent = m; if (id) $(id).focus(); };
    if (!f.person) return fail('Scegli la persona dall’elenco.', '#s-name');
    if (!R.isDate(f.start)) return fail('Scegli da quando vale.', '#s-start');
    const end = t.expires;
    if (f.start > end) return fail('L’inizio deve essere prima della scadenza.', '#s-start');
    if (sellAsks(f.person)) {
      clearTimeout(placeT); placeN++;
      if (d.form) { D = d.form; show(); showCf(); } else openPerson(f.person, d);
      return;
    }
    try { await saveSale(d); }
    catch (e) {
      if (D !== d) throw e;
      if (e.status === 409) { await freshTypes(d); if (D === d) show(); }
      if (D === d && $('#serr')) fail(e.message);
    }
  },
  /** Torna alla scelta della tessera; ciò che si è scritto nella scheda resta. */
  'sell-back'() { clearTimeout(placeT); placeN++; const form = D; form.list = []; form.sel = -1; D = form.sale; D.form = form; show(); },
  'card-del'(e) { D = { k: 'mdel', m: S.cards.find(m => m.id === +e.id) }; show(); },
  async 'card-del-ok'() { await post(`/api/memberships/${D.m.id}/cancel`); hide(); await refresh(); toast('Tessera annullata.'); },
  'shut-new'() { const d = today(), { open, close: z } = R.hours(S.cfg, d); D = { k: 'shut', part: false, t: { from: d, to: d, start: Math.max(open, z - 240), end: z } }; show(); },
  'shut-edit'(e) { const c = S.cfg.closed.find(c => c.id === +e.id), { open, close: z } = R.hours(S.cfg, c.from); D = { k: 'shut', title: shutDays(c), part: c.start != null, t: { start: Math.max(open, z - 240), end: z, ...c } }; show(); },
  'shut-part'(e) { D.part = e.v === 'part'; show(); },
  'shut-back'() { D.hits = null; show(); },
  /** Prima di salvare si vedono le prenotazioni che cadono nella chiusura; con quelle già viste si salva. */
  async 'shut-save'() {
    const d = D, { id, from, to, start, end } = d.t, v = { id, from, to, ...(d.part ? { start, end } : {}) };
    try {
      if (!d.hits) { const { hits } = await post('/api/closures/check', v); if (D !== d) return; if (hits.length) { d.hits = hits; show(); return; } }
      await saveCfg('shut', v);
    } catch (e) { if (D === d) { d.hits = null; show(); $('#oerr').textContent = e.message; return; } throw e; }
    if (D === d) hide();
    await refresh();
  },
  async 'shut-del'() { if (!D.sure) { D.sure = true; show(); return; } await saveCfg('shut-del', D.t.id); hide(); await refresh(); toast('Chiusura eliminata'); },
  'shut-hits'(e) { const c = S.cfg.closed.find(c => c.id === +e.id); D = { k: 'hits', title: shutDays(c), hits: S.hits.filter(b => b.shut === c.id) }; show(); },
  async 'shut-go'(e) { hide(); U.tab = 'cal'; U.filter = 'tutti'; await goto(e.v); },
  'slot-new'() { const a = 1110, [sport] = R.sportsOf(S.cfg); D = { k: 'slot', t: { sport, days: DAYS.map(([d]) => d), turns: [[a, a + S.cfg.sp[sport].dur]] } }; show(); },
  'slot-edit'(e) { const r = S.cfg.slots.find(r => r.id === +e.id); D = { k: 'slot', title: SPORTS[r.sport].n.toLowerCase(), t: structuredClone(r) }; show(); },
  'slot-day'(e) { const t = D.t, v = +e.v; t.days = t.days.includes(v) ? t.days.filter(d => d !== v) : [...t.days, v]; show(); },
  // Il turno nuovo segue l'ultimo, con la stessa durata: di solito basta aggiungerli uno dopo l'altro.
  'slot-more'() { const ts = D.t.turns, [a, z] = ts.at(-1), n = Math.max(z - a, R.SLOT), s = Math.max(0, Math.min(z, 1440 - n)); ts.push([s, s + n]); show(); $('#n-from-' + (ts.length - 1)).focus(); },
  'slot-less'(e) { D.t.turns.splice(+e.i, 1); show(); $('#n-more').focus(); },
  async 'slot-save'() {
    const t = D.t;
    try { await saveCfg('slots', t); } catch (e) { if (D?.t === t) { $('#nerr').textContent = e.message; return; } throw e; }
    hide();
  },
  async 'slot-del'() { if (!D.sure) { D.sure = true; show(); return; } await saveCfg('slots-del', D.t.id); hide(); toast('Regola eliminata'); },
  'type-new'() { D = { k: 'ctype', t: { name: '', price: '', expires: '', active: true } }; show(); },
  type(e) { const t = S.types.find(t => t.id === +e.id); D = { k: 'ctype', title: t.name, t: { ...t, price: t.price / 100 } }; show(); },
  async 'type-save'() {
    const t = D.t, fail = (m, id) => { $('#terr').textContent = m; if (id) $(id).focus(); };
    if (!t.name.trim()) return fail('Scrivi il nome della tessera.', '#t-name');
    if (t.price === '' || !(+t.price >= 0 && +t.price <= 10000)) return fail('Scrivi il costo in euro, da 0 a 10.000.', '#t-price');
    if (!R.isDate(t.expires)) return fail('Scegli la data di scadenza.', '#t-expires');
    try { await post('/api/card-types' + (t.id ? '/' + t.id : ''), { name: t.name, price: Math.round(+t.price * 100), expires: t.expires, active: t.active }); }
    catch (e) { if (D?.t === t) return fail(e.message); throw e; }
    hide(); await refresh(); toast('Salvato');
  },

  club() { history.pushState(null, '', IN); moved(); }, clubs() { history.pushState(null, '', '/'); moved(); },
  sport(e) { U.sport = e.v; draw(); }, pday(e) { U.pday = e.v; draw(); },
  time(e) { D = { k: 'play', sport: U.sport, date: U.pday, t: +e.t, np: SPORTS[U.sport].pl[0], dur: S.cfg.sp[U.sport].dur }; show(); },
  pc(e) { D.court = e.v; show(); },
  toside() { const s = $('#side'); s.scrollIntoView(); s.focus({ preventScroll: true }); },
  async pmoves() { const { moves } = await get('/api/play/credit'); D = { k: 'pmoves', moves }; show(); },
  /** e.v = la risposta a "Sei tu?", se il server l'ha chiesto. */
  async pbook(e) {
    const { court, sport, date, t, dur, np } = D, mine = e.v ? e.v === 'si' : undefined;
    try { const { b } = await post('/api/play', { court, sport, date, start: t, dur, np, share: S.share, mine }); S.b.push(b); D = { k: 'done', b }; show(); }
    catch (e) { if (e.ask) { if (D) { D.ask = e.message; D.err = ''; show(); } return; } if (D) D.ask = ''; if (e.status === 409) { await load(); if (D) { D.err = S.share ? e.message : ''; show(); } draw(); } throw e; }
    await refresh();
  },
  async pdata() { const d = D, { me } = await get('/api/play/me'); if (D !== d) return; if (me.own) openOwn(me, d); else await refresh(); },
  pcancel(e) { D = { k: 'pcancel', id: e.id }; show(); },
  async 'pcancel-ok'() { try { await post(`/api/play/${D.id}/cancel`); hide(); toast('Prenotazione disdetta.'); } catch (e) { if (D) show(); throw e; } finally { await refresh(); } },

  pw() { D = { k: 'pw' }; show(); },
  async me() { const { me } = await get('/api/play/me'); if (me.own) return openOwn(me); D = { k: 'me', me }; show(); },
  async logout() { await post('/api/logout'); toLogin(); },
};
/** Dopo una vendita o una ricarica: l'incasso è fatto, si può stampare lo scontrino. */
function paidDlg(kind, id, n, title) { D = { k: 'paid', kind, id, n, title }; show(); }
/** Torna alla finestra di partenza con la persona scelta. */
function quickDone(d, p) { D = d.back; show(); if (!D) return; box().focus(); chooseBooker(p); if (D.k === 'form') { show(); box().focus(); } }
/** Assegna un posto: una persona dell'anagrafica, oppure un nome scritto a mano. */
async function setPlayer(id, i, who) {
  const old = S.b.find(b => b.id === +id), open = () => D?.k === 'det' && D.id === id;
  if (!old || who.n === R.playerName(old, i)) return; // la persona appena scelta: uscendo dalla casella non va riscritta come nome a mano
  let b; try { ({ b } = await post(at(old) + '/player', { rev: old.rev, i, ...who })); } catch (e) { if (open()) show(); throw e; }
  S.b = S.b.map(x => x.id === b.id ? b : x); draw();
  // Un nome scritto a mano in un altro posto non ridisegna la finestra: chi scrive può essere già nella casella dopo.
  if (open()) { if (!i || who.person || b.type === 'lezione') show(); else if (document.activeElement !== $('#pl-' + i)) $('#pl-' + i).value = R.playerName(b, i); }
  if (b.price !== old.price && b.type === 'lezione') toast(!b.pl[i].n ? `${old.pl[i].n} non è più nella lezione.` : `${b.pl[i].n} paga ${eur(b.pl[i].c)}: il totale passa da ${eur(old.price)} a ${eur(b.price)}.`);
  else if (b.price !== old.price) toast(`Ora vale la tariffa ${old.rate != null ? 'base, ' : ''}${b.cat}: il prezzo passa da ${eur(old.price)} a ${eur(b.price)}.`);
}
async function saveCfg(key, value) { const r = await post('/api/config', { key, value }); S.cfg = r.cfg; if (!/^(sp|les|courts|about)\.|^(open|close|sera|luci|adv|free|name|addr|city)$/.test(key)) draw(); $('#club span').textContent = S.cfg.name; toast('Salvato'); }

/** Esegue un'azione alla volta, così un doppio clic non prenota due volte, e mostra gli errori. */
let busy = false, clicked = false, line = Promise.resolve();
function act(fn, click) {
  if (click && clicked) return;
  if (click) clicked = true;
  line = line.then(() => run(fn)).finally(() => { if (click) clicked = false; });
}
async function run(fn) {
  busy = true;
  try { await fn(); } catch (e) {
    toast(e.message);
    if (e.status === 409 && staff()) { await load().catch(() => {}); if (D?.k === 'det') show(); draw(); }
  } finally { busy = false; }
}
const FORMS = {
  async me(q) { await post('/api/play/me', { ...q, rev: D.me.rev }); hide(); await refresh(); toast('Dati salvati'); },
  async password(d) { await post('/api/password', d); hide(); await refresh(); toast('Password cambiata'); },
};
document.addEventListener('submit', e => { e.preventDefault(); const f = e.target, k = f.dataset.f; if (!k) return;
  act(() => FORMS[k](Object.fromEntries(new FormData(f))).catch(x => { if (!f.isConnected) throw x; f.querySelector('.err').textContent = x.message; })); });

// ---------- trascinamento: mouse subito, dito dopo una pressione ----------
let G=null, dragged=false;
function dragStart(){const{el,b}=G;G.on=true;el.classList.add('src');document.body.classList.add('dragging');
 G.gh=document.createElement('div');G.gh.className='ghost';G.gh.style.setProperty('--c',el.style.getPropertyValue('--c'));G.gh.style.height=el.style.height;
 navigator.vibrate?.(15);dragMove();G.raf=requestAnimationFrame(dragScroll)}
function dragMove(){
 const cols=[...document.querySelectorAll('.col')], b=G.b, C=S.cfg, H=R.hours(C,b.date), away=x=>{const q=x.getBoundingClientRect();return Math.max(q.left-G.x,G.x-q.right,0)};
 const col=cols.reduce((m,x)=>away(x)<away(m)?x:m), c=court(col.dataset.col), from=+$('#cal').dataset.from;
 let t=Math.round((from+(G.y-col.getBoundingClientRect().top)*60/56-G.grab)/30)*30;t=Math.max(H.open,Math.min(H.close-b.dur,t));
 const free=!R.isPlay(b.type), x=clash(S.b,c.id,b.date,t,t+b.dur,b.id);
 const why=c.off&&c.id!==b.court?'Campo tolto':!free&&!c.sp.includes(b.sport)?'Campo non adatto: '+SPORTS[b.sport].n:R.inShut(C,{date:b.date,start:t,dur:b.dur})?'Circolo chiuso':t<H.open?'Fuori orario':x?'Occupato: '+x.name:'';
 G.to={court:c.id,start:t,why};G.gh.classList.toggle('no',!!why);G.gh.style.top=(t-from)*56/60+1+'px';
 G.gh.textContent=hm(t)+'-'+hm(t+b.dur)+' '+(why||b.name);if(G.gh.parentNode!==col)col.append(G.gh)}
function dragScroll(){if(!G?.on)return;const k=$('#cal'), q=k.getBoundingClientRect(), v=(p,a,z)=>p<a+36?-9:p>z-36?9:0;
 const dx=v(G.x,q.left+52,Math.min(q.right,innerWidth)), dy=v(G.y,q.top+64,Math.min(q.bottom,innerHeight));if(dx||dy){k.scrollBy(dx,dy);dragMove()}G.raf=requestAnimationFrame(dragScroll)}
function dragEnd(drop){if(!G)return;const g=G;G=null;clearTimeout(g.hold);if(!g.on)return;cancelAnimationFrame(g.raf);g.gh.remove();g.el.classList.remove('src');document.body.classList.remove('dragging');
 dragged=true;setTimeout(()=>dragged=false,80);
 const b=g.b, to=g.to;if(!drop||(to.court===b.court&&to.start===b.start))return;if(to.why)return toast('Non spostata. '+to.why+'.');
 act(async () => {
  const c = court(to.court), sport = c.sp.includes(b.sport) ? b.sport : c.sp[0];
  const r = await post(at(b), { ...b, court: c.id, sport, start: to.start, np: b.pl.length || 1 });
  await refresh();
  toast(`${b.name} spostata: ${c.n}, ore ${hm(to.start)}.${r.b.price !== b.price ? ` Il prezzo passa da ${eur(b.price)} a ${eur(r.b.price)}.` : ''}`, r.op);
 });
}
document.addEventListener('pointerdown',e=>{const el=e.target.closest('.bk');if(!el||e.button||!e.isPrimary||G||busy)return;const b=S.b.find(b=>String(b.id)===el.dataset.id);
 G={el,b,x:e.clientX,y:e.clientY,x0:e.clientX,y0:e.clientY,touch:e.pointerType!=='mouse',grab:(e.clientY-el.getBoundingClientRect().top)*60/56};
 if(G.touch)G.hold=setTimeout(()=>G&&dragStart(),350)});
document.addEventListener('pointermove',e=>{if(!G||!e.isPrimary)return;G.x=e.clientX;G.y=e.clientY;
 if(G.on)dragMove();else if(Math.hypot(G.x-G.x0,G.y-G.y0)>(G.touch?10:5)){if(G.touch)dragEnd();else dragStart()}});
document.addEventListener('pointerup',()=>dragEnd(true));
document.addEventListener('pointercancel',()=>dragEnd(false));
document.addEventListener('touchmove',e=>{if(G?.on)e.preventDefault()},{passive:false});
document.addEventListener('contextmenu',e=>{if(G?.touch)e.preventDefault()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&G)dragEnd(false)});
addEventListener('popstate', () => { if (ME && !staff() && S.cfg) moved(); });
// Il menu del giocatore si chiude scegliendo una voce, premendo fuori o con Esc.
document.addEventListener('click', e => { const m = $('#who details[open]'); if (m && !e.target.closest('summary')) m.open = false; });
document.addEventListener('keydown', e => { const m = $('#who details[open]'); if (m && e.key === 'Escape') { m.open = false; m.firstChild.focus(); } });
document.addEventListener('click', e => {
  if (dragged) { dragged = false; return; }
  const b = e.target.closest('[data-a]');
  if (b) { const { a, ...d } = b.dataset; act(async () => ACT[a](d), true); } else if (e.target === dlg && !['form', 'series', 'quick', 'user', 'temp', 'person', 'sell', 'ctype', 'shop', 'till', 'topup', 'adjust', 'article', 'coach', 'enrol', 'activity', 'course', 'pupil', 'shut', 'merge'].includes(D?.k)) hide();
});
dlg.addEventListener('close', () => { D = null; });
// Esc nell'inserimento veloce e nella vendita torna alla prenotazione, senza perderla.
dlg.addEventListener('cancel', e => { if (D?.k === 'quick') { e.preventDefault(); act(ACT['quick-back']); } if (D?.k === 'shop') { e.preventDefault(); act(ACT['shop-back']); } if (D?.k === 'series' && D.rows) { e.preventDefault(); act(ACT['g-back']); } });
dlg.addEventListener('keydown', e => { if (e.key === 'Enter' && D?.k === 'quick' && e.target.tagName === 'INPUT') { e.preventDefault(); if (!D.dup) act(ACT['quick-save'], true); } });
dlg.addEventListener('toggle', async e => {
  const el = e.target, id = el.dataset?.log; if (!id || !el.open) return;
  const { log } = await get(`/api/bookings/${id}/log`).catch(() => ({ log: [] }));
  if (el.isConnected) el.querySelector('ul').innerHTML = log.map(l => `<li>${new Date(l.at).toLocaleString('it-IT', { timeZone: R.TZ, dateStyle: 'short', timeStyle: 'short' })}: ${esc(l.action)}, ${esc(l.who || '')}</li>`).join('') || '<li>Non disponibile.</li>';
}, true);
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'f-name') D.f.name = t.value;
  if (t.id === 'f-name' && D.f.type === 'gioco') {
    // Cambiando chi prenota può cambiare la tariffa.
    if (D.f.person || D.f.id) { const d = D; clearTimeout(catT); catT = setTimeout(() => D === d && check(), 250); }
    if (D.f.person) D.f.phone = ''; // era quello della persona scelta prima
    D.f.person = null; t.maxLength = 60; $('#f-who').innerHTML = whoText(D.f); searchBooker(); }
  if (t.dataset.rate) D.f.rates[t.dataset.rate] = t.value;
  if (t.id === 'g-title') D.f.title = t.value;
  if (t.id === 'g-name') { Object.assign(D.f, { name: t.value, person: null, phone: '', card: null }); D.sel = -1; $('#g-who').textContent = ''; showRates(); searchBooker(); }
  if (t.dataset.pl) { D.at = +t.dataset.pl; D.f.name = t.value; D.sel = -1; searchBooker(); }
  if (t.dataset.ls) {
    const d = D, i = +t.dataset.ls, had = d.f.ls[i].person; d.at = i; d.sel = -1; Object.assign(d.f.ls[i], { name: t.value, person: null });
    $('#l-who-' + i).textContent = ''; dlg.querySelector('.tot')?.remove(); searchBooker();
    const m = $('#ferr'); m.className = d.chk.err ? 'err' : 'mut'; m.textContent = d.chk.msg;
    if (had) { clearTimeout(catT); catT = setTimeout(() => D === d && check(), 250); }
  }
  if (D?.k === 'course') {
    const { l, k, f } = t.dataset, x = D.t.lengths[l];
    if (t.id === 'h-name') D.t.name = t.value; else if (k === 'name') x.name = t.value;
    else if (f) { x.pr[f] = t.value; for (const p of dlg.querySelectorAll(`[id^="h-l${l}-sum-"]`)) p.textContent = rateText(x, +p.id.split('-').at(-1)); }
  }
  if (D?.k === 'coach' && ['k-surname', 'k-name'].includes(t.id)) D.t[t.id.slice(2)] = t.value;
  if (t.id === 'u-person') { D.f.name = t.value; D.u.person = D.u.card = null; $('#u-who').textContent = userWho(D.u); searchBooker(); }
  if (['u-name', 'u-login', 'u-phone'].includes(t.id)) D.u[t.id.slice(2)] = t.value;
  if (D?.k === 'quick' && t.id.startsWith('q-')) { D.p[t.id.slice(2)] = t.value; if (D.dup) { D.dup = null; show(); } else $('#qerr').textContent = ''; }
  if (t.id === 'pfind') { U.who = t.value; clearTimeout(findT); findT = setTimeout(() => refresh().catch(x => toast(x.message)), 250); }
  if (t.id === 'mfind') { U.card = t.value; clearTimeout(findT); findT = setTimeout(() => refresh().catch(x => toast(x.message)), 250); }
  if (t.id === 's-name') { D.f.name = t.value; D.f.person = null; $('#s-who').textContent = sellWho(null); dlg.querySelector('[data-a=sell-ok]').disabled = false; searchBooker(); }
  if (['t-name', 't-price', 't-expires'].includes(t.id)) D.t[t.id.slice(2)] = t.value;
  if (t.id === 'b-name') { listAt('who'); D.f.name = t.value; D.f.person = null; D.credit = false; D.sel = -1; $('#b-who').textContent = buyerText(null); $('#t-how').innerHTML = ''; $('#s-ok').textContent = shopText(); searchBooker(); }
  if (t.id === 'r-name') { D.f.name = t.value; D.f.person = null; D.sel = -1; showTop(); searchBooker(); }
  if (t.id === 'v-name') { D.f.name = t.value; D.f.person = null; D.sel = -1; $('#v-who').innerHTML = pupilWho(); $('#v-credit').innerHTML = ''; $('#v-err').textContent = ''; for (const b of dlg.querySelectorAll('.enrol-ok')) b.disabled = true; searchBooker(); }
  if (t.id === 'e-name') { D.f.name = t.value; D.f.person = null; D.sel = -1; $('#e-who').innerHTML = enrolWho(); $('#e-credit').innerHTML = ''; $('#eerr').textContent = ''; for (const b of dlg.querySelectorAll('.enrol-ok')) b.disabled = true; searchBooker(); }
  if (['y-name', 'y-price', 'y-start', 'y-end'].includes(t.id)) D.t[t.id.slice(2)] = t.value;
  if (t.id === 'j-name') { D.f.name = t.value; D.f.person = null; D.sel = -1; showAdj(); searchBooker(); }
  if (t.id === 'j-amount') { D.amount = t.value; showAdj(); }
  if (t.id === 'm-name') { D.f.name = t.value; D.sel = -1; searchBooker(); }
  if (t.id === 'j-note') { D.note = t.value; showAdj(); }
  if (t.id === 'r-amount') { D.amount = t.value; showTop(); }
  if (t.id === 'rfind') { U.credit = t.value; clearTimeout(findT); findT = setTimeout(() => refresh().catch(x => toast(x.message)), 250); }
  if (t.id === 'sfind') { U.sale = t.value; clearTimeout(findT); findT = setTimeout(() => refresh().catch(x => toast(x.message)), 250); }
  if (t.id === 'a-find') listArticles();
  if (['a-name', 'a-price'].includes(t.id)) D.t[t.id.slice(2)] = t.value;
  if (D?.k === 'person' && t.id.startsWith('p-')) {
    const k = t.id.slice(2);
    if (k === 'place') {
      D.q = t.value; D.p.place = null; D.sel = -1; clearTimeout(placeT);
      placeT = setTimeout(async () => { const ps = await searchPlaces().catch(x => toast(x.message)); if (ps) { D.list = ps; showList(); } }, 180);
    } else D.p[k] = t.value;
    showCf();
  }
  if (t.id === 'find') { U.find = t.value; draw(); }
});
CF.tidyFields(document);
let findT, catT;
// Il posto porta già un nome: entrando si seleziona, così basta scrivere per cercarne un altro.
// L'elenco degli articoli si apre anche senza scrivere, come una casella a discesa.
dlg.addEventListener('click', e => { if (e.target.id !== 'a-find') return; if (D.list.length) { D.list = []; showList(); } else listArticles(); });
dlg.addEventListener('keydown', e => { if (e.target.id === 'a-find' && e.key === 'ArrowDown' && !D.list.length) listArticles(); });
dlg.addEventListener('focusin', e => { if (e.target.dataset?.pl) e.target.select(); });
dlg.addEventListener('keydown', e => {
  if (!(['p-place', 'f-name', 'g-name', 's-name', 'u-person', 'a-find', 'b-name', 'r-name', 'j-name', 'e-name'].includes(e.target.id) || e.target.dataset.pl || e.target.dataset.ls) || !D.list?.length) return;
  if (['form', 'det'].includes(D.k) && !isLes() && !(D.k === 'det' && cur()?.type === 'lezione') && e.key === 'Enter' && D.sel < 0) return; // un nome scritto a mano non va sostituito; nelle lezioni non è ammesso
  const n = D.list.length, step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step) { e.preventDefault(); D.sel = D.sel < 0 ? (step > 0 ? 0 : n - 1) : (D.sel + step + n) % n; showList(); }
  else if (e.key === 'Enter') { e.preventDefault(); pick(Math.max(D.sel, 0)); }
  else if (e.key === 'Escape') { e.preventDefault(); D.list = []; D.sel = -1; showList(); }
});
// Con "mousedown" annullato la casella non perde il cursore prima della scelta.
dlg.addEventListener('mousedown', e => { if (e.target.closest('#p-list, .pl [data-a=quick]')) e.preventDefault(); });
dlg.addEventListener('click', e => { const o = e.target.closest('#p-list [data-n]'); if (o) pick(+o.dataset.n); });
dlg.addEventListener('focusout', e => {
  if ((e.target.id === 'f-name' && D?.k === 'form' || isLes() && e.target.dataset.ls || e.target.id === 'g-name' && D?.k === 'series' || e.target.id === 's-name' && D?.k === 'sell' || ['a-find', 'b-name'].includes(e.target.id) && ['shop', 'till'].includes(D?.k) || e.target.id === 'r-name' && D?.k === 'topup' || e.target.id === 'j-name' && D?.k === 'adjust' || e.target.id === 'e-name' && D?.k === 'enrol' || e.target.id === 'v-name' && D?.k === 'pupil' || e.target.id === 'u-person' && D?.k === 'user' || D?.k === 'det' && e.target.dataset.pl) && e.relatedTarget) { clearTimeout(placeT); placeN++; D.list = []; D.sel = -1; showList(); }
  if (e.target.id === 'p-place') settlePlace().catch(x => toast(x.message)); if (e.target.id === 'p-cf' && D?.k === 'person') setTimeout(() => D?.k === 'person' && showCf()); });
document.addEventListener('change', e => {
  const t = e.target, id = t.id;
  if (t.closest('.picks')) act(saveLikes);
  else if (id === 'cdate' && t.value) act(() => goto(t.value));
  else if (id === 'd-np' || id === 'd-dur') { D[id.slice(2)] = +t.value; show(); }
  else if (id === 'u-role') { D.u.role = t.value; D.list = []; show(); }
  else if (id === 's-type' || id === 's-start') { D.f[id.slice(2)] = id === 's-type' ? +t.value : t.value; $('#s-sum').innerHTML = sellSum(); }
  else if (id === 'y-members' || id === 'y-active') D.t[id.slice(2)] = t.value === 'true';
  else if (id === 'h-active') D.t.active = t.value === 'true';
  else if (id === 'h-sport') D.t.sport = t.value;
  else if (id === 'h-start' || id === 'h-end') { D.t[id.slice(2)] = t.value; tidyCourse(); syncCourse(); }
  else if (D?.k === 'course' && t.type === 'date') { const { l, k, n, j } = t.dataset, x = D.t.lengths[l]; if (n) x.due[n][j] = t.value; else { x[k] = t.value; tidyDue(x); syncCourse(); } }
  else if (id === 'o-from') { const x = D.t; if (!t.value) return; if (x.to === x.from || x.to < t.value) x.to = t.value; x.from = t.value; show(); }
  else if (id === 'o-to') { D.t.to = t.value; show(); }
  else if (id === 'o-start') { const x = D.t; x.start = +t.value; if (x.end <= x.start) x.end = x.start + R.SLOT; show(); }
  else if (id === 'o-end') { D.t.end = +t.value; $('#oerr').textContent = ''; }
  else if (id === 'n-sport') { // in una regola nuova il primo turno prende la durata dello sport
    const r = D.t; r.sport = t.value; if (!r.id && r.turns.length === 1) r.turns[0][1] = Math.min(1440, r.turns[0][0] + S.cfg.sp[r.sport].dur); show(); }
  else if (t.dataset.turn) { // cambiando l'inizio la durata resta quella
    const x = D.t.turns[t.dataset.turn], v = +t.value;
    if (t.dataset.side === '0') { const n = Math.max(x[1] - x[0], R.SLOT); x[0] = v; x[1] = Math.min(1440, v + n); } else x[1] = v;
    show();
  }
  else if (id === 't-active') D.t.active = t.value === 'true';
  else if (t.dataset.pl !== undefined) { if (D?.k === 'det') { const { id } = D; clearTimeout(placeT); placeN++; D.list = []; D.sel = -1; showList(); act(() => setPlayer(id, +t.dataset.pl, { n: t.value })); } }
  else if (/^g-(from|to|start|end|sport|np)$/.test(id)) {
    const k = id.slice(2), f = D.f, v = ['start', 'end', 'np'].includes(k) ? +t.value : t.value;
    if (k === 'start') f.end = Math.min(f.end + v - f.start, Math.max(S.cfg.close, S.cfg.wclose)); // la durata resta quella
    f[k] = v; if (k === 'sport') tidySeries(); if (k === 'from' || k === 'to') showRates(); else show();
  } else if (t.dataset.rate) { // svuotata, o uguale alla base: si propone di nuovo quella
    const f = D.f, k = t.dataset.rate; if (t.validity.valid && !(k in ownRates(f))) delete f.rates[k];
    if (t.validity.valid) { t.value = f.rates[k] || baseRate(f, seriesSports(f).find(x => x.sport === k)) / 100; t.nextElementSibling.textContent = f.rates[k] ? 'Base: ' + eur(baseRate(f, seriesSports(f).find(x => x.sport === k))) : 'Tariffa base'; }
  } else if (id.startsWith('f-') && id !== 'f-name') {
    const k = id.slice(2), f = D.f, was = f.sport; f[k] = ['start', 'dur', 'np', 'lp', 'coach'].includes(k) ? +t.value : t.value;
    if (k === 'type') { D.list = []; // una lezione dura di solito un'ora; chi prenota diventa la prima persona
      if (!f.id) f.dur = f.type === 'lezione' ? 60 : S.cfg.sp[f.sport].dur;
      if (f.type === 'lezione' && f.person && !f.ls[0].person) f.ls[0] = { person: f.person, name: f.name, phone: f.phone }; }
    if (k === 'court' || k === 'sport') { const c = court(f.court); if (k === 'court' && !formSports(f).includes(f.sport)) f.sport = c.sp[0]; if (f.sport !== was) { f.dur = f.type === 'lezione' ? f.dur : S.cfg.sp[f.sport].dur; f.np = SPORTS[f.sport].pl[0]; } }
    check();
  } else if (t.dataset.co) { const { co, k } = t.dataset, v = t.value; act(() => saveCompany(co, k, v)); }
  else if (t.id === 'photo') { const f = t.files[0]; t.value = ''; if (f) act(() => savePhoto(f)); }
  else if (t.dataset.logo) { const f = t.files[0]; t.value = ''; if (f) act(() => saveLogo(t.dataset.logo, f)); }
  else if (t.dataset.cfg) {
    const k = t.dataset.cfg, v = /^(name|addr|city|courts\.|about\.|doc\.(ip|serial))/.test(k) ? t.value : /^doc\.(on|tls)$|^fill$|\.ext$/.test(k) ? t.value === 'true' : t.value === '' ? NaN : +t.value;
    act(() => saveCfg(k, v).catch(x => { draw(); throw x; }));
  }
});

// ---------- aggiornamento automatico: le modifiche degli altri compaiono da sole ----------
const typing = () => { const a = document.activeElement; return app.contains(a) && /INPUT|SELECT/.test(a.tagName) && a.id !== 'find'; };
async function poll() { if (!ME || document.hidden || D || G || busy || typing()) return; try { if (await load() && !D && !G && !typing()) draw(); } catch { /* riprova al giro dopo */ } }
setInterval(poll, 15000);
document.addEventListener('visibilitychange', poll);

act(async () => { try { ME = (await get('/api/me')).user; if (!ME || ME.must_change) return toLogin(); await refresh();
  let again = false; try { again = boss() && sessionStorage.getItem('doc-test'); sessionStorage.removeItem('doc-test'); } catch { /* senza memoria non si riparte */ }
  if (again) { U.tab = 'conf'; U.conf = 'doc'; draw(); await ACT['doc-test'](); }
} catch (e) { app.innerHTML = `<p class="err">${esc(e.message)}</p>`; } });
