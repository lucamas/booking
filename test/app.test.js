import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connect, migrate } from '../src/db.js';
import { createApp, firstUser } from '../src/server.js';
import * as R from '../public/rules.js';
import * as CF from '../public/cf.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/test/.test(new URL(url).pathname)) throw new Error('Imposta TEST_DATABASE_URL su un database con "test" nel nome: i test lo svuotano.');

let pool, server, base, boss, desk, anna, marco;
const client = () => {
  let cookie = '';
  const c = async (path, body, headers = {}) => {
    const r = await fetch(base + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { cookie, 'x-app': '1', ...headers } });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: r.status, ...await r.json() };
  };
  c.cookie = () => cookie; c.setCookie = v => { cookie = v; };
  return c;
};
async function enter(login, temp, next) {
  const c = client();
  assert.equal((await c('/api/login', { login, password: temp })).status, 200);
  assert.equal((await c('/api/password', { current: temp, next })).status, 200);
  return c;
}
const D = R.add(R.today(), 5);
const form = o => ({ type: 'gioco', court: 'p1', sport: 'padel', date: D, dates: [o?.date ?? D], start: 600, dur: 90, cat: 'socio', name: 'Rossi', np: 4, ...o });
const state = async (from = D, to = D) => (await desk(`/api/state?from=${from}&to=${to}`));

before(async () => {
  pool = connect(url);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate(pool); await migrate(pool);
  await firstUser(pool, 'capo', 'provvisoria-1');
  await firstUser(pool, 'altro', 'provvisoria-1');
  server = createApp(pool).listen(0); await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
  boss = await enter('capo', 'provvisoria-1', 'password-del-capo');
  const mk = async (login, role, cat = 'socio') => { const r = await boss('/api/users', { login, name: login, role, cat }); assert.equal(r.status, 200); return enter(login, r.temp, 'password-' + login); };
  desk = await mk('segreteria', 'segreteria'); anna = await mk('anna', 'giocatore'); marco = await mk('marco', 'giocatore', 'esterno');
});
after(async () => { server.closeAllConnections(); server.close(); await pool.end(); });

test('ora del circolo, anche nei giorni del cambio d’ora', () => {
  assert.equal(new Date(R.instant('2026-07-01', 600)).toISOString(), '2026-07-01T08:00:00.000Z');
  assert.equal(new Date(R.instant('2026-12-23', 600)).toISOString(), '2026-12-23T09:00:00.000Z');
  assert.equal(new Date(R.instant('2027-03-28', 600)).toISOString(), '2027-03-28T08:00:00.000Z');
  assert.equal(new Date(R.instant('2027-03-28', 60)).toISOString(), '2027-03-28T00:00:00.000Z');
});

test('accesso: serve la password, il primo utente è uno solo, i ruoli contano', async () => {
  const c = client();
  assert.equal((await c('/api/state?from=' + D + '&to=' + D)).status, 401);
  assert.equal((await c('/api/login', { login: 'capo', password: 'sbagliata' })).status, 401);
  assert.equal((await c('/api/login', { login: 'altro', password: 'provvisoria-1' })).status, 401);
  assert.equal((await anna('/api/state?from=' + D + '&to=' + D)).status, 403);
  assert.equal((await anna('/api/bookings', form())).status, 403);
  assert.equal((await desk('/api/config', { key: 'open', value: 0 })).status, 403);
  assert.equal((await desk('/api/users', { login: 'xxx', name: 'x', role: 'gestore', cat: 'socio' })).status, 403);
  assert.equal((await desk('/api/bookings', form(), { 'x-app': '' })).status, 403);
});

test('password provvisoria: non si fa altro finché non si cambia; disattivare chiude la sessione', async () => {
  const r = await desk('/api/users', { login: 'nuovo', name: 'Nuovo', role: 'giocatore', cat: 'socio' }), c = client();
  await c('/api/login', { login: 'nuovo', password: r.temp });
  assert.equal((await c('/api/play')).status, 403);
  assert.equal((await c('/api/password', { current: r.temp, next: 'corta' })).status, 400);
  assert.equal((await c('/api/password', { current: r.temp, next: 'abbastanza-lunga' })).status, 200);
  assert.equal((await c('/api/play')).status, 200);
  assert.equal((await desk('/api/users/' + r.user.id, { ...r.user, active: false })).status, 200);
  assert.equal((await c('/api/play')).status, 401);
});

