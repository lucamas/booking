// Accesso di tutti e registrazione dei giocatori. Il server la mostra in / a chi non è ancora entrato; poi lo stesso indirizzo apre l'app, secondo il ruolo.
import * as CF from './cf.js';
import { today } from './rules.js';
import { picks, picked } from './pic.js';

const app = document.querySelector('#app');
const go = () => location.replace('/');

async function call(path, body) {
  let r;
  try { r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'X-App': '1', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); }
  catch { throw new Error('Connessione assente. Controlla e riprova.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Errore del server. Riprova tra poco.'), { status: r.status });
  return d;
}

const pass = (id, label, attrs) => `<div class="pass"><label for="${id}">${label}</label><input id="${id}" type="password" required ${attrs}><button type="button" aria-controls="${id}" aria-label="Mostra la password">Mostra</button></div>`;

function login() {
  app.innerHTML = `<form><h2>Accedi</h2>
 <label>Nome utente o email<input id="login" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="80" required></label>
 ${pass('password', 'Password', 'autocomplete="current-password"')}
 <p class="err" role="alert"></p><button class="main">Entra</button>
 <button type="button" class="link" data-go="forgot">Hai dimenticato la password?</button>
 <div class="new"><p>È la prima volta che prenoti qui?</p><button type="button" data-go="register">Registrati</button></div></form>`;
  submit(async v => {
    const { user } = await call('/api/login', { login: v('login'), password: v('password') });
    if (user.must_change) choose(user, v('password')); else go();
  });
}

/** Password dimenticata: un codice all'email e si sceglie quella nuova. */
function forgot(email = '') {
  app.innerHTML = `<form><h2>Password dimenticata</h2><p class="mut">Scrivi l’email con cui entri: ti mandiamo un codice per scegliere una nuova password.</p>
 <label>Email<input id="email" type="email" autocomplete="username" maxlength="80" required></label>
 <p class="err" role="alert"></p><button class="main">Invia il codice</button><button type="button" data-go="login">Torna ad Accedi</button></form>`;
  app.querySelector('#email').value = email;
  submit(async v => { const to = v('email').trim(); await call('/api/recover/code', { email: to }); renew(to); });
}
function renew(email) {
  app.innerHTML = `<form><h2>Scegli una nuova password</h2><p class="mut">Se <b>${esc(email)}</b> ha un accesso, riceve ora un codice di 6 cifre. Se non arriva, guarda nella posta indesiderata e controlla di aver scritto l’indirizzo giusto.</p>
 <input id="login" autocomplete="username" hidden>${CODE}
 ${pass('next', 'Nuova password, almeno 10 caratteri', 'autocomplete="new-password" minlength="10" maxlength="200"')}
 <p class="err" role="alert"></p><p class="mut" role="status"></p><button class="main">Salva ed entra</button>
 <div class="row"><button type="button" id="again">Invia un altro codice</button><button type="button" id="back">Cambia email</button></div></form>`;
  const form = app.querySelector('form');
  form.querySelector('#login').value = email;
  submit(async v => { form.querySelector('[role=status]').textContent = ''; await call('/api/recover', { email, code: v('code'), password: v('next') }); go(); });
  resend(form, () => call('/api/recover/code', { email }));
  form.querySelector('#back').addEventListener('click', () => { forgot(email); app.querySelector('#email').focus(); });
  scrollTo(0, 0); form.querySelector('#code').focus();
}
const CODE = `<label>Codice<input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="\\s*(\\d\\s*){6}" title="6 cifre" maxlength="12" required></label>`;
function resend(form, send) {
  const err = form.querySelector('.err'), info = form.querySelector('[role=status]'), again = form.querySelector('#again');
  again.addEventListener('click', async () => {
    again.disabled = true; err.textContent = info.textContent = '';
    try { await send(); info.textContent = 'Codice inviato: vale solo l’ultimo.'; } catch (x) { err.textContent = x.message; }
    again.disabled = false;
  });
}

