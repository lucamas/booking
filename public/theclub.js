// La sezione di chi gestisce TheClub: i circoli, con abbonamento, dati fiscali e campi, e le persone registrate. Il server la mostra in / solo a chi ha users.super.
import * as R from './rules.js';
import * as CO from './company.js';
import { pic } from './pic.js';
const { SPORTS, ROLES, hm } = R;

const $ = s => document.querySelector(s), app = $('#app'), dlg = $('#dlg');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const itD = k => k.split('-').reverse().join('/');
const dayOf = t => new Date(t).toLocaleDateString('it-IT', { timeZone: R.TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
const on = x => `aria-pressed="${!!x}"`;
const ico = d => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const none = (v, t = 'Da completare') => v ? esc(v) : `<span class="mut">${t}</span>`;
const facts = xs => `<dl class="facts">${xs.map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

let ME = null, D = null; // chi è entrato, finestra aperta
let V = {}; // ciò che si sta guardando, com'è arrivato dal server
let who = ''; // ricerca nelle persone

async function call(path, body) {
  let r;
  try { r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'X-App': '1', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); }
  catch { throw new Error('Connessione assente: nulla è stato confermato. Controlla e riprova.'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) location.replace('/');
  if (!r.ok) throw new Error(d.error || 'Errore del server. Riprova tra poco.');
  return d;
}
let tt; function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; if (t.showPopover) { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 5000); }

// ---------- pagine: l'indirizzo dice quale (#circoli, #circolo-1, #persone, #persona-1), così valgono Indietro e Ricarica ----------
const NAV = [
  ['circoli', 'Circoli', ico('<path d="M3 21V10l9-6.5L21 10v11"/><path d="M2 21h20M9.5 21v-6.5h5V21"/>')],
  ['persone', 'Persone registrate', ico('<circle cx="9" cy="8" r="3.8"/><path d="M2 20.5c0-3.9 3.1-6.3 7-6.3s7 2.4 7 6.3M16 4.5a3.8 3.8 0 0 1 0 7M18.3 14.8c2.3.8 3.7 2.8 3.7 5.7"/>')],
];
const place = () => { const m = /^#(circol[io]|person[ae])(?:-(\d+))?$/.exec(location.hash), k = m?.[1]; return k === 'circolo' && m[2] ? ['circoli', +m[2]] : k === 'persona' && m[2] ? ['persone', +m[2]] : [k === 'persone' ? k : 'circoli', 0]; };
let loadN = 0;
async function load(all) {
  const n = ++loadN, [tab, id] = place();
  const v = tab === 'circoli' ? await call('/api/theclub/clubs' + (id ? '/' + id : '')) : id ? await call(`/api/theclub/people/${id}${all ? '?all=1' : ''}`) : await call('/api/theclub/people/search', { q: who });
  if (n !== loadN) return; // superata da una lettura più recente
  V = v; draw();
}
function draw() {
  const [tab, id] = place(), name = V.club?.name ?? V.person?.who ?? NAV.find(x => x[0] === tab)[1];
  document.title = `${name} - TheClub`;
  $('#nav').innerHTML = NAV.map(([k, l, i]) => `<button class="ic" id="nav-${k}" data-a="go" data-v="${k}"${k === tab ? ' aria-current="page"' : ''} aria-label="${l}" title="${l}">${i}</button>`).join('');
  $('#who').innerHTML = `<span class="row"><button data-a="pw">Cambia password</button><button data-a="logout">Esci</button></span>`;
  if (tab === 'persone' && !id && $('#find')) { $('#list').innerHTML = vList(); return; } // chi sta cercando non perde il cursore
  app.innerHTML = tab === 'circoli' ? id ? vClub() : vClubs() : id ? vPerson() : vPeople();
}

// ---------- circoli ----------
const tag = c => { const [k, l] = R.subState(c); return `<span class="tag ${k}">${l}</span>`; };
const sports = cfg => R.sportsOf(cfg).map(k => SPORTS[k].n).join(', ');
const orNo = d => d ? itD(d) : '<span class="mut">Da impostare</span>';
function vClubs() {
  return `<div class="bar"><h2>Circoli</h2></div>
 <div class="users"><table><thead><tr><th>Circolo</th><th>Città</th><th>Sport</th><th>Campi</th><th>Soci</th><th>Persone</th><th>Inizio abbonamento</th><th>Scadenza</th><th>Abbonamento</th></tr></thead><tbody>${V.clubs.map(c => `<tr><td><button class="link" data-a="go" data-v="circolo-${c.id}">${esc(c.name)}</button></td><td>${none(c.city)}</td><td>${sports(c)}</td><td>${R.courts(c).length}</td><td>${c.members}</td><td>${c.people}</td><td>${orNo(c.start)}</td><td>${orNo(c.end)}</td><td>${tag(c)}</td></tr>`).join('')}</tbody></table></div>`;
}
function vClub() {
  const { club: c, companies, staff } = V, cs = R.courts(c), off = c.courts.filter(x => x.off);
  const about = x => { const a = R.about(c, x.id); return `<td>${none(a.fondo, 'Da indicare')}</td><td>${none({ si: 'Coperto', no: 'Scoperto' }[a.cop], 'Da indicare')}</td><td>${none({ si: 'Comprese', no: 'A parte' }[a.luci], 'Da indicare')}</td>`; };
  return `<button class="link" data-a="go" data-v="circoli">‹ Circoli</button>
 <div class="bar"><h2>${esc(c.name)}</h2><a class="btn" href="/circolo">Apri il gestionale</a></div>
 <section class="card" aria-labelledby="h-sub"><div class="bar"><h3 id="h-sub">Abbonamento</h3>${tag(c)}</div>
  <form data-f="sub"><div class="sub"><label>Inizio<input type="date" name="start" id="sub-start" value="${c.start ?? ''}"></label><label>Scadenza<input type="date" name="end" id="sub-end" value="${c.end ?? ''}"></label><button class="main">Salva</button></div><p class="err" role="alert"></p></form>
  <p class="mut small" style="margin-top:10px">La scadenza è l’ultimo giorno compreso. Per ora è solo un promemoria: passata la data il circolo continua a funzionare. Il gestore vede queste date in Configurazione, Licenza.</p></section>
 <div class="pair"><section class="card" aria-labelledby="h-data"><h3 id="h-data">Dati del circolo</h3>${facts([['Nome', esc(c.name)], ['Indirizzo', none(c.addr)], ['Città', none(c.city)], ['Soci', c.members], ['Persone in anagrafica', c.people]])}</section>
 <section class="card" aria-labelledby="h-staff"><h3 id="h-staff">Accessi del personale</h3><div class="users"><table><thead><tr><th>Nome</th><th>Nome utente</th><th>Ruolo</th></tr></thead><tbody>${staff.map(u => `<tr class="${u.active ? '' : 'off'}"><td>${esc(u.name)}</td><td>${esc(u.login)}</td><td>${ROLES[u.role]}${u.active ? '' : ', disattivato'}</td></tr>`).join('') || '<tr><td colspan="3" class="mut">Nessun accesso</td></tr>'}</tbody></table></div></section></div>
 <section class="card" aria-labelledby="h-courts"><div class="bar"><h3 id="h-courts">Sport e campi</h3><button class="main" data-a="court-new">Nuovo campo</button></div><p>${sports(c)}</p>
  <div class="users"><table><thead><tr><th>Campo</th><th>Sport</th><th>Superficie</th><th>Copertura</th><th>Luci in tariffa</th><th></th></tr></thead><tbody>${cs.map(x => `<tr><td><span class="mini">${pic(x.sp)}</span>${esc(x.n)}</td><td>${x.sp.map(k => SPORTS[k].n).join(', ')}</td>${about(x)}<td><button data-a="court" data-id="${x.id}" aria-label="Modifica ${esc(x.n)}">Modifica</button></td></tr>`).join('')}</tbody></table></div>
  <p class="mut small" style="margin-top:10px">Superficie, copertura e luci le scrive il gestore del circolo.</p>
  ${off.length ? `<h4>Campi tolti</h4><p class="mut">Non si prenotano più; restano nelle prenotazioni passate.</p><div class="row" style="margin-top:10px">${off.map(x => `<button data-a="court-back" data-id="${x.id}">Rimetti in uso ${esc(x.n)}</button>`).join('')}</div>` : ''}</section>
 <div class="pair">${Object.entries(CO.COMPANIES).map(([id, { n }]) => { const x = companies.find(x => x.id === id); return `<section class="card" aria-labelledby="h-${id}"><h3 id="h-${id}">Dati fiscali: ${n.toLowerCase()}</h3>
  ${x.logo ? `<div class="logo"><div class="pic"><img src="/api/companies/logo?id=${id}&amp;v=${x.logo}" alt="Logo: ${esc(x.data.name || n)}"></div></div>` : ''}
  ${CO.GROUPS.map(([g, fs]) => `<h4>${g}</h4>${facts(Object.entries(fs).map(([k, f]) => [f.l, x.data[k] ? esc((f.show ?? String)(x.data[k])) : '<span class="mut">-</span>']))}`).join('')}</section>`; }).join('')}</div>
 <p class="mut small" style="margin-top:12px">Dati del circolo e dati fiscali li compila il gestore in Configurazione. Per correggerli tu, apri il gestionale.</p>`;
}

// ---------- persone registrate ----------
const HOW = {
  passati: c => `Dati passati il ${dayOf(c.at)}`,
  collegata: () => 'Scheda collegata dal circolo',
  trovata: () => 'Il circolo ha già una scheda con questa email; i dati della registrazione non sono ancora passati',
  tolta: c => `Dati passati il ${dayOf(c.at)}; ora il circolo non ha più la scheda`,
  visto: () => 'Il circolo vede solo l’accesso, i dati non sono passati',
};
const NOWHERE = 'Nessun circolo';
/** Nell'elenco si leggono solo i circoli che hanno davvero la sua scheda. */
const has = p => p.clubs.filter(c => ['passati', 'collegata', 'trovata'].includes(c.st));
function vPeople() {
  return `<div class="bar"><h2>Persone registrate</h2><input class="find" id="find" type="search" placeholder="Cerca una persona" aria-label="Cerca per nome, telefono, email o codice fiscale" value="${esc(who)}"></div><p class="mut" style="margin-bottom:12px">Chi ha un accesso da giocatore a TheClub. Le persone inserite solo da un circolo restano nella sua anagrafica e qui non compaiono.</p><div id="list">${vList()}</div>`;
}
function vList() {
  const { people: ps, total } = V;
  if (!ps.length) return `<div class="closed"><h3>${who.trim() ? 'Nessuna persona trovata' : 'Nessuna persona registrata'}</h3>${who.trim() ? '<p class="mut">Controlla la ricerca.</p>' : ''}</div>`;
  return `<div class="users"><table><thead><tr><th>Cognome e nome</th><th>Email o nome utente</th><th>Telefono</th><th>Accesso dal</th><th>Circoli con i suoi dati</th></tr></thead><tbody>${ps.map(p => `<tr class="${p.active ? '' : 'off'}"><td><button class="link" data-a="go" data-v="persona-${p.id}">${esc(p.who)}</button>${p.active ? '' : ' (disattivato)'}</td><td>${esc(p.login)}</td><td>${esc(p.phone)}</td><td>${dayOf(p.since)}</td><td>${has(p).map(c => esc(c.name)).join(', ') || `<span class="mut">${NOWHERE}</span>`}</td></tr>`).join('')}</tbody></table></div>${total > ps.length ? `<p class="mut" style="margin-top:12px">Sono le prime ${ps.length} di ${total}: usa la ricerca per trovare le altre.</p>` : ''}`;
}
const BY = { online: 'Online', circolo: 'Dal circolo', altri: 'Partecipa' };
const outcome = b => b.st !== 'ok' ? { assente: 'Non presentato', tardiva: 'Disdetta tardiva', annullata: 'Annullata' }[b.st] : R.instant(b.date, b.start + b.dur) > Date.now() ? 'In programma' : 'Giocata';
function vPerson() {
  const { person: p, bookings: bs, total } = V, d = p.data;
  return `<button class="link" data-a="go" data-v="persone">‹ Persone registrate</button><div class="bar"><h2>${esc(p.who)}</h2>${p.active ? '' : '<span class="tag vuoto">Accesso disattivato</span>'}</div>
 <div class="pair"><section class="card" aria-labelledby="h-me"><h3 id="h-me">Dati</h3>${facts([['Nome utente', esc(p.login)], ['Accesso dal', dayOf(p.since)], ['Telefono', none(d.phone, '-')], ['Email', none(d.email, '-')], ['Nascita', none([d.birth && itD(d.birth), d.birth_place].filter(Boolean).join(', '), '-')], ['Codice fiscale', none(d.cf, '-')], ['Indirizzo', none([d.address, [d.cap, d.city, d.prov && `(${d.prov})`].filter(Boolean).join(' ')].filter(Boolean).join(', '), '-')]])}</section>
 <section class="card" aria-labelledby="h-in"><h3 id="h-in">Circoli</h3>${p.clubs.length ? `<div class="users wrap"><table><thead><tr><th>Circolo</th><th>I suoi dati</th><th>Categoria</th></tr></thead><tbody>${p.clubs.map(c => `<tr><td><button class="link" data-a="go" data-v="circolo-${c.id}">${esc(c.name)}</button></td><td style="white-space:normal">${HOW[c.st](c)}</td><td>${c.card ? `Socio fino al ${itD(c.card)}` : has(p).includes(c) ? 'Frequentatore' : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut" style="margin-top:8px">I suoi dati non sono passati a nessun circolo: succede alla prima prenotazione.</p>'}</section></div>
 <section class="card" aria-labelledby="h-games"><div class="bar"><h3 id="h-games">Storico delle prenotazioni</h3><span class="mut">${total === 1 ? '1 prenotazione' : total + ' prenotazioni'}</span></div>
 ${bs.length ? `<div class="users"><table><thead><tr><th>Giorno</th><th>Ora</th><th>Circolo</th><th>Campo</th><th>Sport</th><th>Prenotata</th><th>Esito</th></tr></thead><tbody>${bs.map(b => `<tr class="${['annullata', 'tardiva'].includes(b.st) ? 'off' : ''}"><td>${itD(b.date)}</td><td>${hm(b.start)}-${hm(b.start + b.dur)}</td><td>${esc(b.club)}</td><td>${esc(b.court)}</td><td>${SPORTS[b.sport].n}${b.type === 'lezione' ? ', lezione' : ''}</td><td>${BY[b.by]}</td><td>${outcome(b)}</td></tr>`).join('')}</tbody></table></div>${total > bs.length ? `<button data-a="all" style="margin-top:12px">Mostra tutte (${total})</button>` : ''}` : '<p class="mut">Nessuna prenotazione.</p>'}</section>`;
}

// ---------- finestre ----------
const close = '<button type="button" data-a="x">Chiudi</button>';
function vDlg() {
  if (D.k === 'pw') return `<h2 id="dt">Cambia password</h2><form class="login" style="margin:16px 0 0;max-width:none" data-f="password"><input type="text" autocomplete="username" value="${esc(ME.login)}" hidden>
 <label>Password attuale<input type="password" id="p-cur" name="current" autocomplete="current-password" required></label><label>Nuova password, almeno 10 caratteri<input type="password" id="p-new" name="next" autocomplete="new-password" minlength="10" required></label>
 <p class="err" role="alert"></p><div class="row"><button class="main">Salva la nuova password</button>${close}</div></form>`;
  const t = D.t, others = R.courts(V.club).filter(c => c.id !== t.id);
  return `<h2 id="dt">${t.id ? esc(D.title) : 'Nuovo campo'}</h2><div class="f">
  <label>Nome<input id="q-n" maxlength="40" autocomplete="off" placeholder="Per esempio: Padel 4" value="${esc(t.n)}"></label>
  <label>Posizione nel calendario<select id="q-after">${[['', 'Per primo'], ...others.map(c => [c.id, 'Dopo ' + c.n])].map(([k, l]) => `<option value="${esc(k)}"${k === t.after ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
  <h3 id="q-sp">Sport</h3><p class="mut small" style="margin-bottom:8px">Scegline più di uno se sullo stesso campo si gioca a sport diversi.</p><div class="chips" role="group" aria-labelledby="q-sp">${Object.entries(SPORTS).map(([k, s]) => `<button id="q-${k}" data-a="court-sport" data-v="${k}" ${on(t.sp.includes(k))}>${s.n}</button>`).join('')}</div>
  ${D.sure ? '<p class="mut" style="margin-bottom:10px">Non si potrà più prenotare. Le prenotazioni passate restano, e potrai rimetterlo in uso.</p>' : ''}<p id="cerr" class="err" role="alert"></p>
  <div class="row"><button id="q-save" class="main" data-a="court-save">Salva</button>${close}${t.id ? `<button id="q-del" class="danger" data-a="court-del">${D.sure ? 'Sì, togli' : 'Togli il campo'}</button>` : ''}</div>`;
}
function show() { const f = document.activeElement?.id; dlg.innerHTML = vDlg(); if (!dlg.open) dlg.showModal(); if (f) dlg.querySelector('#' + CSS.escape(f))?.focus(); }
function hide() { D = null; if (dlg.open) dlg.close(); }
/** Un rifiuto si legge nella finestra, senza perdere ciò che si è scritto. I campi stanno nella configurazione del circolo. */
async function setCourt(key, value, done) {
  const d = D;
  try { const { cfg } = await call('/api/config', { key, value }); if (V.club) Object.assign(V.club, { courts: cfg.courts, about: cfg.about }); }
  catch (e) { if (!d || D !== d) throw e; d.sure = false; show(); $('#cerr').textContent = e.message; return; }
  hide(); draw(); toast(done);
}

const ACT = {
  go(e) { const h = '#' + e.v; if (location.hash === h) return load(); location.hash = h; },
  all: () => load(true),
  x: hide,
  pw() { D = { k: 'pw' }; show(); },
  async logout() { await call('/api/logout', {}); location.replace('/'); },
  'court-new'() { D = { k: 'court', t: { n: '', sp: [], after: R.courts(V.club).at(-1).id } }; show(); $('#q-n').focus(); },
  court(e) { const cs = R.courts(V.club), i = cs.findIndex(c => c.id === e.id), { id, n, sp } = cs[i]; D = { k: 'court', title: n, t: { id, n, sp: [...sp], after: cs[i - 1]?.id ?? '' } }; show(); },
  'court-sport'(e) { const t = D.t; t.sp = Object.keys(SPORTS).filter(k => (k === e.v) !== t.sp.includes(k)); show(); },
  'court-save': () => setCourt('court', D.t, D.t.id ? 'Campo salvato' : 'Campo aggiunto'),
  'court-del'() { if (!D.sure) { D.sure = true; return show(); } return setCourt('court-del', D.t.id, 'Campo tolto'); },
  'court-back': e => setCourt('court-back', e.id, 'Campo rimesso in uso'),
};
const FORMS = {
  async sub(q) { const { club } = await call(`/api/theclub/clubs/${V.club.id}/subscription`, q); V.club = club; draw(); toast('Abbonamento salvato'); },
  async password(q) { await call('/api/password', q); hide(); toast('Password cambiata'); },
};
/** Un'azione alla volta: un doppio clic non salva due volte. */
let busy = false;
async function act(fn) { if (busy) return; busy = true; try { await fn(); } catch (e) { toast(e.message); } finally { busy = false; } }
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) act(() => ACT[b.dataset.a](b.dataset)); });
document.addEventListener('submit', e => { const f = e.target, k = f.dataset.f; if (!k) return; e.preventDefault(); const err = f.querySelector('.err'); err.textContent = '';
  act(() => FORMS[k](Object.fromEntries(new FormData(f))).catch(x => { if (!f.isConnected) throw x; err.textContent = x.message; })); });
let wait;
document.addEventListener('input', e => { const t = e.target;
  if (t.id === 'find') { who = t.value; clearTimeout(wait); wait = setTimeout(() => load().catch(x => toast(x.message)), 250); }
  else if (t.id === 'q-n') D.t.n = t.value; else if (t.id === 'q-after') D.t.after = t.value; });
dlg.addEventListener('close', () => { D = null; });
const fail = e => { app.innerHTML = `<p class="err" role="alert">${esc(e.message)}</p>`; };
addEventListener('hashchange', () => { hide(); app.innerHTML = '<p class="mut">Caricamento…</p>'; scrollTo(0, 0); load().catch(fail); });

try {
  ME = (await call('/api/me')).user;
  if (!ME?.super || ME.must_change) location.replace('/'); else await load();
} catch (e) { fail(e); }