test('troppi tentativi sbagliati vengono fermati', async () => {
  const c = client(); let r;
  for (let i = 0; i < 9; i++) r = await c('/api/login', { login: 'vittima', password: 'x' });
  assert.equal(r.status, 429);
});

test('venti richieste nello stesso istante: una sola prenotazione', async () => {
  const f = { court: 'p3', sport: 'padel', date: D, start: 720, dur: 90, np: 4 };
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => i % 2 ? anna('/api/play', f) : desk('/api/bookings', form({ court: 'p3', start: 750 }))));
  assert.equal(rs.filter(r => r.status === 200).length, 1);
  assert.ok(rs.every(r => [200, 409].includes(r.status)));
});

test('campo multisport: il calcio occupa il tennis, e i minimi di durata valgono', async () => {
  assert.equal((await desk('/api/bookings', form({ court: 'm1', sport: 'calcio', start: 600, np: 10 }))).status, 200);
  assert.equal((await desk('/api/bookings', form({ court: 'm1', sport: 'tennis', start: 660, dur: 60, np: 2 }))).status, 409);
  assert.equal((await desk('/api/bookings', form({ court: 'm1', sport: 'tennis', start: 690, dur: 60, np: 2 }))).status, 200);
  assert.equal((await desk('/api/bookings', form({ court: 'm1', sport: 'calcio', start: 750, dur: 60, np: 10 }))).status, 400);
  assert.equal((await desk('/api/bookings', form({ court: 't1', sport: 'padel' }))).status, 400);
  assert.equal((await desk('/api/bookings', form({ start: 615 }))).status, 400);
});

test('quote, incassi e restituzioni tornano al centesimo', async () => {
  const cash = async () => Object.values((await state(R.today(), R.today())).cash)[0] || 0, c0 = await cash();
  let { b: [b] } = await desk('/api/bookings', form({ court: 'p2', start: 600 }));
  assert.equal(b.price, 3200);
  b = (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 0, paid: true })).b;
  assert.equal(R.due(b), 2400); assert.equal(await cash() - c0, 800);
  // Spostata alla sera costa di più: chi ha già pagato deve la differenza.
  const m = await desk('/api/bookings/' + b.id, form({ rev: b.rev, court: 'p2', start: 1140 }));
  assert.equal(m.b.price, 4400); assert.equal(R.due(m.b), 3600);
  assert.equal((await desk('/api/bookings/' + b.id, form({ rev: b.rev, court: 'p2', start: 600 }))).status, 409, 'copia vecchia rifiutata');
  assert.equal((await desk('/api/undo', { op: m.op })).status, 200);
  b = (await state()).b.find(x => x.id === b.id);
  assert.equal(b.price, 3200); assert.equal(b.start, 600);
  // Annullata dopo il pagamento: la quota resta visibile finché non viene restituita.
  await desk(`/api/bookings/${b.id}/cancel`, { rev: b.rev });
  b = (await state()).b.find(x => x.id === b.id);
  assert.equal(R.refund(b), 800);
  await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 0, paid: true });
  assert.equal(await cash(), c0);
  assert.equal((await state()).b.find(x => x.id === b.id), undefined);
});

test('chi ha pagato non sparisce riducendo i giocatori', async () => {
  let { b: [b] } = await desk('/api/bookings', form({ court: 'p2', start: 900 }));
  b = (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 3, paid: true })).b;
  assert.equal((await desk('/api/bookings/' + b.id, form({ rev: b.rev, court: 'p2', start: 900, np: 2 }))).status, 409);
});