CF.tidyFields(document);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const txt = (id, label, attrs, w) => `<label${w ? ' class="w"' : ''}>${label}<input id="${id}" required ${attrs}></label>`;
function register() {
  app.innerHTML = `<form class="reg"><h2>Registrati</h2><p class="mut">Tutti i dati sono obbligatori, tranne gli sport. Li conserva TheClub: un circolo li riceve quando prenoti lì per la prima volta.</p>
 <fieldset><legend>Chi sei</legend><div class="f">
  ${txt('surname', 'Cognome', 'autocomplete="family-name" maxlength="60" autocapitalize="words"')}${txt('name', 'Nome', 'autocomplete="given-name" maxlength="60" autocapitalize="words"')}
  <label>Sesso<select id="sex" required><option value="">Scegli</option><option value="F">Femmina</option><option value="M">Maschio</option></select></label>
  ${txt('birth', 'Data di nascita', `type="date" autocomplete="bday" min="1900-01-01" max="${today()}"`)}
  <div class="w combo"><label for="place">Comune o Stato estero di nascita</label><input id="place" required autocomplete="off" spellcheck="false" maxlength="80" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="p-list" placeholder="Scrivi le prime lettere"><div id="p-list" role="listbox" aria-label="Luoghi trovati" hidden></div></div>
  <div class="w tax"><span class="mut small">Codice fiscale, si calcola da solo</span><output id="cf" class="cf"></output></div></div></fieldset>
 <fieldset><legend>Dove abiti</legend><div class="f">
  ${txt('address', 'Via e numero civico', 'autocomplete="street-address" maxlength="120"', 1)}
  <div class="w town">${txt('cap', 'CAP', 'autocomplete="postal-code" maxlength="12"')}${txt('city', 'Comune', 'autocomplete="address-level2" maxlength="80"')}${txt('prov', 'Prov.', 'autocomplete="address-level1" maxlength="2" autocapitalize="characters" class="up" title="EE se abiti all’estero"')}</div></div></fieldset>
 <fieldset aria-describedby="likes-h"><legend>Sport che ti interessano</legend><p class="mut small" id="likes-h">Vedrai solo i campi di questi sport. Se non scegli nulla li vedi tutti; puoi cambiare idea quando vuoi da I miei dati.</p>${picks()}</fieldset>
 <fieldset><legend>Il tuo accesso</legend><div class="f">
  ${txt('phone', 'Telefono', 'type="tel" autocomplete="tel" maxlength="25"', 1)}
  ${txt('email', 'Email, sarà il tuo nome utente', 'type="email" autocomplete="username" maxlength="80" autocapitalize="none" spellcheck="false"', 1)}
  <div class="w">${pass('password', 'Password, almeno 10 caratteri', 'autocomplete="new-password" minlength="10" maxlength="200"')}</div></div></fieldset>
 <p class="err" role="alert"></p><button class="main">Continua</button>
 <button type="button" data-go="login">Ho già un accesso</button></form>`;
  document.body.classList.add('long'); scrollTo(0, 0);
  const $ = id => app.querySelector('#' + id), v = id => $(id).value.trim(), input = $('place'), list = $('p-list');
  let place = null, found = [], sel = -1, timer, n = 0;
  const showCf = () => {
    const cf = CF.compute({ surname: v('surname'), name: v('name'), sex: v('sex'), birth: CF.isBirth(v('birth'), today()) ? v('birth') : '', code: place?.code });
    $('cf').textContent = cf || '–';
  };
  const show = ps => {
    found = ps; if (sel >= ps.length) sel = -1;
    list.innerHTML = ps.map((p, i) => `<div role="option" id="o${i}" data-n="${i}" aria-selected="${i === sel}">${esc(p.label)}</div>`).join('');
    list.hidden = !ps.length; input.setAttribute('aria-expanded', !!ps.length);
    if (sel >= 0) { input.setAttribute('aria-activedescendant', 'o' + sel); $('o' + sel).scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  };
  const choose = p => { clearTimeout(timer); n++; place = { code: p.code, label: p.label }; input.value = p.label; input.setCustomValidity(''); sel = -1; show([]); showCf(); };
  /** Restituisce null se nel frattempo è partita un'altra ricerca. */
  const search = async () => { const me = ++n, { places } = await call('/api/register/places', { q: v('place'), birth: v('birth') }); return me === n ? places : null; };
  const fail = x => { app.querySelector('.err').textContent = x.message; };
  /** Chi scrive il nome intero e passa oltre non deve anche sceglierlo, se è uno solo. */
  const settle = async () => {
    clearTimeout(timer);
    if (place || !v('place')) return;
    const one = (await search())?.filter(p => p.exact);
    if (one && !place) { if (one.length === 1) choose(one[0]); else show([]); }
  };
  input.addEventListener('input', () => {
    place = null; sel = -1; showCf(); clearTimeout(timer); n++; input.setCustomValidity('');
    if (v('place').length < 2) return show([]);
    timer = setTimeout(() => search().then(ps => { if (ps && document.activeElement === input) show(ps); }, fail), 200);
  });
  input.addEventListener('blur', () => { settle().catch(fail); });
  input.addEventListener('keydown', e => {
    if (!found.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : sel < 0 ? 0 : -1) + found.length) % found.length; show(found); }
    else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); choose(found[sel]); }
    else if (e.key === 'Escape') { sel = -1; show([]); }
  });
  list.addEventListener('pointerdown', e => e.preventDefault()); // la casella non perde il fuoco prima della scelta
  list.addEventListener('click', e => { const o = e.target.closest('[data-n]'); if (o) choose(found[o.dataset.n]); });
  for (const k of ['surname', 'name', 'sex', 'birth']) $(k).addEventListener('input', showCf);
  showCf();
  submit(async val => {
    await settle();
    if (!place) { input.setCustomValidity('Scegli il luogo di nascita dall’elenco.'); input.reportValidity(); return; }
    const d = Object.fromEntries(['surname', 'name', 'sex', 'birth', 'address', 'cap', 'city', 'prov', 'phone', 'email'].map(k => [k, v(k)]));
    const data = { ...d, place, password: val('password'), sports: picked(app) };
    await call('/api/register/code', data);
    confirm(app.querySelector('.reg'), data);
  });
}