test('prenotazione fissa: salta le date occupate, si annulla e si ripristina insieme', async () => {
  const w = R.add(D, 14), f = form({ court: 't2', sport: 'tennis', dur: 60, np: 2, start: 1080 });
  await desk('/api/bookings', { ...f, dates: [w] });
  const k = await desk('/api/check', { ...f, weeks: 4 });
  assert.equal(k.free.length, 3); assert.equal(k.busy[0].date, w);
  const s = await desk('/api/bookings', { ...f, dates: k.free });
  assert.equal(s.b.length, 3);
  const r = await desk(`/api/bookings/${s.b[1].id}/cancel`, { rev: 1, following: true });
  assert.equal(r.n, 2);
  assert.equal((await desk('/api/undo', { op: r.op })).n, 2);
  assert.equal((await desk('/api/bookings', { ...f, dates: [k.free[1]] })).status, 409);
});

test('giocatore: vede solo orari occupati, paga la sua tariffa, rispetta i limiti', async () => {
  const f = { court: 's1', sport: 'squash', date: D, start: 600, dur: 60, np: 2 };
  const r = await marco('/api/play', { ...f, cat: 'socio', price: 1, name: 'Altro' });
  assert.equal(r.b.price, 1400); assert.equal(r.b.name, 'marco');
  const seen = (await anna('/api/play')).b.find(b => b.id === 'x' + r.b.id);
  assert.deepEqual(Object.keys(seen).sort(), ['court', 'date', 'dur', 'id', 'st', 'start']);
  assert.equal((await anna(`/api/play/${r.b.id}/cancel`, {})).status, 404);
  assert.equal((await anna('/api/play', { ...f, start: 720, dur: 90 })).status, 400, 'squash non allungabile');
  assert.equal((await anna('/api/play', { ...f, date: R.add(R.today(), 15) })).status, 400);
  assert.equal((await anna('/api/play', { ...f, date: R.add(R.today(), -1) })).status, 400);
  assert.equal((await marco(`/api/play/${r.b.id}/cancel`, {})).late, false);
});

test('disdetta tardiva: libera il campo ma la quota resta dovuta', async () => {
  await boss('/api/config', { key: 'free', value: 720 });
  const f = { court: 's1', sport: 'squash', date: D, start: 900, dur: 60, np: 2 }, r = await anna('/api/play', f);
  assert.equal((await anna(`/api/play/${r.b.id}/cancel`, { late: false })).status, 409);
  assert.equal((await anna(`/api/play/${r.b.id}/cancel`, { late: true })).late, true);
  assert.equal((await marco('/api/play', f)).status, 200);
  assert.equal(R.due((await state()).b.find(b => b.id === r.b.id)), 1000);
  await boss('/api/config', { key: 'free', value: 24 });
});

test('impostazioni: valori sbagliati rifiutati, chiusure rispettate', async () => {
  for (const [key, value] of [['open', 1380], ['open', 485], ['sp.padel.gs', -1], ['sp.padel.gs', null], ['sp.__proto__.dur', 60], ['courts.zz', 'x'], ['boh', 1]])
    assert.equal((await boss('/api/config', { key, value })).status, 400, key);
  const x = R.add(D, 3);
  await boss('/api/config', { key: 'close-add', value: x });
  assert.equal((await desk('/api/bookings', form({ dates: [x] }))).status, 409);
  assert.equal((await anna('/api/play', { court: 's1', sport: 'squash', date: x, start: 600, dur: 60, np: 2 })).status, 409);
});

test('nomi di circolo e campi: li cambia solo il gestore e le prenotazioni restano al loro posto', async () => {
  const { b: [b] } = await desk('/api/bookings', form({ court: 'p2', start: 1260 }));
  assert.equal((await desk('/api/config', { key: 'courts.p2', value: 'Centrale' })).status, 403);
  assert.equal((await boss('/api/config', { key: 'courts.p2', value: '   ' })).status, 400);
  assert.equal((await boss('/api/config', { key: 'courts.p2', value: ' Centrale ' })).status, 200);
  assert.equal((await boss('/api/config', { key: 'name', value: 'Circolo Nuovo' })).status, 200);
  const s = await state();
  assert.equal(s.cfg.name, 'Circolo Nuovo'); assert.equal(s.cfg.courts.p2, 'Centrale');
  assert.equal(s.b.find(x => x.id === b.id).court, 'p2');
  assert.equal((await anna('/api/play')).cfg.courts.p2, 'Centrale');
});

test('se non è cambiato nulla il calendario non viene riletto, altrimenti sì', async () => {
  const p = `/api/state?from=${D}&to=${D}`, a = await desk(p), g = await anna('/api/play');
  assert.deepEqual(await desk(p + '&v=' + a.v), { status: 200, same: true });
  assert.deepEqual(await anna('/api/play?v=' + g.v), { status: 200, same: true });
  assert.equal((await desk('/api/bookings', form({ court: 'p1', start: 1200 }))).status, 200);
  assert.ok((await desk(p + '&v=' + a.v)).b.length > a.b.length);
  assert.ok((await anna('/api/play?v=' + g.v)).b);
});

test('codice fiscale: calcolo, controllo e omocodia', () => {
  const c = (surname, name, sex, birth, code) => CF.compute({ surname, name, sex, birth, code });
  assert.equal(c('Rossi', 'Mario', 'M', '1980-01-01', 'H501'), 'RSSMRA80A01H501U');
  assert.equal(c('Rossi', 'Maria', 'F', '1980-01-01', 'H501').slice(0, 11), 'RSSMRA80A41');
  assert.equal(c('Fo', 'Gianfranco', 'M', '1999-12-31', 'Z112').slice(0, 11), 'FOXGFR99T31');
  assert.equal(c('D’Àngelo', 'Al', 'M', '2001-05-09', 'F205').slice(0, 11), 'DNGLAX01E09');
  assert.equal(c('Rossi', 'Mario', 'M', '1980-01-01', ''), '');
  assert.ok(!CF.valid('RSSMRA80A01H501A'));
  const omo = 'RSSMRA80A01H50M', full = omo + CF.check(omo);
  assert.ok(CF.valid(full)); assert.ok(CF.matches(full, 'RSSMRA80A01H501U')); assert.ok(!CF.matches(full, 'RSSMRA80A01H502V'));
});

test('persone: inserimento, codice calcolato dal server, doppioni, ricerca ed eliminazione', async () => {
  const find = async q => (await desk('/api/people/search', { q })).people;
  assert.equal((await anna('/api/people/search', { q: '' })).status, 403);
  assert.equal((await anna('/api/people', { surname: 'X', name: 'Y' })).status, 403);
  const [roma] = (await desk('/api/places', { q: 'roma', birth: '1980-01-01' })).places;
  assert.equal(roma.code, 'H501');
  const mario = { surname: ' De  Rossi ', name: 'Mario', sex: 'M', birth: '1980-01-01', place: roma, phone: '+39 333 123 4567', email: 'mario@example.com' };
  const r = await desk('/api/people', mario), p = r.person;
  assert.equal(r.status, 200); assert.equal(p.surname, 'De Rossi'); assert.equal(p.cf, 'DRSMRA80A01H501S'); assert.equal(p.birth, '1980-01-01');
  assert.equal((await desk('/api/people', mario)).status, 409);
  for (const bad of [{ surname: '' }, { name: '123' }, { birth: '2999-01-01' }, { birth: '1980-02-30' }, { place: { code: 'H501', label: 'Milano (MI)' } }, { email: 'mario' }, { cf: 'RSSMRA80A01H501A' }, { sex: 'X' }])
    assert.equal((await desk('/api/people', { ...mario, ...bad })).status, 400, JSON.stringify(bad));
  // Bastano nome e cognome: il codice resta vuoto e più persone possono averlo vuoto.
  for (const name of ['Uno', 'Due']) assert.equal((await desk('/api/people', { surname: 'Incompleto', name })).person.cf, '');
  for (const q of ['rossi mario', 'DRSMRA80', '3331234567', '333 123', 'mario@example']) assert.equal((await find(q))[0]?.id, p.id, q);
  assert.equal((await find('100%')).length, 0);
  const u = await desk('/api/people/' + p.id, { ...p, cf: '', birth: '1981-01-01' });
  assert.equal(u.person.cf.slice(6, 8), '81');
  assert.equal((await desk('/api/people/' + p.id, { ...p })).status, 409, 'copia vecchia rifiutata');
  assert.equal((await desk(`/api/people/${p.id}/delete`, { rev: u.person.rev })).status, 200);
  assert.equal((await find('de rossi')).length, 0);
  assert.ok(!JSON.stringify((await pool.query('SELECT * FROM audit')).rows).includes('DRSMRA'), 'il registro non conserva i dati personali');
});