/** Il codice arrivato per email. Il modulo resta sotto, nascosto, per poter correggere i dati senza riscriverli. */
function confirm(reg, data) {
  reg.hidden = true; document.body.classList.remove('long');
  reg.insertAdjacentHTML('afterend', `<form class="confirm"><h2>Conferma la tua email</h2><p class="mut">Abbiamo inviato un codice di 6 cifre a <b>${esc(data.email)}</b>. Se non lo trovi, guarda anche nella posta indesiderata.</p>
 ${CODE}
 <p class="err" role="alert"></p><p class="mut" role="status"></p><button class="main">Conferma e registrati</button>
 <div class="row"><button type="button" id="again">Invia un altro codice</button><button type="button" id="back">Correggi i dati</button></div></form>`);
  const form = app.querySelector('.confirm'), info = form.querySelector('[role=status]');
  submit(async v => { info.textContent = ''; await call('/api/register', { ...data, code: v('code') }); go(); }, form);
  resend(form, () => call('/api/register/code', data));
  form.querySelector('#back').addEventListener('click', () => { form.remove(); reg.hidden = false; document.body.classList.add('long'); reg.querySelector('#email').focus(); });
  scrollTo(0, 0); form.querySelector('#code').focus();
}

/** Al primo accesso si sceglie la propria password. Dopo aver ricaricato la pagina quella provvisoria va riscritta. */
function choose(user, current = '') {
  app.innerHTML = `<form><h2>Scegli la tua password</h2><p class="mut" id="name"></p>
 <input id="login" autocomplete="username" hidden>
 ${current ? '' : pass('current', 'Password provvisoria', 'autocomplete="current-password"')}
 ${pass('next', 'Nuova password, almeno 10 caratteri', 'autocomplete="new-password" minlength="10" maxlength="200"')}
 <p class="err" role="alert"></p><button class="main">Salva ed entra</button></form>`;
  app.querySelector('#name').textContent = `Ciao ${user.name}, quella che hai usato è provvisoria.`;
  app.querySelector('#login').value = user.login;
  submit(async v => {
    try { await call('/api/password', { current: current || v('current'), next: v('next') }); }
    catch (e) { if (e.status === 401) return login(); throw e; } // accesso scaduto nel frattempo
    go();
  });
  app.querySelector(current ? '#next' : '#current').focus();
}

function submit(send, form = app.querySelector('form')) {
  const err = form.querySelector('.err'), main = form.querySelector('.main');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (main.disabled) return;
    main.disabled = true; err.textContent = '';
    try { await send(id => form.querySelector('#' + id).value); } catch (x) { err.textContent = x.message; }
    main.disabled = false;
  });
}

app.addEventListener('click', e => {
  const to = e.target.closest('[data-go]')?.dataset.go;
  if (to) {
    // L'indirizzo già scritto non si deve riscrivere.
    const typed = app.querySelector('#login, #email')?.value ?? '';
    document.body.classList.remove('long'); ({ login, register, forgot: () => forgot(typed.includes('@') ? typed : '') })[to](); app.querySelector('input').focus({ preventScroll: true }); return; }
  const b = e.target.closest('.pass button'); if (!b) return;
  const i = b.previousElementSibling, shown = i.type === 'password';
  i.type = shown ? 'text' : 'password';
  b.textContent = shown ? 'Nascondi' : 'Mostra';
  b.setAttribute('aria-label', shown ? 'Nascondi la password' : 'Mostra la password');
});

// Chi è già entrato arriva qui solo con una password provvisoria da cambiare.
const me = await call('/api/me').then(r => r.user, () => null);
if (!me) login(); else if (me.must_change) choose(me); else go();