test('luoghi: il comune di allora prima di quello di oggi, e gli Stati esteri', async () => {
  const find = async (q, birth) => (await desk('/api/places', { q, birth })).places;
  assert.equal((await find('sovizzo', '2000-01-01'))[0].code, 'I879');
  assert.equal((await find('sovizzo', '2025-01-01'))[0].code, 'M436');
  assert.equal((await find('forli'))[0].label, 'Forlì (FC)');
  assert.ok((await find('cina')).some(p => p.code === 'Z210'));
  assert.equal((await find('samone')).filter(p => p.exact).length, 2);
});

test('chi prenota dall’anagrafica: nome della scheda, correzioni riportate, eliminazione senza perdere la prenotazione', async () => {
  const add = async o => (await desk('/api/people', { surname: 'Longhi', name: 'Ada', phone: '333 000 1111', ...o })).person;
  assert.equal((await desk('/api/people', { surname: 'A', name: 'B', prov: '1x' })).status, 400);
  let p = await add({ address: 'Via  Roma 1', cap: '24121', city: 'Bergamo', prov: 'bg' });
  assert.deepEqual([p.address, p.cap, p.city, p.prov], ['Via Roma 1', '24121', 'Bergamo', 'BG']);
  const w = R.add(D, 40), row = async id => (await state(w, w)).b.find(x => x.id === id), f = form({ date: w, start: 600, person: p.id, name: 'altro', phone: p.phone });
  let { b: [b] } = await desk('/api/bookings', f);
  assert.equal(b.name, 'Longhi Ada'); assert.equal(b.pl[0].n, 'Longhi Ada'); assert.equal(b.person, p.id);
  assert.equal((await desk('/api/bookings', { ...f, start: 900, person: 999999 })).status, 409);
  b = (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 0, paid: true })).b;
  // Una correzione alla scheda arriva alla prenotazione, senza toccare i pagamenti.
  p = (await desk('/api/people/' + p.id, { ...p, surname: 'Longo', phone: '333 000 2222' })).person;
  b = await row(b.id);
  assert.equal(b.name, 'Longo Ada'); assert.equal(b.phone, '333 000 2222'); assert.equal(b.pl[0].paid, 800);
  // Annullata, persona eliminata, poi ripristinata: torna senza collegamento.
  const c = await desk(`/api/bookings/${b.id}/cancel`, { rev: b.rev });
  assert.equal((await desk(`/api/people/${p.id}/delete`, { rev: p.rev })).status, 200);
  assert.equal((await desk('/api/undo', { op: c.op })).status, 200);
  b = await row(b.id);
  assert.equal(b.name, 'Longo Ada'); assert.equal(b.person, null);
  // Cambiare a mano il primo nome scioglie il collegamento.
  const q = await add(), { b: [d] } = await desk('/api/bookings', { ...f, start: 900, person: q.id });
  assert.equal((await desk(`/api/bookings/${d.id}/player`, { rev: d.rev, i: 1, n: 'Ospite' })).b.person, q.id);
  assert.equal((await desk(`/api/bookings/${d.id}/player`, { rev: d.rev + 1, i: 0, n: 'Altra' })).b.person, null);
  assert.equal((await anna('/api/people/' + q.id)).status, 403);
});

test('scadenza della tessera', () => {
  assert.equal(R.cardEnd('2026-12-23', 12), '2027-12-22');
  assert.equal(R.cardEnd('2027-01-01', 12), '2027-12-31');
  assert.equal(R.cardEnd('2028-02-29', 12), '2029-02-28');
  assert.equal(R.cardEnd('2027-01-31', 1), '2027-02-28');
  assert.equal(R.cardEnd('2027-03-01', 1), '2027-03-31');
});

test('tessere: chi la compra diventa socio, alla scadenza o se annullata torna frequentatore', async () => {
  const t0 = R.today(), cash = async () => Object.values((await state(t0, t0)).cash)[0] || 0, c0 = await cash();
  const add = async name => (await desk('/api/people', { surname: 'Tesserato', name })).person, get = async id => (await desk('/api/people/' + id)).person;
  assert.equal((await desk('/api/card-types', { name: 'Adulto', price: 12000, months: 12 })).status, 403);
  for (const bad of [{ name: '' }, { price: -1 }, { price: 1.5 }, { months: 0 }, { months: 61 }]) assert.equal((await boss('/api/card-types', { name: 'Adulto', price: 12000, months: 12, ...bad })).status, 400);
  const { type } = await boss('/api/card-types', { name: 'Adulto', price: 12000, months: 12 });
  const p = await add('Uno'), sale = o => { const s = o?.start ?? t0; return { person: p.id, type: type.id, start: s, price: 12000, end: R.cardEnd(s, 12), ...o }; };
  assert.equal(p.card, null);
  assert.equal((await anna('/api/memberships', sale())).status, 403);
  assert.equal((await desk('/api/memberships', sale({ price: 1 }))).status, 409, 'costo diverso da quello visto');
  assert.equal((await desk('/api/memberships', sale({ start: R.add(t0, -400) }))).status, 400, 'già scaduta');
  // Due vendite nello stesso istante: una sola tessera, un solo incasso.
  const rs = await Promise.all([1, 2, 3, 4].map(() => desk('/api/memberships', sale())));
  assert.deepEqual(rs.map(r => r.status).sort(), [200, 409, 409, 409]);
  const m = rs.find(r => r.status === 200).card, end = R.cardEnd(t0, 12);
  assert.equal((await get(p.id)).card, end); assert.equal(await cash() - c0, 12000);
  // Il rinnovo parte dal giorno dopo; il nuovo costo non tocca le tessere vendute.
  await boss('/api/card-types/' + type.id, { ...type, price: 15000 });
  const next = await desk('/api/memberships', sale({ start: R.add(end, 1), price: 15000 }));
  assert.equal(next.status, 200); assert.equal((await get(p.id)).card, end); assert.equal((await get(p.id)).card_last, next.card.end);
  const list = (await desk('/api/memberships/search', { q: 'tesserato uno' })).cards;
  assert.deepEqual(list.map(x => x.price), [15000, 12000]);
  // Annullate: denaro restituito una volta sola, di nuovo frequentatore.
  for (const x of [m, next.card]) assert.equal((await desk(`/api/memberships/${x.id}/cancel`, {})).status, 200);
  assert.equal((await desk(`/api/memberships/${m.id}/cancel`, {})).status, 409);
  assert.equal(await cash(), c0); assert.equal((await get(p.id)).card, null);
  // Scaduta ieri: di nuovo frequentatore, senza che nessuno faccia nulla.
  const q = await add('Due'); await desk('/api/memberships', sale({ person: q.id, price: 15000 }));
  await pool.query('UPDATE memberships SET start_date = start_date - 400, end_date = $2 WHERE person_id = $1', [q.id, R.add(t0, -1)]);
  assert.equal((await get(q.id)).card, null);
  // Eliminata la persona, la vendita resta senza nome. Fuori vendita: non si vende più.
  assert.equal((await desk(`/api/people/${q.id}/delete`, { rev: q.rev })).status, 200);
  assert.ok((await desk('/api/memberships/search', { q: '' })).cards.some(x => x.person === null && x.who === null));
  assert.equal(await cash() - c0, 15000);
  await boss('/api/card-types/' + type.id, { ...type, active: false });
  assert.equal((await desk('/api/memberships', sale())).status, 409);
});

test('l’aggiornamento conserva i dati già inseriti', async () => {
  const n = (await pool.query('SELECT count(*) AS n FROM bookings')).rows[0].n;
  await pool.query('ALTER TABLE payments DROP COLUMN membership_id; DELETE FROM payments WHERE booking_id IS NULL; DROP TABLE memberships, card_types; ALTER TABLE bookings DROP COLUMN person_id; DROP TABLE people; DELETE FROM schema_version WHERE v >= 2');
  await migrate(pool);
  assert.equal((await pool.query('SELECT count(*) AS n FROM bookings')).rows[0].n, n);
  assert.equal((await desk('/api/people/search', { q: '' })).total, 0);
});
