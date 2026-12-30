import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connect, migrate } from '../src/db.js';
import { createApp, firstUser, firstSuper } from '../src/server.js';
import { codeMail } from '../src/mail.js';
import * as R from '../public/rules.js';
import * as CF from '../public/cf.js';
import * as CO from '../public/company.js';
import * as P from '../public/printer.js';
import { OWNED } from '../src/api.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/test/.test(new URL(url).pathname)) throw new Error('Imposta TEST_DATABASE_URL su un database con "test" nel nome: i test lo svuotano.');

let pool, server, base, boss, desk, anna, marco;
const mails = []; let mailDown = false;
const mail = async m => { if (mailDown) throw new Error('prova'); mails.push(m); };
/** Chiede il codice e si registra con quello arrivato. */
const signUp = async (c, f) => { const r = await c('/api/register/code', f); return r.status === 200 ? c('/api/register', { ...f, code: mails.findLast(m => m.to === f.email.toLowerCase()).subject.slice(0, 6) }) : r; };
/** Una tessera si vende solo con la scheda completa: nelle prove che riguardano altro si completa qui. */
const fill = id => pool.query(`UPDATE people SET birth = coalesce(birth, '1980-01-01'), birth_code = 'A794', birth_place = 'Bergamo (BG)', cf = CASE WHEN cf = '' THEN 'PROVA' || id ELSE cf END, address = 'Via Prova 1', cap = '24100', city = 'Bergamo', prov = 'BG', email = CASE WHEN email = '' THEN 'prova' || id || '@example.com' ELSE email END WHERE id = $1 AND (address = '' OR email = '')`, [id]);
const client = () => {
  let cookie = '';
  const c = async (path, body, headers = {}) => {
    if (path === '/api/memberships' && body && !body.details && !body.asIs) await fill(body.person);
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
/** Un server a parte per una prova: gli invii di codici hanno un limite per indirizzo, usato anche dalle altre. */
async function apart(t) {
  const was = base, app = createApp(pool, { mail }).listen(0); await new Promise(ok => app.once('listening', ok));
  base = `http://localhost:${app.address().port}`; t.after(() => { base = was; app.close(); });
}
/** Una prenotazione del giocatore c, che ha letto l'avviso sulla condivisione dei dati. */
const plays = (c, start, o) => c('/api/play', { court: 's1', sport: 'squash', date: R.add(R.today(), 13), start, dur: 60, np: 2, share: true, ...o });
const D = R.add(R.today(), 5);
const form = o => ({ type: 'gioco', court: 'p1', sport: 'padel', date: D, dates: [o?.date ?? D], start: 600, dur: 90, name: 'Rossi', np: 4, ...o });
const state = async (from = D, to = D) => (await desk(`/api/state?from=${from}&to=${to}`));

/** Una lezione inserita prima di maestri e tariffe: solo la descrizione. */
const oldLesson = async ({ court, sport, date, start, dur, name }) => {
  const { id } = (await pool.query(`INSERT INTO bookings (court, sport, date, start_min, dur, type, name, cat, price, pl) VALUES ($1,$2,$3,$4,$5,'lezione',$6,'esterno',0,'[]') RETURNING id`, [court, sport, date, start, dur, name])).rows[0];
  return (await state(date, date)).b.find(b => b.id === id);
};
/** Tessera gratuita da oggi: la persona diventa socia. */
async function makeMember(person) {
  const start = R.today(), end = R.add(start, 100), { type } = await boss('/api/card-types', { name: 'Prova ' + person.id, price: 0, expires: end });
  const r = await desk('/api/memberships', { person: person.id, type: type.id, start, price: 0, end }); assert.equal(r.status, 200); return r.card;
}
/** Ricarica di un frequentatore, com'era possibile prima che il conto crediti fosse solo per i soci. */
async function oldTopup(person, paid, fisc = false) {
  const { rows: [k] } = await pool.query("INSERT INTO credit_moves (key, person_id, kind, amount, paid, company, user_id) SELECT gen_random_uuid(), $1, 'ricarica', $2, $2, 'fiscale', min(id) FROM users RETURNING id", [person.id, paid]);
  await pool.query("INSERT INTO payments (credit_id, amount, user_id, company, fisc) SELECT $1, $2, min(id), 'fiscale', $3 FROM users", [k.id, paid, fisc]);
  return k;
}

const total = cash => Object.values(cash).flatMap(Object.values).reduce((s, n) => s + n, 0);

before(async () => {
  pool = connect(url);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate(pool); await migrate(pool);
  await firstUser(pool, 'capo', 'provvisoria-1');
  await firstUser(pool, 'altro', 'provvisoria-1');
  server = createApp(pool, { mail }).listen(0); await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
  boss = await enter('capo', 'provvisoria-1', 'password-del-capo');
  // Il primo accesso è un gestore come gli altri: i campi non li decide.
  const capo = (await boss('/api/users')).users.find(u => u.login === 'capo'); assert.equal(capo.role, 'gestore'); assert.equal(capo.super, false);
  assert.equal((await boss('/api/config', { key: 'court', value: { n: 'Extra', sp: ['padel'], after: '' } })).status, 403);
  const mk = async (login, role, person = null) => { const r = await boss('/api/users', { login, name: login, role, person }); assert.equal(r.status, 200); return enter(login, r.temp, 'password-' + login); };
  desk = await mk('segreteria', 'segreteria'); 
  marco = await mk('marco', 'giocatore', (await boss('/api/people', { phone: '333 000 0009', surname: 'Esterno', name: 'Marco' })).person.id);
  // Anna è socia: il suo accesso è collegato a una scheda con la tessera.
  const { person } = await boss('/api/people', { phone: '333 000 0000', surname: 'Socia', name: 'Anna' }), start = R.today(), expires = R.add(start, 100);
  const { type } = await boss('/api/card-types', { name: 'Iniziale', price: 0, expires });
  assert.equal((await boss('/api/memberships', { person: person.id, type: type.id, start, price: 0, end: expires })).status, 200);
  anna = await mk('anna', 'giocatore', person.id);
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
  assert.equal((await desk('/api/bookings', form({ court: 'm1', sport: 'calcio', start: 600, np: 1 }))).status, 200);
  assert.equal((await desk('/api/bookings', form({ court: 'm1', sport: 'tennis', start: 660, dur: 60, np: 2 }))).status, 409);
  assert.equal((await desk('/api/bookings', form({ court: 'm1', sport: 'tennis', start: 690, dur: 60, np: 2 }))).status, 200);
  assert.equal((await desk('/api/bookings', form({ court: 'm1', sport: 'calcio', start: 750, dur: 60, np: 1 }))).status, 400);
  assert.equal((await desk('/api/bookings', form({ court: 't1', sport: 'padel' }))).status, 400);
  assert.equal((await desk('/api/bookings', form({ start: 615 }))).status, 400);
});

test('calcio a 5: quota unica, e le prenotazioni in dieci quote si adeguano solo se intatte', async () => {
  const d = R.add(D, 40), mk = async start => (await desk('/api/bookings', form({ court: 'm2', sport: 'calcio', date: d, start, np: 1, name: 'Squadra' }))).b[0];
  const get = async id => (await state(d, d)).b.find(b => b.id === id), ten = [{ n: 'Squadra', paid: 0 }, ...Array.from({ length: 9 }, () => ({ n: '', paid: 0 }))];
  const a = await mk(600), paid = await mk(690), named = await mk(780), back = await mk(870);
  assert.deepEqual(R.shares(a), [a.price]);
  assert.equal((await desk('/api/bookings', form({ court: 'm2', sport: 'calcio', date: d, start: 960, np: 10 }))).status, 400);
  await pool.query('UPDATE bookings SET pl = $2 WHERE id = ANY($1)', [[a.id, paid.id, named.id, back.id], JSON.stringify(ten)]);
  const pay = (b, body) => desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, ...body });
  const p1 = (await pay(paid, { i: 3, paid: true })).b; assert.equal(p1.pl[3].paid, R.shares(p1)[3]);
  await desk(`/api/bookings/${named.id}/player`, { rev: named.rev, i: 1, n: 'Ospite' });
  const b1 = (await pay(back, { i: 0, paid: true })).b; await pay(b1, { i: 0, paid: false });
  const c0 = (await state(R.today(), R.today())).cash;
  await pool.query('DELETE FROM schema_version WHERE v >= 35'); await migrate(pool);
  const now = await get(a.id); assert.deepEqual([now.pl, now.price, R.due(now)], [[{ n: 'Squadra', paid: 0 }], a.price, a.price]);
  assert.deepEqual(await get(paid.id), p1); assert.equal((await get(named.id)).pl[1].n, 'Ospite'); assert.equal((await get(back.id)).pl.length, 10);
  assert.deepEqual((await state(R.today(), R.today())).cash, c0);
  // Quella rimasta in dieci quote si sposta senza perdere i pagamenti.
  const moved = await desk('/api/bookings/' + paid.id, form({ court: 'm2', sport: 'calcio', date: R.add(d, 1), start: 690, np: 10, name: 'Squadra', rev: p1.rev }));
  assert.equal(moved.status, 200); assert.deepEqual(moved.b.pl, p1.pl);
});

test('quote, incassi e restituzioni tornano al centesimo', async () => {
  const cash = async () => total((await state(R.today(), R.today())).cash), c0 = await cash();
  let { b: [b] } = await desk('/api/bookings', form({ court: 'p2', start: 600 }));
  assert.equal(b.price, 4000);
  b = (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 0, paid: true })).b;
  assert.equal(R.due(b), 3000); assert.equal(await cash() - c0, 1000);
  // Spostata alla sera costa di più: chi ha già pagato deve la differenza.
  const m = await desk('/api/bookings/' + b.id, form({ rev: b.rev, court: 'p2', start: 1140 }));
  assert.equal(m.b.price, 5600); assert.equal(R.due(m.b), 4600);
  assert.equal((await desk('/api/bookings/' + b.id, form({ rev: b.rev, court: 'p2', start: 600 }))).status, 409, 'copia vecchia rifiutata');
  assert.equal((await desk('/api/undo', { op: m.op })).status, 200);
  b = (await state()).b.find(x => x.id === b.id);
  assert.equal(b.price, 4000); assert.equal(b.start, 600);
  // Annullata dopo il pagamento: la quota resta visibile finché non viene restituita.
  await desk(`/api/bookings/${b.id}/cancel`, { rev: b.rev });
  b = (await state()).b.find(x => x.id === b.id);
  assert.equal(R.refund(b), 1000);
  await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 0, paid: true });
  assert.equal(await cash(), c0);
  assert.equal((await state()).b.find(x => x.id === b.id), undefined);
});

test('luce: si aggiunge dopo il pagamento e resta da incassare solo la differenza', async () => {
  const d = R.add(D, 45), f = form({ court: 'p2', date: d }); // padel: luce 4 euro, compresa dalle 17
  const cash = async () => total((await state(R.today(), R.today())).cash), c0 = await cash();
  let { b: [b] } = await desk('/api/bookings', f);
  const go = async (path, body) => { const r = await desk(`/api/bookings/${b.id}${path}`, { rev: b.rev, ...body }); assert.equal(r.status, 200); b = r.b; };
  assert.deepEqual([b.price, b.light], [4000, 0]);
  await go('/pay', { all: true }); assert.equal(R.isPaid(b), true);
  await go('/light', { on: true });
  assert.deepEqual([b.price, b.light, R.due(b), R.isPaid(b)], [4400, 400, 400, false]); assert.equal(await cash() - c0, 4000);
  await go('/light', { on: true }); assert.equal(b.price, 4400, 'non si aggiunge due volte');
  await go('/pay', { all: true }); assert.equal(R.isPaid(b), true); assert.equal(await cash() - c0, 4400);
  // Spostata in un'altra ora di giorno la luce resta; con il ripristino torna tutto com'era.
  const m = await desk('/api/bookings/' + b.id, { ...f, rev: b.rev, start: 690 });
  assert.deepEqual([m.b.price, m.b.light], [4400, 400]);
  assert.equal((await desk('/api/undo', { op: m.op })).status, 200);
  b = (await state(d, d)).b[0]; assert.deepEqual([b.start, b.price, b.light, b.light_set], [600, 4400, 400, true]);
  await go('/light', { on: false }); assert.deepEqual([b.price, b.light, R.refund(b)], [4000, 0, 400]);
  assert.equal((await anna(`/api/bookings/${b.id}/light`, { rev: b.rev, on: true })).status, 403);
  // Di sera è già compresa. Tolta a mano, non torna da sola cambiando orario.
  b = (await desk('/api/bookings', { ...f, start: 1140 })).b[0]; assert.deepEqual([b.price, b.light], [5600, 400]);
  await go('/light', { on: false }); assert.equal(b.price, 5200);
  await go('', { ...f, rev: b.rev, start: 1170 }); assert.deepEqual([b.price, b.light], [5200, 0]);
  // Senza costo in Configurazione non c'è nulla da aggiungere; una lezione non ha importi.
  const { b: [s] } = await desk('/api/bookings', form({ court: 's1', sport: 'squash', date: d, dur: 60, np: 2 }));
  assert.equal((await desk(`/api/bookings/${s.id}/light`, { rev: s.rev, on: true })).status, 400);
  const l = await oldLesson(form({ court: 'p3', date: d, start: 1140 }));
  assert.equal(l.light, 0); assert.equal((await desk(`/api/bookings/${l.id}/light`, { rev: l.rev, on: true })).status, 409);
  // L'aggiornamento riconosce la luce già compresa nelle prenotazioni di sera, senza cambiare i prezzi.
  const { b: [e] } = await desk('/api/bookings', { ...f, court: 'p1', start: 1140 });
  await pool.query('ALTER TABLE bookings DROP COLUMN light, DROP COLUMN light_set; DELETE FROM schema_version WHERE v >= 12'); await migrate(pool);
  const after = (await state(d, d)).b, of = x => { const y = after.find(z => z.id === x.id); return [y.price, y.light]; };
  assert.deepEqual(of(e), [5600, 400]); assert.deepEqual(of(s), [s.price, 0]); assert.deepEqual(of(l), [0, 0]);
});

test('lezioni inserite prima delle tariffe: si segnano pagate, senza importi negli incassi', async () => {
  const d = R.add(D, 52), f = form({ type: 'lezione', court: 't1', sport: 'tennis', date: d, start: 600, dur: 60, name: 'Lezione Paolo' });
  let b = await oldLesson(f);
  assert.equal(R.isPaid(b), false); assert.equal(R.due(b), 0);
  const cash = (await state(R.today(), R.today())).cash;
  b = (await desk(`/api/bookings/${b.id}/lesson-paid`, { rev: b.rev, paid: true })).b;
  assert.equal(R.isPaid(b), true); assert.deepEqual((await state(R.today(), R.today())).cash, cash);
  // Resta pagata se si sposta o si ripristina, ma non può diventare una prenotazione normale.
  const m = await desk('/api/bookings/' + b.id, { ...f, rev: b.rev, start: 660 });
  assert.equal(m.b.paid, true);
  assert.equal((await desk('/api/bookings/' + b.id, { ...f, rev: m.b.rev, type: 'gioco', np: 2 })).status, 409);
  assert.equal((await desk('/api/undo', { op: m.op })).status, 200);
  b = (await state(d, d)).b[0];
  assert.deepEqual([b.start, b.paid], [600, true]);
  b = (await desk(`/api/bookings/${b.id}/lesson-paid`, { rev: b.rev, paid: false })).b;
  assert.equal(R.isPaid(b), false);
  assert.equal((await anna(`/api/bookings/${b.id}/lesson-paid`, { rev: b.rev, paid: true })).status, 403);
  // Vale solo per le lezioni.
  const { b: [g] } = await desk('/api/bookings', form({ date: d }));
  assert.equal((await desk(`/api/bookings/${g.id}/lesson-paid`, { rev: g.rev, paid: true })).status, 409);
});

test('articoli: elenco del gestore, venduti sul conto di un solo giocatore', async () => {
  const d = R.add(D, 46), today = R.today(), f = form({ court: 'p2', date: d, person: null }), cash = async () => total((await state(today, today)).cash), c0 = await cash();
  assert.equal((await desk('/api/articles', { name: 'Acqua', price: 100 })).status, 403);
  for (const x of [{ name: ' ' }, { price: 0 }, { price: 1.5 }, { price: null }]) assert.equal((await boss('/api/articles', { name: 'Acqua', price: 100, ...x })).status, 400);
  const acqua = (await boss('/api/articles', { name: ' Acqua ', price: 100 })).article, palle = (await boss('/api/articles', { name: 'Palline', price: 650 })).article;
  assert.equal((await boss('/api/articles', { name: 'acqua', price: 200 })).status, 409, 'nome doppio');
  assert.deepEqual((await desk('/api/articles')).articles.map(a => a.name), ['Acqua', 'Palline']);
  assert.equal((await anna('/api/articles')).status, 403);
  let { b: [b] } = await desk('/api/bookings', f);
  const go = async (path, body, status = 200) => { const r = await desk(`/api/bookings/${b.id}${path}`, { rev: b.rev, ...body }); assert.equal(r.status, status); if (r.b) b = r.b; }, one = (a, q) => ({ id: a.id, q, price: a.price });
  await go('/pay', { i: 1, paid: true });
  await go('/sell', { i: 1, items: [one(acqua, 2), one(palle, 1)] }); await go('/sell', { i: 1, items: [one(acqua, 1)] });
  assert.deepEqual(R.shares(b), [1000, 1950, 1000, 1000]); assert.equal(b.price, 4000); assert.equal(R.due(b), 3950); assert.equal(R.courtDue(b), 3000);
  assert.deepEqual(b.pl[1].art.map(x => x.q), [3, 1]);
  await go('/sell', { i: 1, items: [] }, 400); await go('/sell', { i: 1, items: [one(acqua, 0)] }, 400); await go('/sell', { i: 4, items: [one(acqua, 1)] }, 400);
  assert.equal((await anna(`/api/bookings/${b.id}/sell`, { rev: b.rev, i: 0, items: [one(acqua, 1)] })).status, 403);
  // Un nuovo prezzo non tocca il venduto, e chi vede ancora quello vecchio deve ricontrollare.
  await boss('/api/articles/' + acqua.id, { name: 'Acqua', price: 150 });
  await go('/sell', { i: 0, items: [one(acqua, 1)] }, 409);
  assert.equal(R.shares(b)[1], 1950);
  // Il conto resta sul posto cambiando nome o orario; un giocatore con articoli non sparisce.
  await go('/player', { i: 1, n: 'Ospite' }); assert.equal(R.shares(b)[1], 1950);
  await go('', { ...f, start: 690 }); assert.equal(R.shares(b)[1], 1950);
  await go('/pay', { all: true }); assert.equal(R.isPaid(b), true); assert.equal(await cash() - c0, 4950);
  // Tolto dopo il pagamento: da rendere.
  await go('/unsell', { i: 1, k: 1 }); assert.equal(R.refund(b), 650); assert.equal(b.pl[1].art.length, 1);
  await go('/unsell', { i: 1, k: 5 }, 400); await go('/unsell', { i: 0, k: 0 }, 400);
  await go('/pay', { i: 1, paid: true }); assert.equal(await cash() - c0, 4300);
  // Eliminato dall'elenco, il venduto resta.
  assert.equal((await boss(`/api/articles/${acqua.id}/delete`, {})).status, 200); assert.equal(b.pl[1].art[0].n, 'Acqua');
  // Annullata: si rende la quota del campo, non gli articoli.
  assert.equal((await desk(`/api/bookings/${b.id}/cancel`, { rev: b.rev })).status, 200);
  b = (await state(d, d)).b.find(x => x.id === b.id); assert.deepEqual([R.refund(b), R.due(b)], [4000, 0]);
  await go('/pay', { i: 1, paid: false }); assert.equal(R.due(b), 300);
  await go('/sell', { i: 1, items: [one(palle, 1)] }, 409);
  for (let i = 0; i < 3; i++) await go('/unsell', { i: 1, k: 0 });
  assert.equal(b.pl[1].art, undefined); assert.equal(R.due(b), 0);
  // Da doppio a singolo, o da prenotazione a lezione, solo senza articoli.
  const t = form({ court: 't1', sport: 'tennis', date: d, dur: 60 }); b = (await desk('/api/bookings', t)).b[0];
  await go('/sell', { i: 3, items: [one(palle, 1)] }); await go('', { ...t, np: 2 }, 409); await go('', { ...t, type: 'lezione', pl: [{ p: 1 }] }, 409);
});

test('chi ha pagato non sparisce riducendo i giocatori', async () => {
  const f = o => form({ court: 't2', sport: 'tennis', start: 480, dur: 60, np: 4, ...o });
  let { b: [b] } = await desk('/api/bookings', f());
  b = (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 3, paid: true })).b;
  assert.equal((await desk('/api/bookings/' + b.id, f({ rev: b.rev, np: 2 }))).status, 409);
});

test('tennis: singolo e doppio hanno tariffe diverse, gli altri sport una sola', async () => {
  const d = R.add(D, 33), f = o => form({ court: 't1', sport: 'tennis', date: d, start: 600, dur: 60, np: 2, ...o }), prices = async np => (await desk('/api/bookings', f({ np, start: 540 + np * 60 }))).b[0].price;
  assert.equal(await prices(2), 2000); assert.equal(await prices(4), 2800);
  assert.equal((await desk('/api/bookings', f({ np: 3, start: 900 }))).status, 400);
  assert.equal((await desk('/api/bookings', form({ date: d, np: 2 }))).status, 400, 'il padel è sempre doppio');
  // Da singolo a doppio cambia il prezzo; con lo stesso formato resta quello concordato.
  let { b: [b] } = await desk('/api/bookings', f({ start: 960 }));
  assert.equal((await desk('/api/config', { key: 'sp.tennis.dge', value: 30 })).status, 403);
  assert.equal((await boss('/api/config', { key: 'sp.tennis.dge', value: 30 })).status, 200);
  assert.equal((await boss('/api/config', { key: 'sp.padel.dge', value: 30 })).status, 400);
  b = (await desk('/api/bookings/' + b.id, f({ start: 960, np: 4, rev: b.rev }))).b;
  assert.equal(b.price, 3000); assert.equal(b.pl.length, 4);
  await boss('/api/config', { key: 'sp.tennis.dge', value: 28 });
  b = (await desk('/api/bookings/' + b.id, f({ start: 960, np: 4, rev: b.rev, phone: '333 000 1111' }))).b;
  assert.equal(b.price, 3000);
  // Una prenotazione di padel fatta in passato per 2 si può ancora modificare.
  const { b: [p] } = await desk('/api/bookings', form({ date: d }));
  await pool.query('UPDATE bookings SET pl = $2 WHERE id = $1', [p.id, JSON.stringify(p.pl.slice(0, 2))]);
  assert.equal((await desk('/api/bookings/' + p.id, form({ date: d, start: 630, np: 2, rev: p.rev }))).b.pl.length, 2);
});

test('aggiornamento: le tariffe del doppio partono uguali a quelle già in uso', async () => {
  const { data } = (await pool.query('SELECT data FROM config')).rows[0], old = structuredClone(data);
  for (const k of ['dgs', 'dge', 'dss', 'dse']) delete old.sp.tennis[k];
  old.sp.tennis.ge = 21;
  await pool.query('UPDATE config SET data = $1', [old]);
  await pool.query('DELETE FROM schema_version WHERE v >= 6');
  await migrate(pool);
  const t = (await pool.query('SELECT data FROM config')).rows[0].data.sp.tennis;
  assert.deepEqual([t.dgs, t.dge, t.dss, t.dse], [t.gs, 21, t.ss, t.se]);
  await pool.query('UPDATE config SET data = $1', [data]);
});

// Un lunedì abbastanza lontano da non incontrare le altre prove.
const monday = n => { let d = R.add(R.today(), n); while (R.day(d).getUTCDay() !== 1) d = R.add(d, 1); return d; };

test('continuative: elenco data per data con il motivo, si creano solo le disponibili, si annullano insieme', async () => {
  const mon = monday(120), q = { type: 'corso', title: 'Scuola tennis', courts: ['t2', 't1'], days: [1, 4], from: mon, to: R.add(mon, 13), start: 1020, end: 1110 };
  await desk('/api/bookings', form({ court: 't1', sport: 'tennis', date: mon, start: 1080, dur: 60, np: 2, name: 'Bianchi' }));
  const shut = R.add(mon, 3); const { cfg } = await boss('/api/config', { key: 'shut', value: { from: shut, to: shut } });
  const k = await desk('/api/series/check', q);
  assert.deepEqual(k.rows.map(r => [r.date, r.court, r.why]), [[mon, 't1', 'Già prenotato: Bianchi, 18:00-19:00'], [mon, 't2', ''], [shut, 't1', 'Circolo chiuso.'], [shut, 't2', 'Circolo chiuso.'],
    [R.add(mon, 7), 't1', ''], [R.add(mon, 7), 't2', ''], [R.add(mon, 10), 't1', ''], [R.add(mon, 10), 't2', '']]);
  assert.equal((await anna('/api/series/check', q)).status, 403);
  // Dopo il controllo qualcuno prenota: niente viene creato finché non si conferma il nuovo elenco.
  await desk('/api/bookings', form({ court: 't2', sport: 'tennis', date: R.add(mon, 10), start: 1080, dur: 60, np: 2 }));
  assert.equal((await desk('/api/series', { ...q, sig: k.sig })).status, 409);
  assert.equal((await state(mon, R.add(mon, 13))).b.filter(b => b.type === 'corso').length, 0);
  const { sig } = await desk('/api/series/check', q), made = await desk('/api/series', { ...q, sig });
  assert.deepEqual([made.n, made.date], [4, mon]);
  assert.equal((await desk('/api/series', { ...q, sig })).status, 409, 'ripetere l’invio non prenota due volte');
  const mine = async () => (await state(mon, R.add(mon, 13))).b.filter(b => b.type === 'corso');
  const bs = await mine(), at = (d, c) => bs.find(b => b.date === R.add(mon, d) && b.court === c);
  assert.ok(bs.every(b => b.name === 'Scuola tennis' && b.price === 0 && R.due(b) === 0 && b.start === 1020 && b.dur === 90));
  // Da una data in poi: su un solo campo, oppure su tutti.
  const one = await desk(`/api/bookings/${at(7, 't1').id}/cancel`, { rev: 1, following: true, court: true });
  assert.equal(one.n, 2); assert.equal((await mine()).length, 2);
  assert.equal((await desk('/api/undo', { op: one.op })).n, 2);
  assert.equal((await desk(`/api/bookings/${at(7, 't2').id}/cancel`, { rev: 1, following: true })).n, 3);
  assert.deepEqual((await mine()).map(b => b.date), [mon]);
  await boss('/api/config', { key: 'shut-del', value: cfg.closed.find(c => c.from === shut).id });
});

test('continuative: chi prenota viene dall’anagrafica e paga la sua tariffa, le chiusure prendono qualsiasi campo', async () => {
  const mon = monday(150), end = R.add(mon, 7), p = (await desk('/api/people', { phone: '333 000 0000', surname: 'Fissi', name: 'Ada' })).person;
  const { type } = await boss('/api/card-types', { name: 'Continuativa', price: 0, expires: end });
  await desk('/api/memberships', { person: p.id, type: type.id, start: R.today(), price: 0, end });
  const q = { type: 'gioco', person: p.id, courts: ['m1', 'p2'], sport: 'tennis', np: 4, days: [1], from: mon, to: R.add(mon, 14), start: 600, end: 690 };
  const k = await desk('/api/series/check', q);
  assert.deepEqual(k.rows.map(r => [r.court, r.cat, r.price]), [['m1', 'socio', 3000], ['p2', 'socio', 3200], ['m1', 'socio', 3000], ['p2', 'socio', 3200], ['m1', 'esterno', 4200], ['p2', 'esterno', 4000]]);
  assert.equal((await desk('/api/series', { ...q, sig: k.sig })).n, 6);
  const b = (await state(mon, mon)).b.find(x => x.court === 'm1');
  assert.deepEqual([b.name, b.phone, b.person, b.pl.length, b.sport], ['Fissi Ada', '3330000000', p.id, 4, 'tennis']);
  const no = async o => { const r = await desk('/api/series/check', { ...q, ...o }); assert.equal(r.status, 400); return r.error; };
  assert.match(await no({ person: null }), /anagrafica/); assert.match(await no({ end: 660 }), /durata minima per padel/);
  assert.match(await no({ courts: [] }), /campo/); assert.match(await no({ days: [] }), /giorno/); assert.match(await no({ days: [3], to: mon }), /nessuno/);
  assert.match(await no({ to: R.add(mon, -1) }), /fine/); assert.match(await no({ from: R.add(R.today(), -1) }), /passata/); assert.match(await no({ end: 600 }), /fine/);
  assert.match(await no({ type: 'chiusura', title: ' ' }), /tabellone/); assert.match(await no({ days: [0, 1, 2, 3, 4, 5, 6], courts: R.defaultConfig().courts.map(c => c.id), to: R.add(mon, 90) }), /al massimo 500/);
  // Weekend con un altro orario: la data risulta fuori orario, le altre restano disponibili.
  await boss('/api/config', { key: 'wopen', value: 660 });
  const c = { type: 'chiusura', title: 'Rifacimento fondo', courts: ['s1', 'm2'], days: [1, 6], from: mon, to: R.add(mon, 6), start: 600, end: 630 }, z = await desk('/api/series/check', c);
  await boss('/api/config', { key: 'wopen', value: 480 });
  assert.deepEqual(z.rows.map(r => !r.why), [true, true, false, false]); assert.match(z.rows[2].why, /sabato e la domenica/);
});

test('continuative: la tariffa concordata sostituisce quella base e resta spostando la prenotazione, non cambiando chi prenota', async () => {
  const mon = monday(200), mk = async surname => (await desk('/api/people', { phone: '333 000 0000', surname, name: 'Ivo' })).person, p = await mk('Concordata'), other = await mk('Diversa');
  const q = { type: 'gioco', person: p.id, courts: ['p1'], days: [1], from: mon, to: R.add(mon, 14), start: 960, end: 1050, rates: { padel: 3050 } }; // padel: base 40 euro, luce 4 dalle 17
  const k = await desk('/api/series/check', q);
  assert.deepEqual(k.rows.map(r => [r.price, r.light, r.full]), Array(3).fill([3450, 400, 4400]));
  assert.equal((await desk('/api/series', { ...q, rates: { padel: 3000 }, sig: k.sig })).status, 409, 'si conferma solo la tariffa vista');
  assert.equal((await desk('/api/series', { ...q, sig: k.sig })).n, 3);
  const [b, b2, b3] = (await state(mon, R.add(mon, 14))).b.filter(x => x.person === p.id);
  assert.deepEqual([b.price, b.light, b.rate, R.due(b)], [3450, 400, 3050, 3450]);
  const edit = (x, o) => desk('/api/bookings/' + x.id, { ...x, np: 4, ...o });
  // Di sera la base costerebbe di più: resta quella concordata. Senza luce si toglie solo la luce.
  const eve = await edit(b, { start: 1140 }); assert.deepEqual([eve.b.price, eve.b.rate], [3450, 3050]);
  const day = await edit(eve.b, { start: 600 }); assert.deepEqual([day.b.price, day.b.light, day.b.rate], [3050, 0, 3050]);
  const long = await edit(day.b, { dur: 180 }); assert.deepEqual([long.b.price, long.b.rate], [6100, 6100]);
  // Un'altra persona paga la tariffa base; con il ripristino torna quella concordata.
  const who = await edit(b2, { person: other.id }); assert.deepEqual([who.b.price, who.b.rate], [4400, null]);
  await desk('/api/undo', { op: who.op }); const back = (await state(b2.date, b2.date)).b.find(x => x.id === b2.id); assert.deepEqual([back.price, back.rate], [3450, 3050]);
  // Diventa socio: la concordata non cambia. Dal posto di chi prenota, un altro nome la toglie.
  const start = R.today(), expires = R.add(mon, 30), { type } = await boss('/api/card-types', { name: 'Concordata', price: 0, expires });
  await pool.query("INSERT INTO memberships (person_id, type_id, name, price, start_date, end_date, user_id) VALUES ($1,$2,'x',0,$3,$4,(SELECT min(id) FROM users))", [p.id, type.id, start, expires]);
  const seat = (x, o) => desk(`/api/bookings/${x.id}/player`, { rev: x.rev, i: 0, ...o });
  const socio = await seat(b3, { person: p.id }); assert.deepEqual([socio.b.cat, socio.b.price, socio.b.rate], ['socio', 3450, 3050]);
  const gone = await seat(socio.b, { person: other.id }); assert.deepEqual([gone.b.cat, gone.b.price, gone.b.rate], ['esterno', 4400, null]);
  for (const rate of [-1, 10.5, '30', 1e7]) assert.equal((await desk('/api/series/check', { ...q, rates: { padel: rate } })).status, 400);
  // Con più sport ognuno ha la sua: qui solo il padel è concordato.
  const two = await desk('/api/series/check', { ...q, person: other.id, courts: ['p3', 's1'], to: mon });
  assert.deepEqual(two.rows.map(r => [r.court, r.rate, r.price]), [['p3', 3050, 3450], ['s1', null, 2100]]);
  // Corsi e chiusure la ignorano.
  assert.ok((await desk('/api/series/check', { ...q, type: 'corso', title: 'X', courts: ['p3'] })).rows.every(r => r.price === 0 && r.rate === null));
});

test('giocatore: vede solo orari occupati, paga la sua tariffa, rispetta i limiti', async () => {
  const f = { court: 's1', sport: 'squash', date: D, start: 600, dur: 60, np: 2 };
  const r = await marco('/api/play', { ...f, cat: 'socio', price: 1, name: 'Altro' });
  assert.equal(r.b.price, 1400); assert.equal(r.b.name, 'Esterno Marco');
  const seen = (await anna('/api/play')).b.find(b => b.id === 'x' + r.b.id);
  assert.deepEqual(Object.keys(seen).sort(), ['court', 'date', 'dur', 'id', 'st', 'start']);
  assert.equal((await anna(`/api/play/${r.b.id}/cancel`, {})).status, 404);
  assert.equal((await anna('/api/play', { ...f, start: 720, dur: 90 })).status, 400, 'squash non allungabile');
  assert.equal((await anna('/api/play', { ...f, date: R.add(R.today(), 15) })).status, 400);
  assert.equal((await anna('/api/play', { ...f, date: R.add(R.today(), -1) })).status, 400);
  assert.equal((await marco(`/api/play/${r.b.id}/cancel`, {})).status, 200);
});

test('disdetta: passato il termine il giocatore non può più, il circolo sì; quelle tardive di prima restano dovute', async () => {
  await boss('/api/config', { key: 'free', value: 720 });
  const f = { court: 's1', sport: 'squash', date: D, start: 900, dur: 60, np: 2 }, r = await anna('/api/play', f);
  for (const q of [{}, { late: true }]) assert.equal((await anna(`/api/play/${r.b.id}/cancel`, q)).status, 409);
  assert.equal((await state()).b.find(b => b.id === r.b.id).st, 'ok');
  assert.equal((await desk(`/api/bookings/${r.b.id}/cancel`, { rev: r.b.rev })).status, 200);
  const o = await marco('/api/play', f); assert.equal(o.status, 200);
  await pool.query("UPDATE bookings SET st = 'tardiva' WHERE id = $1", [o.b.id]);
  assert.equal((await anna('/api/play', f)).status, 200); // il campo è libero
  assert.equal(R.due((await state()).b.find(b => b.id === o.b.id)), 1400);
  await boss('/api/config', { key: 'free', value: 24 });
});

test('impostazioni: valori sbagliati rifiutati, chiusure rispettate', async () => {
  for (const [key, value] of [['open', 1380], ['open', 485], ['sp.padel.gs', -1], ['sp.padel.gs', null], ['sp.__proto__.dur', 60], ['courts.zz', 'x'], ['boh', 1]])
    assert.equal((await boss('/api/config', { key, value })).status, 400, key);
  const x = R.add(D, 3);
  await boss('/api/config', { key: 'shut', value: { from: x, to: x } });
  assert.equal((await desk('/api/bookings', form({ dates: [x] }))).status, 409);
  assert.equal((await anna('/api/play', { court: 's1', sport: 'squash', date: x, start: 600, dur: 60, np: 2 })).status, 409);
});

test('chiusure: giorni interi o solo alcune ore, chi ha già prenotato resta in calendario', async () => {
  const d = monday(200), e = R.add(d, 2), save = (value, who = boss) => who('/api/config', { key: 'shut', value }), cfgOf = async () => (await state()).cfg;
  const at = (start, o) => desk('/api/bookings', form({ court: 't1', sport: 'tennis', dur: 60, np: 2, dates: [d], date: d, start, name: 'Verdi', ...o }));
  const { b: [old] } = await at(900), { b: [edge] } = await at(780);
  const v = { from: d, to: e, start: 840, end: 1080 };
  assert.equal((await save(v, desk)).status, 403); assert.equal((await desk('/api/closures')).status, 403);
  for (const bad of [null, {}, { from: d }, { from: e, to: d }, { from: '2020-01-01', to: '2020-01-02' }, { from: d, to: R.add(d, 400) }, { ...v, end: 840 }, { ...v, start: 845 }, { ...v, end: undefined }, { ...v, start: 0, end: 60 }, { ...v, id: 999 }])
    assert.equal((await save(bad)).status, 400, JSON.stringify(bad));
  // Prima di salvare si sa quali prenotazioni ci cadono: quella che finisce all'inizio della chiusura no.
  const hits = (await boss('/api/closures/check', v)).hits;
  assert.deepEqual(hits.map(b => [b.id, b.date, b.start]), [[old.id, d, 900]]);
  const c = (await save(v)).cfg.closed.find(c => c.from === d);
  assert.equal((await save(v)).status, 400, 'uguale a una già inserita');
  assert.deepEqual((await boss('/api/closures')).hits.filter(b => b.shut === c.id).map(b => b.id), [old.id]);
  const cfg = await cfgOf();
  assert.deepEqual([R.shutOn(cfg, d), R.openSpans(cfg, d), R.isClosed(cfg, d), R.isClosed(cfg, R.add(e, 1))], [[[840, 1080]], [[480, 840], [1080, 1380]], false, false]);
  // Segreteria: dentro no, a cavallo no, prima e dopo sì.
  for (const start of [840, 810, 1050]) { const r = await at(start, { court: 't2' }); assert.equal(r.status, 409); assert.match(r.error, /chiuso dalle 14:00 alle 18:00/); }
  assert.match((await desk('/api/check', form({ court: 't2', sport: 'tennis', date: d, start: 840, dur: 60, np: 2 }))).why, /chiuso dalle 14:00/);
  assert.equal((await at(1080, { court: 't2' })).status, 200);
  const rows = (await desk('/api/series/check', { type: 'corso', title: 'X', courts: ['p3'], days: [1, 2, 3, 4], from: d, to: R.add(d, 3), start: 1020, end: 1110 })).rows;
  assert.deepEqual(rows.map(r => r.why), [...Array(3).fill('Circolo chiuso dalle 14:00 alle 18:00.'), '']);
  // Quella già fatta resta: si può cambiare il nome, spostarla fuori, non rimetterla dentro.
  const edit = (b, o) => desk('/api/bookings/' + b.id, form({ court: 't1', sport: 'tennis', dur: 60, np: 2, date: d, start: b.start, name: 'Verdi', rev: b.rev, ...o }));
  const named = await edit(old, { name: 'Neri' }); assert.equal(named.status, 200);
  assert.equal((await edit(named.b, { start: 930 })).status, 409);
  const out = await edit(named.b, { start: 1200 }); assert.equal(out.status, 200);
  assert.equal((await edit(out.b, { start: 900 })).status, 409);
  assert.equal((await edit(edge, { dur: 90 })).status, 409, 'non si allunga dentro la chiusura');
  assert.equal((await boss('/api/closures')).hits.filter(b => b.shut === c.id).length, 0);
  // Due chiusure che si toccano si leggono come una; se coprono tutto l'orario il giorno è chiuso.
  const all = (await save({ id: c.id, from: d, to: d, start: 0, end: 900 })).cfg, more = (await save({ from: d, to: d, start: 900, end: 1440 })).cfg;
  assert.equal(all.closed.filter(x => x.id === c.id).length, 1); assert.deepEqual(R.shutOn(more, d), [[480, 1380]]); assert.ok(R.isClosed(more, d));
  for (const x of more.closed.filter(x => x.from === d)) await boss('/api/config', { key: 'shut-del', value: x.id });
  assert.equal((await at(900, { court: 't2' })).status, 200);
});

test('chiusure: il giocatore non prenota in quelle ore, e un turno fisso che le tocca quel giorno non vale', async () => {
  const x = R.add(D, 1), play = start => anna('/api/play', { court: 's1', sport: 'squash', date: x, start, dur: 60, np: 2 });
  const { cfg } = await boss('/api/config', { key: 'shut', value: { from: x, to: x, start: 600, end: 720 } });
  const r = await play(630); assert.equal(r.status, 409); assert.match(r.error, /chiuso dalle 10:00 alle 12:00/);
  const slots = [{ id: 1, sport: 'squash', days: [0, 1, 2, 3, 4, 5, 6], turns: [[570, 630], [720, 780]] }];
  assert.deepEqual(R.turnsOn({ ...cfg, slots }, 'squash', x), [[720, 780]]);
  await boss('/api/config', { key: 'shut-del', value: cfg.closed.find(c => c.from === x).id });
});

test('aggiornamento: i giorni di chiusura già inseriti restano, come chiusure di tutto il giorno', async () => {
  const { data } = (await pool.query('SELECT data FROM config')).rows[0], days = async closed => {
    await pool.query('UPDATE config SET data = $1', [{ ...data, closed }]);
    await pool.query('DELETE FROM schema_version WHERE v >= 34'); await migrate(pool);
    return (await pool.query('SELECT data FROM config')).rows[0].data.closed;
  };
  assert.deepEqual(await days(['2030-08-15', '2030-12-25']), [{ id: 1, from: '2030-08-15', to: '2030-08-15' }, { id: 2, from: '2030-12-25', to: '2030-12-25' }]);
  assert.deepEqual(await days([]), []);
  await pool.query('UPDATE config SET data = $1', [data]);
});

test('orari: sabato e domenica separati dal lunedì-venerdì', async () => {
  let sat = R.add(D, 60); while (R.day(sat).getUTCDay() !== 6) sat = R.add(sat, 1);
  const fri = R.add(sat, -1), sun = R.add(sat, 1), mon = R.add(sat, 2);
  assert.deepEqual([fri, sat, sun, mon].map(R.isWeekend), [false, true, true, false]);
  assert.equal((await desk('/api/config', { key: 'wopen', value: 600 })).status, 403);
  assert.equal((await boss('/api/config', { key: 'wopen', value: 1380 })).status, 400);
  await boss('/api/config', { key: 'wopen', value: 600 });
  const { cfg } = await boss('/api/config', { key: 'wclose', value: 1200 });
  assert.deepEqual([R.hours(cfg, fri), R.hours(cfg, sun)], [{ open: 480, close: 1380 }, { open: 600, close: 1200 }]);
  const book = (date, start) => desk('/api/bookings', form({ date, start }));
  for (const d of [sat, sun]) for (const s of [570, 1140]) assert.equal((await book(d, s)).status, 400);
  for (const d of [fri, mon]) for (const s of [480, 1290]) assert.equal((await book(d, s)).status, 200);
  const r = await book(sat, 600), [b] = r.b;
  assert.equal(r.status, 200); assert.equal((await book(sun, 1110)).status, 200);
  assert.match((await desk('/api/check', form({ date: sat, start: 480 }))).error, /sabato e la domenica.*10:00 alle 20:00/);
  // Ogni data conta per sé, e uno spostamento segue l'orario del giorno di arrivo.
  assert.equal((await desk('/api/bookings', form({ dates: [R.add(fri, 7), R.add(sat, 7)], start: 480 }))).status, 400);
  assert.equal((await desk('/api/bookings/' + b.id, form({ rev: b.rev, date: sun, start: 480 }))).status, 400);
  assert.equal((await desk('/api/bookings/' + b.id, form({ rev: b.rev, date: R.add(fri, 7), start: 480 }))).status, 200);
  // Anche per il giocatore.
  let near = R.add(R.today(), 1); while (!R.isWeekend(near)) near = R.add(near, 1);
  const play = start => anna('/api/play', { court: 's1', sport: 'squash', date: near, start, dur: 60, np: 2 });
  assert.equal((await play(1200)).status, 400); assert.equal((await play(1140)).status, 200);
  await boss('/api/config', { key: 'wopen', value: 480 }); await boss('/api/config', { key: 'wclose', value: 1380 });
});

test('aggiornamento: gli orari del weekend partono uguali a quelli già in uso', async () => {
  const { data } = (await pool.query('SELECT data FROM config')).rows[0], { wopen, wclose, ...old } = data;
  await pool.query('UPDATE config SET data = $1', [{ ...old, open: 540, close: 1320 }]);
  await pool.query('DELETE FROM schema_version WHERE v >= 8');
  await migrate(pool);
  const c = (await pool.query('SELECT data FROM config')).rows[0].data;
  assert.deepEqual([c.wopen, c.wclose], [540, 1320]);
  await pool.query('UPDATE config SET data = $1', [data]);
});

test('tappabuchi: il giocatore non lascia 30 minuti vuoti, se il circolo lo ha attivato', async () => {
  const d = R.add(R.today(), 12), set = (value, who = boss) => who('/api/config', { key: 'fill', value });
  const clean = () => pool.query("UPDATE bookings SET st = 'annullata' WHERE date = $1", [d]);
  const play = (court, sport, start, dur, who = marco) => who('/api/play', { court, sport, date: d, start, dur, np: R.SPORTS[sport].pl[0] });
  const put = (court, sport, start, dur) => desk('/api/bookings', form({ dates: [d], court, sport, start, dur, np: R.SPORTS[sport].pl[0] }));
  const yes = async (...a) => { const r = await play(...a); assert.equal(r.status, 200, `${a} ${r.error}`); }, no = async (...a) => { const r = await play(...a); assert.equal(r.status, 409, `${a}`); return r.error; };
  await clean();
  // Parte spento, e lo cambia solo il gestore.
  assert.equal(R.defaultConfig().fill, false); assert.equal((await marco('/api/play')).cfg.fill, false);
  await yes('p1', 'padel', 510, 90);
  for (const w of [desk, marco]) assert.equal((await set(true, w)).status, 403);
  assert.equal((await set('si')).status, 400); assert.equal((await set(true)).cfg.fill, true);

  // Tennis, che si può allungare: prima e dopo una prenotazione, su quel campo soltanto.
  assert.equal((await put('t1', 'tennis', 720, 60)).status, 200);
  assert.match(await no('t1', 'tennis', 630, 60), /30 minuti vuoti dopo la tua prenotazione/); assert.match(await no('t1', 'tennis', 810, 60), /vuoti prima della tua/);
  await yes('t2', 'tennis', 630, 60); await yes('t1', 'tennis', 630, 90); await yes('t1', 'tennis', 840, 60);
  // Un'ora vuota va bene; mezz'ora verso l'apertura o la chiusura no.
  assert.match(await no('t1', 'tennis', 510, 90), /vuoti prima e dopo la tua/); await no('t2', 'tennis', 1290, 60); await yes('t2', 'tennis', 1320, 60);
  // La segreteria può; una prenotazione disdetta non conta.
  assert.equal((await put('p2', 'padel', 510, 90)).status, 200);
  await no('p2', 'padel', 630, 90); await pool.query("UPDATE bookings SET st = 'annullata' WHERE date = $1 AND court = 'p2'", [d]); await yes('p2', 'padel', 630, 90);
  // Due ore tra due prenotazioni, padel da 90 minuti: il buco è inevitabile e si prenota lo stesso.
  assert.equal((await put('p3', 'padel', 600, 90)).status, 200); assert.equal((await put('p3', 'padel', 810, 90)).status, 200);
  await yes('p3', 'padel', 690, 90);
  // Due giocatori nello stesso istante, con mezz'ora in mezzo: ne passa uno.
  const both = await Promise.all([play('s1', 'squash', 600, 60), play('s1', 'squash', 690, 60, anna)]); assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  // Un turno fisso si prenota sempre; una chiusura di alcune ore conta come la chiusura.
  const { cfg } = await boss('/api/config', { key: 'slots', value: { sport: 'tennis', days: [R.day(d).getUTCDay()], turns: [[1230, 1290]] } });
  await yes('t2', 'tennis', 1230, 60);
  await boss('/api/config', { key: 'slots-del', value: cfg.slots.at(-1).id });
  const shut = { ...cfg, slots: [], closed: [{ id: 1, from: d, to: d, start: 900, end: 960 }] }, q = { court: 'p1', sport: 'padel', date: d, dur: 90 };
  assert.ok(R.gapProblem(shut, [], { ...q, start: 780 })); assert.equal(R.gapProblem(shut, [], { ...q, start: 810 }), ''); assert.ok(R.gapProblem(shut, [], { ...q, start: 990 }));
  // La mezz'ora già cominciata non la prenoterebbe comunque nessuno.
  const late = R.instant(d, 490), early = R.instant(d, 470); assert.equal(R.gapProblem(shut, [], { ...q, start: 510 }, late), ''); assert.ok(R.gapProblem(shut, [], { ...q, start: 510 }, early));
  // Se su quel campo si gioca anche mezz'ora, non è un buco.
  const half = structuredClone(shut); half.sp.padel.dur = 30; assert.equal(R.gapProblem(half, [], { ...q, start: 780 }), '');

  // Un circolo che c'era già parte con la regola spenta; chi l'ha accesa la tiene.
  const again = async () => { await pool.query('DELETE FROM schema_version WHERE v >= 40'); await migrate(pool); return (await marco('/api/play')).cfg.fill; };
  assert.equal(await again(), true); await pool.query("UPDATE config SET data = data - 'fill'"); assert.equal(await again(), false);
  await clean();
});

test('turni fissi: vincolano i giocatori, non la segreteria', async () => {
  const d = R.add(R.today(), 12), w = R.day(d).getUTCDay(), all = [0, 1, 2, 3, 4, 5, 6], cfgOf = async () => (await boss(`/api/state?from=${d}&to=${d}`)).cfg;
  const save = (value, who = boss) => who('/api/config', { key: 'slots', value }), padel = { sport: 'padel', days: all, turns: [[1290, 1380], [1110, 1200], [1200, 1290]] };
  assert.equal((await save(padel, desk)).status, 403); assert.equal((await save(padel, marco)).status, 403);
  for (const o of [null, { ...padel, sport: 'boh' }, { ...padel, days: [] }, { ...padel, days: [7] }, { ...padel, turns: [] }, { ...padel, turns: [[1110, 1170]] }, { ...padel, turns: [[1115, 1205]] }, { ...padel, turns: [[1200, 1110]] },
    { ...padel, turns: [[1110, 1200], [1170, 1260]] }, { ...padel, turns: [[1350, 1440]] }, { ...padel, turns: ['x'] }, { ...padel, id: 99 }]) assert.equal((await save(o)).status, 400, JSON.stringify(o));
  const { cfg } = await save(padel); assert.deepEqual(cfg.slots[0].turns, [[1110, 1200], [1200, 1290], [1290, 1380]], 'in ordine');
  assert.equal((await save({ sport: 'tennis', days: [w], turns: [[1290, 1380]] })).status, 200);
  assert.match((await save({ ...padel, days: [w], turns: [[1170, 1260]] })).error, /un’altra regola/);
  assert.match((await boss('/api/config', { key: 'sp.padel.dur', value: 120 })).error, /turno fisso più corto/);

  const play = (court, sport, start, dur, date = d) => marco('/api/play', { court, sport, date, start, dur, np: R.SPORTS[sport].pl[0] });
  // Padel: prima dei turni si è liberi, purché non se ne tocchi uno.
  assert.match((await play('p1', 'padel', 1140, 90)).error, /turni interi, 18:30-20:00, 20:00-21:30/);
  assert.equal((await play('p1', 'padel', 1050, 90)).status, 409); assert.equal((await play('p1', 'padel', 1020, 90)).status, 200);
  for (const s of [1110, 1200, 1290]) assert.equal((await play('p1', 'padel', s, 90)).status, 200);
  // Tennis: l'ultimo turno è solo intero, anche se di norma il tennis non si può allungare.
  for (const [s, n] of [[1290, 60], [1320, 60], [1260, 60], [1230, 90], [1230, 150]]) assert.equal((await play('t1', 'tennis', s, n)).status, 409, `${s} ${n}`);
  await boss('/api/config', { key: 'sp.tennis.ext', value: false });
  assert.equal((await play('t1', 'tennis', 1290, 90)).status, 200); assert.equal((await play('t1', 'tennis', 1230, 60)).status, 200);
  await boss('/api/config', { key: 'sp.tennis.ext', value: true });
  assert.equal((await play('t2', 'tennis', 1290, 60, R.add(d, 1))).status, 200, 'altro giorno della settimana');
  assert.equal((await play('m1', 'calcio', 1260, 90)).status, 200, 'altro sport');
  // La segreteria fa come vuole.
  assert.equal((await desk('/api/bookings', form({ dates: [d], court: 'p2', start: 1140 }))).status, 200);
  assert.equal((await desk('/api/bookings', form({ dates: [d], court: 't2', sport: 'tennis', start: 1320, dur: 60, np: 2 }))).status, 200);

  // Le stesse regole arrivano a chi mostra gli orari ai giocatori.
  const c = (await marco('/api/play')).cfg; assert.deepEqual(c.slots, (await cfgOf()).slots);
  assert.deepEqual([1230, 1260, 1290, 1320].map(s => R.playerDurations(c, 'tennis', d, s)), [[60], [], [90], []]);
  // Un turno fuori dall'orario di quel giorno non vale; modificare e togliere.
  const early = { ...c, close: 1320, wclose: 1320 }; assert.deepEqual(R.turnsOn(early, 'tennis', d), []); assert.equal(R.turnProblem(early, { sport: 'tennis', date: d, start: 1260, dur: 60 }), '');
  assert.deepEqual(R.offTurns({ ...c, wclose: 1320 }, c.slots[0]), [{ turn: [1290, 1380], days: [6, 0] }]);
  assert.deepEqual((await save({ ...c.slots[1], turns: [[1260, 1380]] })).cfg.slots.map(r => [r.id, r.turns.length]), [[1, 3], [2, 1]]);
  for (const r of c.slots) await boss('/api/config', { key: 'slots-del', value: r.id });
  assert.deepEqual((await cfgOf()).slots, []); assert.equal((await save(c.slots[0])).status, 400, 'già eliminata');
  assert.equal((await play('p3', 'padel', 1140, 90)).status, 200);
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE date IN ($1, $2)", [d, R.add(d, 1)]); // i campi tornano liberi per le prove dopo
});

test('nomi di circolo e campi: li cambia solo il gestore e le prenotazioni restano al loro posto', async () => {
  const { b: [b] } = await desk('/api/bookings', form({ court: 'p2', start: 1260 }));
  assert.equal((await desk('/api/config', { key: 'courts.p2', value: 'Centrale' })).status, 403);
  assert.equal((await boss('/api/config', { key: 'courts.p2', value: '   ' })).status, 400);
  assert.equal((await boss('/api/config', { key: 'courts.p2', value: ' Centrale ' })).status, 200);
  assert.equal((await boss('/api/config', { key: 'name', value: 'Circolo Nuovo' })).status, 200);
  // Indirizzo e città: facoltativi, si possono svuotare.
  assert.equal((await desk('/api/config', { key: 'city', value: 'Bergamo' })).status, 403);
  for (const [key, value] of [['addr', 'x'.repeat(101)], ['city', 'x'.repeat(61)], ['city', null]]) assert.equal((await boss('/api/config', { key, value })).status, 400);
  await boss('/api/config', { key: 'addr', value: ' Via  Roma 1 ' }); await boss('/api/config', { key: 'city', value: 'Bergamo' });
  const seen = (await anna('/api/play')).cfg; assert.deepEqual([seen.addr, seen.city], ['Via Roma 1', 'Bergamo']);
  assert.equal((await boss('/api/config', { key: 'addr', value: '' })).cfg.addr, '');
  const s = await state();
  assert.equal(s.cfg.name, 'Circolo Nuovo'); assert.equal(s.cfg.courts.find(c => c.id === 'p2').n, 'Centrale');
  assert.equal(s.b.find(x => x.id === b.id).court, 'p2');
  assert.equal((await anna('/api/play')).cfg.courts.find(c => c.id === 'p2').n, 'Centrale');
});

test('campi: chi gestisce TheClub li aggiunge, li sposta, ne cambia gli sport e li toglie', async () => {
  const set = (key, value, who = boss) => who('/api/config', { key, value }), ids = r => r.cfg.courts.map(c => c.id).join(), d = R.add(D, 80), base = 't1,t2,m1,m2,p1,p2,p3,s1';
  const book = o => desk('/api/bookings', form({ date: d, start: 600, ...o }));
  assert.equal((await set('court', { n: 'Padel 4', sp: ['padel'], after: 'p3' }, desk)).status, 403);
  await pool.query("UPDATE users SET super = true WHERE login = 'capo'"); // dalle pagine non si può
  for (const v of [null, {}, { n: ' ', sp: ['padel'] }, { n: 'X', sp: [] }, { n: 'X', sp: ['golf'] }, { n: 'padel 3', sp: ['padel'] }, { n: 'X', sp: ['padel'], after: 'zz' }, { id: 'zz', n: 'X', sp: ['padel'] }]) assert.equal((await set('court', v)).status, 400, JSON.stringify(v));
  assert.match((await set('courts.p1', 'PADEL 3')).error, /già un campo/);

  let r = await set('court', { n: ' Padel  4 ', sp: ['padel'], after: 'p3' });
  assert.equal(ids(r), 't1,t2,m1,m2,p1,p2,p3,c1,s1'); assert.deepEqual(r.cfg.courts[7], { id: 'c1', n: 'Padel 4', sp: ['padel'] });
  const { b: [b] } = await book({ court: 'c1' }); assert.equal(b.court, 'c1');
  assert.equal((await book({ court: 'c1' })).status, 409); assert.equal((await book({ court: 'c1', start: 900, sport: 'tennis', np: 2 })).status, 400);
  assert.ok((await anna('/api/play')).cfg.courts.some(c => c.id === 'c1'));

  // Lo sport e il campo non si tolgono finché servono a una prenotazione.
  assert.match((await set('court', { id: 'c1', n: 'Padel 4', sp: ['squash'], after: '' })).error, /ancora 1 prenotazione per lo sport/);
  assert.match((await set('court-del', 'c1')).error, /ancora 1 prenotazione su questo campo/);
  r = await set('court', { id: 'c1', n: 'Coperto', sp: ['padel', 'tennis'], after: '' });
  assert.equal(ids(r), 'c1,' + base); assert.deepEqual(r.cfg.courts[0].sp, ['tennis', 'padel']);
  assert.equal((await book({ court: 'c1', start: 900, sport: 'tennis', np: 2, dur: 60 })).status, 200);
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE court = 'c1' AND start_min = 900");
  assert.equal((await set('court', { id: 'c1', n: 'Coperto', sp: ['padel'], after: 's1' })).status, 200);

  // Una prenotazione passata tiene il suo campo e si può ancora correggere, ma lì non se ne fanno altre.
  const past = R.add(R.today(), -3); await pool.query('UPDATE bookings SET date = $2 WHERE id = $1', [b.id, past]);
  r = await set('court-del', 'c1'); assert.equal(r.cfg.courts.at(-1).off, true); assert.ok(!R.courts(r.cfg).some(c => c.id === 'c1'));
  assert.equal((await set('court-del', 'c1')).status, 400);
  const fix = { ...b, date: past, name: 'Bianchi', np: 4 }; assert.equal((await desk('/api/check', fix)).status, 200); assert.equal((await desk('/api/bookings/' + b.id, fix)).b.name, 'Bianchi');
  assert.match((await book({ court: 'c1' })).error, /non c’è più/);
  assert.match((await anna('/api/play', { court: 'c1', sport: 'padel', date: D, start: 600, dur: 90, np: 4 })).error, /non c’è più/);
  assert.equal((await desk('/api/series/check', { type: 'chiusura', title: 'X', courts: ['c1'], days: [1], from: d, to: R.add(d, 7), start: 600, end: 660 })).status, 400);

  // Annullata, tolto il campo, non si ripristina; rimesso in uso sì.
  assert.equal((await set('court-back', 'c1')).status, 200); assert.equal((await set('court-back', 'c1')).status, 400);
  const { b: [b2] } = await book({ court: 'c1' }), gone = await desk(`/api/bookings/${b2.id}/cancel`, { rev: b2.rev });
  assert.equal(gone.status, 200); await set('court-del', 'c1');
  assert.match((await desk('/api/undo', { op: gone.op })).error, /è stato tolto/);

  // Mai usato: sparisce, con la sua descrizione. L'ultimo campo rimasto non si toglie.
  await set('court', { n: 'Prova', sp: ['calcio'], after: '' }); await set('about.c2.cop', 'si');
  r = await set('court-del', 'c2'); assert.equal(ids(r), base + ',c1'); assert.equal(r.cfg.about.c2, undefined);
  const one = { ...R.defaultConfig(), courts: [{ id: 'a', n: 'A', sp: ['padel'] }] };
  assert.match(R.setConfig(one, 'court-del', 'a').error, /almeno un campo/); assert.deepEqual(R.sportsOf(one), ['padel']);
});

test('i campi li decide solo chi gestisce TheClub, e nessun gestore può prendere il suo accesso', async () => {
  const made = await boss('/api/users', { login: 'gestore2', name: 'Gestore due', role: 'gestore', super: true }); assert.equal(made.user.super, false);
  const g = await enter('gestore2', made.temp, 'password-gestore2');
  for (const [key, value] of [['court', { n: 'Extra', sp: ['padel'], after: '' }], ['court-del', 't1'], ['court-back', 'c1']]) assert.equal((await g('/api/config', { key, value })).status, 403, key);
  const old = (await g(`/api/state?from=${D}&to=${D}`)).cfg.courts.find(c => c.id === 't1').n;
  for (const [key, value] of [['courts.t1', 'Uno'], ['about.t1.cop', 'no'], ['courts.t1', old], ['about.t1.cop', '']]) assert.equal((await g('/api/config', { key, value })).status, 200, key);
  const capo = (await g('/api/users')).users.find(u => u.login === 'capo'); assert.equal(capo.super, true);
  assert.equal((await g(`/api/users/${capo.id}/reset`, {})).status, 403);
  assert.equal((await g(`/api/users/${capo.id}`, { name: 'X', role: 'segreteria', active: false })).status, 403);
  assert.equal((await boss(`/api/users/${made.user.id}`, { name: 'Gestore due', role: 'gestore', active: false })).status, 200);
});

test('i campi scritti con la configurazione di prima restano gli stessi, con il loro nome', async () => {
  const now = (await pool.query('SELECT data FROM config')).rows[0].data;
  await pool.query('UPDATE config SET data = $1', [{ ...now, courts: { t1: 'Centrale', p2: 'Blu' } }]); await pool.query('DELETE FROM schema_version WHERE v >= 28');
  await pool.query('UPDATE users SET super = false'); await migrate(pool);
  assert.equal((await pool.query('SELECT 1 FROM users WHERE super')).rows.length, 0, 'l’aggiornamento non dà a nessuno i poteri di TheClub');
  const got = (await pool.query('SELECT data FROM config')).rows[0].data; await pool.query('UPDATE config SET data = $1', [now]);
  assert.deepEqual(got, { ...now, courts: R.defaultConfig().courts.map(c => ({ ...c, n: { t1: 'Centrale', p2: 'Blu' }[c.id] ?? c.n })) });
});

test('se non è cambiato nulla il calendario non viene riletto, altrimenti sì', async () => {
  const p = `/api/state?from=${D}&to=${D}`, a = await desk(p), g = await anna('/api/play');
  assert.deepEqual(await desk(p + '&v=' + a.v), { status: 200, same: true });
  assert.deepEqual(await anna('/api/play?v=' + g.v), { status: 200, same: true });
  assert.equal((await desk('/api/bookings', form({ court: 'p1', start: 1200 }))).status, 200);
  assert.ok((await desk(p + '&v=' + a.v)).b.length > a.b.length);
  assert.ok((await anna('/api/play?v=' + g.v)).b);
});

test('foto del circolo: la carica solo il gestore, la vedono i giocatori', async () => {
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200000, 7)]), send = (b, who = boss) => who('/api/photo', { jpg: b?.toString('base64') });
  const get = async who => { const r = await fetch(base + '/api/photo', { headers: who ? { cookie: who.cookie() } : {} }); return { status: r.status, type: r.headers.get('content-type'), body: Buffer.from(await r.arrayBuffer()) }; };
  for (const c of [desk, anna]) assert.equal((await send(jpg, c)).status, 403);
  assert.equal((await get(anna)).status, 404);
  assert.equal((await send(Buffer.from('<svg/>'))).status, 400); assert.equal((await send(Buffer.concat([jpg, Buffer.alloc(R.PHOTO_MAX - jpg.length + 1)]))).status, 400);
  const before = (await state()).cfg, old = await anna('/api/play'), { cfg } = await send(jpg);
  assert.ok(cfg.photo); assert.deepEqual({ ...cfg, photo: undefined }, { ...before, photo: undefined }, 'il resto della configurazione non cambia');
  assert.equal((await anna('/api/play?v=' + old.v)).cfg.photo, cfg.photo, 'chi ha già la pagina aperta riceve la foto nuova');
  const r = await get(anna); assert.equal(r.type, 'image/jpeg'); assert.ok(jpg.equals(r.body)); assert.equal((await get()).status, 401);
  assert.equal((await boss('/api/config', { key: 'photo', value: 'x' })).status, 400);
  assert.equal((await send(null)).cfg.photo, undefined); assert.equal((await get(anna)).status, 404);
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
  assert.equal((await anna('/api/people', { phone: '333 000 0000', surname: 'X', name: 'Y' })).status, 403);
  const [roma] = (await desk('/api/places', { q: 'roma', birth: '1980-01-01' })).places;
  assert.equal(roma.code, 'H501');
  const mario = { surname: ' De  Rossi ', name: 'Mario', sex: 'M', birth: '1980-01-01', place: roma, phone: '+39 333 123 4567', email: 'mario@example.com' };
  const r = await desk('/api/people', mario), p = r.person;
  assert.equal(r.status, 200); assert.equal(p.surname, 'De Rossi'); assert.equal(p.cf, 'DRSMRA80A01H501S'); assert.equal(p.birth, '1980-01-01');
  assert.equal((await desk('/api/people', mario)).status, 409);
  for (const bad of [{ surname: '' }, { name: '123' }, { phone: '' }, { phone: 'abc' }, { birth: '2999-01-01' }, { birth: '1980-02-30' }, { place: { code: 'H501', label: 'Milano (MI)' } }, { email: 'mario' }, { cf: 'RSSMRA80A01H501A' }, { sex: 'X' }])
    assert.equal((await desk('/api/people', { ...mario, ...bad })).status, 400, JSON.stringify(bad));
  // Bastano nome, cognome e telefono: il codice resta vuoto e più persone possono averlo vuoto.
  for (const name of ['Uno', 'Due']) assert.equal((await desk('/api/people', { phone: '333 000 0000', surname: 'Incompleto', name })).person.cf, '');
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
  assert.equal((await desk('/api/people', { phone: '333 000 0000', surname: 'A', name: 'B', prov: '1x' })).status, 400);
  let p = await add({ address: 'Via  Roma 1', cap: '24121', city: 'Bergamo', prov: 'bg' });
  assert.deepEqual([p.address, p.cap, p.city, p.prov], ['Via Roma 1', '24121', 'Bergamo', 'BG']);
  const w = R.add(D, 40), row = async id => (await state(w, w)).b.find(x => x.id === id), f = form({ date: w, person: p.id, name: 'altro', phone: p.phone });
  let { b: [b] } = await desk('/api/bookings', f);
  assert.equal(b.name, 'Longhi Ada'); assert.equal(b.pl[0].n, 'Longhi Ada'); assert.equal(b.person, p.id);
  assert.equal((await desk('/api/bookings', { ...f, start: 900, person: 999999 })).status, 409);
  b = (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 0, paid: true })).b;
  // Una correzione alla scheda arriva alla prenotazione, senza toccare i pagamenti.
  p = (await desk('/api/people/' + p.id, { ...p, surname: 'Longo', phone: '333 000 2222' })).person;
  b = await row(b.id);
  assert.equal(b.name, 'Longo Ada'); assert.equal(b.phone, '3330002222'); assert.equal(b.pl[0].paid, 1000);
  // Annullata, persona eliminata, poi ripristinata: torna senza collegamento.
  const c = await desk(`/api/bookings/${b.id}/cancel`, { rev: b.rev });
  assert.equal((await desk(`/api/people/${p.id}/delete`, { rev: p.rev })).status, 200);
  assert.equal((await desk('/api/undo', { op: c.op })).status, 200);
  b = await row(b.id);
  assert.equal(b.name, 'Longo Ada'); assert.equal(b.person, null);
  // Cambiare a mano il primo nome scioglie il collegamento.
  const q = await add(), { b: [d] } = await desk('/api/bookings', { ...f, start: 900, person: q.id });
  assert.equal((await desk(`/api/bookings/${d.id}/player`, { rev: d.rev, i: 1, n: 'Ospite' })).b.person, q.id);
  const other = (await desk(`/api/bookings/${d.id}/player`, { rev: d.rev + 1, i: 0, n: 'Altra' })).b;
  assert.equal(other.person, null); assert.equal(other.phone, '', 'il telefono era dell’altra persona');
  assert.equal((await anna('/api/people/' + q.id)).status, 403);
});

test('giocatori: altri posti con il nome di chi prenota, scelti dall’anagrafica, tariffa solo da chi prenota', async () => {
  const d = R.add(D, 43), end = R.add(d, 5), add = async (name, phone) => (await desk('/api/people', { surname: 'Posto', name, phone })).person;
  const socio = await add('Socio', '333 111 1111'), amico = await add('Amico', '333 222 2222');
  const { type } = await boss('/api/card-types', { name: 'Posti', price: 0, expires: end });
  await desk('/api/memberships', { person: socio.id, type: type.id, start: R.today(), price: 0, end });
  let { b: [b] } = await desk('/api/bookings', form({ date: d, person: amico.id, phone: amico.phone }));
  const set = async (i, who) => { const r = await desk(`/api/bookings/${b.id}/player`, { rev: b.rev, i, ...who }); if (r.b) b = r.b; return r.status; }, names = () => b.pl.map((_, i) => R.playerName(b, i));
  assert.deepEqual(names(), Array(4).fill('Posto Amico')); assert.equal(b.price, 4000);
  // Un socio tra gli altri giocatori non cambia la tariffa.
  await set(1, { person: socio.id }); await set(2, { n: 'Ospite' });
  assert.deepEqual(names(), ['Posto Amico', 'Posto Socio', 'Ospite', 'Posto Amico']); assert.equal(b.price, 4000); assert.equal(b.pl[1].p, socio.id);
  await desk('/api/people/' + socio.id, { ...socio, surname: 'Corretto' });
  b = (await state(d, d)).b.find(x => x.id === b.id);
  assert.equal(R.playerName(b, 1), 'Corretto Socio'); assert.equal(b.name, 'Posto Amico'); assert.equal(b.phone, amico.phone);
  // Spostando la prenotazione i posti restano assegnati.
  b = (await desk('/api/bookings/' + b.id, form({ date: d, start: 630, person: amico.id, phone: amico.phone, rev: b.rev }))).b;
  assert.equal(b.pl[1].p, socio.id); assert.equal(b.pl[2].n, 'Ospite');
  // Cambia chi prenota: tariffa, telefono e posti liberi lo seguono.
  await set(0, { person: socio.id });
  assert.deepEqual([b.name, b.person, b.phone, b.cat, b.price], ['Corretto Socio', socio.id, socio.phone, 'socio', 3200]);
  assert.equal(R.playerName(b, 3), 'Corretto Socio');
  await set(2, { n: '' }); assert.equal(b.pl[2].n, '');
  assert.equal(await set(0, { n: ' ' }), 400); assert.equal(await set(1, { person: 999999 }), 409);
  // Le prenotazioni fatte prima avevano "Giocatore 2": l'aggiornamento libera quei posti e non tocca gli altri.
  await pool.query('UPDATE bookings SET pl = $2 WHERE id = $1', [b.id, JSON.stringify([{ n: 'Uno', paid: 0 }, { n: 'Giocatore 2', paid: 800 }, { n: 'Ospite', paid: 0 }, { n: 'Giocatore 4', paid: 0 }])]);
  await pool.query('DELETE FROM schema_version WHERE v >= 7'); await migrate(pool);
  b = (await state(d, d)).b.find(x => x.id === b.id);
  assert.deepEqual(b.pl, [{ n: 'Uno', paid: 0 }, { n: '', paid: 800 }, { n: 'Ospite', paid: 0 }, { n: '', paid: 0 }]);
});

test('tessere: chi la compra diventa socio, alla scadenza o se annullata torna frequentatore', async () => {
  const t0 = R.today(), end = R.add(t0, 200), end2 = R.add(end, 365), cash = async () => total((await state(t0, t0)).cash), c0 = await cash();
  const add = async name => (await desk('/api/people', { phone: '333 000 0000', surname: 'Tesserato', name })).person, get = async id => (await desk('/api/people/' + id)).person;
  assert.equal((await desk('/api/card-types', { name: 'Adulto', price: 12000, expires: end })).status, 403);
  for (const bad of [{ name: '' }, { price: -1 }, { price: 1.5 }, { expires: '' }, { expires: R.add(t0, -1) }]) assert.equal((await boss('/api/card-types', { name: 'Adulto', price: 12000, expires: end, ...bad })).status, 400);
  const { type } = await boss('/api/card-types', { name: 'Adulto', price: 12000, expires: end });
  const p = await add('Uno'), sale = o => { const s = o?.start ?? t0; return { person: p.id, type: type.id, start: s, price: 12000, end, ...o }; };
  assert.equal(p.card, null);
  assert.equal((await anna('/api/memberships', sale())).status, 403);
  assert.equal((await desk('/api/memberships', sale({ price: 1 }))).status, 409, 'costo diverso da quello visto');
  assert.equal((await desk('/api/memberships', sale({ start: R.add(end, 1) }))).status, 400, 'inizio dopo la scadenza');
  // Due vendite nello stesso istante: una sola tessera, un solo incasso.
  const rs = await Promise.all([1, 2, 3, 4].map(() => desk('/api/memberships', sale())));
  assert.deepEqual(rs.map(r => r.status).sort(), [200, 409, 409, 409]);
  const m = rs.find(r => r.status === 200).card;
  assert.equal((await get(p.id)).card, end); assert.equal(await cash() - c0, 12000);
  // Il rinnovo parte dal giorno dopo; il nuovo costo e la nuova scadenza non toccano le tessere vendute.
  await boss('/api/card-types/' + type.id, { ...type, price: 15000, expires: end2 });
  const next = await desk('/api/memberships', sale({ start: R.add(end, 1), price: 15000, end: end2 }));
  assert.equal(next.status, 200); assert.equal((await get(p.id)).card, end); assert.equal((await get(p.id)).card_last, next.card.end);
  const list = (await desk('/api/memberships/search', { q: 'tesserato uno' })).cards;
  assert.deepEqual(list.map(x => x.price), [15000, 12000]);
  // Modulo da firmare: solo per il personale, anche con la scheda incompleta.
  const pdf = (id, who = desk) => fetch(`${base}/api/memberships/${id}/form.pdf`, { headers: { cookie: who.cookie() } });
  assert.equal((await pdf(m.id, anna)).status, 403); assert.equal((await pdf(999999)).status, 404);
  const f = await pdf(m.id), body = Buffer.from(await f.arrayBuffer()); assert.deepEqual([f.status, f.headers.get('content-type')], [200, 'application/pdf']);
  assert.match(f.headers.get('content-disposition'), /tesseramento-tesserato-uno\.pdf/); assert.equal(body.subarray(0, 5).toString(), '%PDF-');
  // Si rinnova solo se c'è in vendita una tessera che dura più dell'ultima che ha.
  const renew = async on => { await boss('/api/card-types/' + type.id, { ...type, price: 15000, expires: on, active: true }); return (await get(p.id)).renew; };
  assert.equal((await get((await add('Senza')).id)).renew, false);
  const others = (await pool.query('UPDATE card_types SET active = false WHERE active AND id <> $1 RETURNING id', [type.id])).rows.map(r => r.id);
  assert.deepEqual([await renew(end2), await renew(R.add(end2, 1)), await renew(end2)], [false, true, false]);
  await boss('/api/card-types/' + type.id, { ...type, price: 15000, expires: R.add(end2, 1), active: false }); assert.equal((await get(p.id)).renew, false, 'non più in vendita');
  await renew(end2); await pool.query('UPDATE card_types SET active = true WHERE id = ANY ($1)', [others]);
  // Annullate: denaro restituito una volta sola, di nuovo frequentatore.
  for (const x of [m, next.card]) assert.equal((await desk(`/api/memberships/${x.id}/cancel`, {})).status, 200);
  assert.equal((await desk(`/api/memberships/${m.id}/cancel`, {})).status, 409);
  assert.equal(await cash(), c0); assert.equal((await get(p.id)).card, null);
  assert.equal((await pdf(m.id)).status, 409, 'tessera annullata');
  // Scaduta ieri: di nuovo frequentatore, senza che nessuno faccia nulla.
  const q = await add('Due'); await desk('/api/memberships', sale({ person: q.id, price: 15000, end: end2 }));
  await pool.query('UPDATE memberships SET start_date = start_date - 400, end_date = $2 WHERE person_id = $1', [q.id, R.add(t0, -1)]);
  assert.equal((await get(q.id)).card, null);
  // Eliminata la persona, la vendita resta senza nome. Fuori vendita: non si vende più.
  assert.equal((await desk(`/api/people/${q.id}/delete`, { rev: q.rev })).status, 200);
  assert.ok((await desk('/api/memberships/search', { q: '' })).cards.some(x => x.person === null && x.who === null));
  assert.equal((await pdf((await pool.query('SELECT max(id) AS id FROM memberships WHERE person_id IS NULL')).rows[0].id)).status, 409, 'persona eliminata');
  assert.equal(await cash() - c0, 15000);
  await pool.query('UPDATE card_types SET expires = $1 WHERE id = $2', [R.add(t0, -1), type.id]);
  assert.equal((await desk('/api/memberships', sale({ price: 15000, end: R.add(t0, -1) }))).status, 409, 'tipo scaduto');
  assert.equal((await boss('/api/card-types/' + type.id, { ...type, expires: R.add(t0, -1), active: false })).status, 200);
  assert.equal((await desk('/api/memberships', sale())).status, 409);
});

test('tessere: la scheda completata durante la vendita si salva con la tessera, o niente', async () => {
  const t0 = R.today(), end = R.add(t0, 90), { type } = await boss('/api/card-types', { name: 'Con scheda', price: 2000, expires: end });
  const { person: p } = await desk('/api/people', { surname: 'Nuovosocio', name: 'Ada', phone: '333 000 0000' }), get = async () => (await desk('/api/people/' + p.id)).person;
  const [place] = (await desk('/api/places', { q: 'Bergamo', birth: '1990-05-01' })).places;
  const full = { ...p, sex: 'F', birth: '1990-05-01', place, address: 'Via Roma 1', cap: '24100', city: 'Bergamo', prov: 'BG', email: 'ada.nuova@example.com' };
  const sell = details => desk('/api/memberships', { person: p.id, type: type.id, start: t0, price: 2000, end, details });
  for (const [o, m] of [[{ address: ' ' }, /manca: via/], [{ sex: '' }, /codice fiscale/], [{ cap: '', city: '' }, /mancano: CAP, comune/], [{ email: ' ' }, /manca: email/]]) { const r = await sell({ ...full, ...o }); assert.equal(r.status, 400); assert.match(r.error, m); }
  assert.equal((await sell({ ...full, rev: p.rev + 1 })).status, 409);
  const none = await desk('/api/memberships', { person: p.id, type: type.id, start: t0, price: 2000, end, asIs: true }); assert.equal(none.status, 400); assert.match(none.error, /mancano: data di nascita/);
  let now = await get(); assert.deepEqual([now.address, now.card, now.rev], ['', null, p.rev], 'niente a metà');
  assert.equal((await sell(full)).status, 200);
  now = await get(); assert.deepEqual([now.city, now.card, now.place.label, now.cf.length, R.missingForCard(now)], ['Bergamo', end, place.label, 16, []]);
  // Un minorenne può non avere l'email; chi compie 18 anni oggi no.
  const { person: k } = await desk('/api/people', { surname: 'Nuovosocio', name: 'Leo', phone: '333 000 0000' }), y = n => `${+t0.slice(0, 4) - n}${t0.slice(4)}`.replace('02-29', '02-28');
  const kid = birth => desk('/api/memberships', { person: k.id, type: type.id, start: t0, price: 2000, end, details: { ...full, id: k.id, rev: k.rev, surname: k.surname, name: k.name, sex: 'M', birth, email: '' } });
  assert.match((await kid(y(18))).error, /manca: email/); assert.equal((await kid(R.add(y(18), 1))).status, 200);
  assert.deepEqual(['2008-02-29', '2008-03-01'].map(b => R.isMinor(b, '2026-02-28')), [true, true]); assert.equal(R.isMinor('2008-02-29', '2026-03-01'), false);
  // Se la tessera non si può vendere, nemmeno la scheda cambia.
  assert.equal((await sell({ ...now, city: 'Milano' })).status, 409); assert.equal((await get()).city, 'Bergamo');
});

test('tariffa: segue la tessera di chi prenota, data per data', async () => {
  const w = R.add(D, 50), end = R.add(w, 7), p = (await desk('/api/people', { phone: '333 000 0000', surname: 'Tariffa', name: 'Ugo' })).person;
  const { type } = await boss('/api/card-types', { name: 'Prova', price: 0, expires: end }), t0 = R.today();
  const { card } = await desk('/api/memberships', { person: p.id, type: type.id, start: t0, price: 0, end });
  assert.equal(card.end, end);
  const f = form({ date: w, person: p.id, cat: 'esterno' }), dates = [w, end, R.add(end, 7)];
  assert.deepEqual(await Promise.all(dates.map(async date => (await desk('/api/check', { ...f, date })).cat)), ['socio', 'socio', 'esterno']);
  const { b } = await desk('/api/bookings', { ...f, dates });
  assert.deepEqual(b.map(x => [x.cat, x.price]), [['socio', 3200], ['socio', 3200], ['esterno', 4000]]);
  // Spostata oltre la scadenza passa a esterno; un nome fuori anagrafica non può chiedere la tariffa socio.
  assert.equal((await desk('/api/bookings/' + b[1].id, { ...f, rev: 1, date: R.add(end, 1) })).b.price, 4000);
  assert.equal((await desk('/api/bookings', form({ date: w, start: 900, cat: 'socio' }))).b[0].price, 4000);
  // Al posto della persona un altro nome: tariffa esterno.
  const r = await desk(`/api/bookings/${b[0].id}/player`, { rev: 1, i: 0, n: 'Ospite' });
  assert.deepEqual([r.b.cat, r.b.price, r.b.person], ['esterno', 4000, null]);
  // La prenotazione fatta da un giocatore socio tiene la sua tariffa quando la segreteria la sposta.
  const a = (await anna('/api/play', { court: 's1', sport: 'squash', date: D, start: 1200, dur: 60, np: 2 })).b;
  const m = (await desk('/api/bookings/' + a.id, { ...a, start: 1260, np: 2 })).b;
  assert.deepEqual([a.cat, m.cat, m.price], ['socio', 'socio', 1200]);
});

test('accesso collegato: la tariffa del giocatore segue la tessera della sua scheda', async () => {
  const w = R.add(R.today(), 3), f = { court: 's1', sport: 'squash', date: w, dur: 60, np: 2 }, t0 = R.today();
  const p = (await desk('/api/people', { phone: '333 000 0000', surname: 'Collegata', name: 'Rita' })).person;
  const r = await desk('/api/users', { login: 'rita', name: 'Rita', role: 'giocatore', person: p.id }), rita = await enter('rita', r.temp, 'password-rita');
  assert.equal(r.user.who, 'Collegata Rita'); assert.equal(r.user.card, null);
  assert.equal((await desk('/api/users', { login: 'rita2', name: 'Rita', role: 'giocatore', person: p.id })).status, 409, 'una persona, un accesso');
  assert.equal((await desk('/api/users', { login: 'rita3', name: 'Rita', role: 'giocatore', person: 999999 })).status, 409);
  const a = (await rita('/api/play', { ...f, start: 600 })).b;
  assert.deepEqual([a.cat, a.price, a.name, a.person], ['esterno', 1400, 'Collegata Rita', p.id]);
  const v = (await rita('/api/play')).v, { type } = await boss('/api/card-types', { name: 'Breve', price: 0, expires: w });
  const { card } = await desk('/api/memberships', { person: p.id, type: type.id, start: t0, price: 0, end: w });
  assert.deepEqual((await rita('/api/play?v=' + v)).mycards, [{ s: t0, e: w }]);
  assert.equal((await rita('/api/play', { ...f, start: 660 })).b.price, 1000);
  assert.equal((await rita('/api/play', { ...f, date: R.add(w, 1), start: 660 })).b.price, 1400, 'dopo la scadenza');
  // Tolto il collegamento non è più socio, anche con la pagina già aperta, e per prenotare deve dare i suoi dati.
  const v2 = (await rita('/api/play')).v;
  assert.equal((await desk('/api/users/' + r.user.id, { ...r.user, person: null })).status, 200);
  assert.deepEqual((await rita('/api/play?v=' + v2)).mycards, []);
  const no = await rita('/api/play', { ...f, start: 720 }); assert.equal(no.status, 409); assert.equal(no.need, true);
  assert.equal((await desk(`/api/memberships/${card.id}/cancel`, {})).status, 200);
});

test('aziende: controlli su partita IVA, IBAN e altri codici', () => {
  const ok = { vat: ['IT 0074 3110157', '00743110157'], cf: ['00743110157', '00743110157'], iban: ['it60 X054 2811 1010 0000 0123 456', 'IT60X0542811101000000123456'],
    sdi: ['abc1234', 'ABC1234'], rea: ['bg 123456', 'BG-123456'], prov: ['bg', 'BG'], web: ['www.circolo.it', 'www.circolo.it'] };
  for (const [k, x] of Object.entries(ok)) assert.deepEqual(CO.read(k, x[0]), { v: x[1] }, k);
  for (const [k, v] of [['vat', '00743110158'], ['vat', '00000000000'], ['cf', 'RSSMRA80A01H501X'], ['iban', 'IT60X0542811101000000123457'], ['sdi', '12345'], ['cap', '2412'],
    ['web', 'javascript:alert(1)'], ['pec', 'x@'], ['regime', 'Inventato'], ['name', 'x'.repeat(121)], ['__proto__', 'x'], ['altro', 'x'], ['name', 1]]) assert.ok(CO.read(k, v).error, k + ' ' + v);
  for (const k of Object.keys(CO.FIELDS)) assert.deepEqual(CO.read(k, '  '), { v: '' }, 'si può lasciare vuoto: ' + k);
});

test('aziende: due, solo per il gestore, una casella alla volta, con il logo', async () => {
  const list = async () => Object.fromEntries((await boss('/api/companies')).companies.map(c => [c.id, c]));
  assert.deepEqual(Object.keys(await list()), ['fiscale', 'soci']);
  for (const c of [desk, anna]) for (const [p, b] of [['/api/companies'], ['/api/companies', { id: 'soci', key: 'name', value: 'x' }], ['/api/companies/logo?id=soci'], ['/api/companies/logo', { id: 'soci' }]])
    assert.equal((await c(p, b)).status, 403);
  // Due salvataggi insieme su caselle diverse restano entrambi.
  await Promise.all([boss('/api/companies', { id: 'soci', key: 'name', value: ' ASD  Prova ' }), boss('/api/companies', { id: 'soci', key: 'cf', value: '00743110157' })]);
  assert.equal((await boss('/api/companies', { id: 'soci', key: 'vat', value: '123' })).status, 400);
  assert.equal((await boss('/api/companies', { id: 'terza', key: 'name', value: 'x' })).status, 400);
  assert.deepEqual((await list()).soci.data, { name: 'ASD Prova', cf: '00743110157' });
  assert.deepEqual((await list()).fiscale.data, {});

  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(200000, 7)]), send = b => boss('/api/companies/logo', { id: 'soci', png: b.toString('base64') });
  assert.equal((await send(Buffer.from('<svg/>'))).status, 400);
  assert.equal((await send(Buffer.concat([png, Buffer.alloc(CO.LOGO_MAX - png.length + 1)]))).status, 400);
  const { company } = await send(png); assert.ok(company.logo);
  const get = () => fetch(base + '/api/companies/logo?id=soci', { headers: { cookie: boss.cookie() } }), r = await get();
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.ok(png.equals(Buffer.from(await r.arrayBuffer())));
  assert.equal((await boss('/api/companies', { id: 'soci', key: 'name', value: 'y'.repeat(40000) })).status, 413, 'il limite più alto vale solo per il logo');
  assert.equal((await boss('/api/companies/logo', { id: 'soci' })).company.logo, null);
  assert.equal((await get()).status, 404);
});

test('incassi: ogni quota va all’azienda di chi la paga', async () => {
  const t = R.today(), firms = async () => { const c = (await state(t, t)).cash[t] ?? {}; return [c.fiscale ?? 0, c.soci ?? 0]; };
  let z = await firms(); const delta = async () => { const n = await firms(), d = [n[0] - z[0], n[1] - z[1]]; z = n; return d; };
  const mk = async name => (await desk('/api/people', { phone: '333 000 0000', surname: 'Cassa', name })).person, socio = await mk('Socio'), altro = await mk('Altro');
  const w = R.add(t, 9), { type } = await boss('/api/card-types', { name: 'Cassa', price: 5000, expires: w });
  const { card } = await desk('/api/memberships', { person: socio.id, type: type.id, start: t, price: 5000, end: w });
  assert.deepEqual(await delta(), [0, 5000], 'la tessera è dell’azienda dei soci');
  let b = (await desk('/api/bookings', form({ date: w, start: 1200, name: '', person: socio.id }))).b[0];
  const go = async (path, body) => { const r = await desk(`/api/bookings/${b.id}${path}`, { rev: b.rev, ...body }); assert.equal(r.status, 200); b = r.b; }, q = R.shares(b)[0];
  await go('/player', { i: 1, person: altro.id }); await go('/player', { i: 2, n: 'Ospite' });
  await go('/pay', { all: true });
  assert.deepEqual(await delta(), [2 * q, 2 * q], 'socio e posto libero ai soci, frequentatore e ospite alla fiscale');
  // Un nome corretto dopo il pagamento sposta la quota, senza cambiare il totale.
  await go('/player', { i: 1, person: null, n: '' }); assert.deepEqual(await delta(), [-q, q]);
  await go('/player', { i: 1, person: altro.id }); assert.deepEqual(await delta(), [q, -q]);
  await go('/pay', { i: 1, paid: false }); assert.deepEqual(await delta(), [-q, 0]);
  await go('/pay', { i: 1, paid: true }); assert.deepEqual(await delta(), [q, 0]);
  // Spostata dopo la scadenza della tessera: chi ha prenotato quel giorno non è socio. Il ripristino la riporta indietro.
  const r = await desk('/api/bookings/' + b.id, { ...b, date: R.add(w, 1), np: 4 }); assert.equal(r.status, 200);
  assert.deepEqual(await delta(), [2 * q, -2 * q]);
  assert.equal((await desk('/api/undo', { op: r.op })).status, 200); assert.deepEqual(await delta(), [-2 * q, 2 * q]);
  b = (await state(w, w)).b.find(x => x.id === b.id);
  // Tessera annullata: la restituzione esce dall'azienda che aveva incassato.
  assert.equal((await desk(`/api/memberships/${card.id}/cancel`, {})).status, 200); assert.deepEqual(await delta(), [0, -5000]);
  await go('/pay', { i: 0, paid: false }); assert.deepEqual(await delta(), [0, -q]);
  // L'aggiornamento assegna gli incassi già fatti con la stessa regola.
  await go('/pay', { i: 0, paid: true }); await delta();
  const rows = async () => (await pool.query('SELECT id, company FROM payments WHERE booking_id = $1 AND player IN (1, 2) ORDER BY id DESC LIMIT 2', [b.id])).rows, was = await rows();
  await pool.query('ALTER TABLE payments DROP COLUMN company; DELETE FROM schema_version WHERE v >= 11'); await migrate(pool);
  assert.deepEqual(await rows(), was);
  assert.equal((await pool.query('SELECT count(*) AS n FROM payments WHERE membership_id IS NOT NULL AND company <> $1', ['soci'])).rows[0].n, 0);
});

test('Proshop: articoli venduti senza prenotazione, incassati subito dall’azienda giusta', async () => {
  const t = R.today(), look = async () => { const s = await state(t, t), c = s.cash[t] ?? {}; return [c.fiscale ?? 0, c.soci ?? 0, s.shop[t] ?? 0]; };
  let z = await look(); const delta = async () => { const n = await look(), d = n.map((x, i) => x - z[i]); z = n; return d; };
  const mk = async name => (await desk('/api/people', { phone: '333 000 0000', surname: 'Proshop', name })).person, socio = await mk('Socio'), altro = await mk('Altro');
  const { type } = await boss('/api/card-types', { name: 'Proshop', price: 0, expires: R.add(t, 9) });
  const { card } = await desk('/api/memberships', { person: socio.id, type: type.id, start: t, price: 0, end: type.expires });
  const { article: grip } = await boss('/api/articles', { name: 'Grip', price: 450 }), { article: tubo } = await boss('/api/articles', { name: 'Tubo palline', price: 700 });
  const one = (a, q) => ({ id: a.id, q, price: a.price }), sell = (o, who = desk) => who('/api/sales', { key: crypto.randomUUID(), person: null, items: [one(grip, 2), one(tubo, 1)], ...o });
  assert.equal((await sell({}, anna)).status, 403); assert.equal((await anna('/api/sales/search', { q: '' })).status, 403);
  for (const x of [{ items: [] }, { items: [one(grip, 0)] }, { key: 'x' }, { key: undefined }]) assert.equal((await sell(x)).status, 400);
  assert.equal((await sell({ items: [{ ...one(grip, 1), price: 1 }] })).status, 409, 'prezzo diverso da quello visto');
  assert.equal((await sell({ person: 999999 })).status, 409);
  assert.deepEqual(await delta(), [0, 0, 0]);
  // Lo stesso invio ripetuto è una vendita sola.
  const key = crypto.randomUUID(), a = (await sell({ key })).sale; assert.equal(a.total, 1600); assert.equal((await sell({ key })).sale.id, a.id);
  assert.deepEqual(await delta(), [1600, 0, 1600], 'senza nome: azienda fiscale');
  await sell({ person: altro.id }); assert.deepEqual(await delta(), [1600, 0, 1600]);
  const b = (await sell({ person: socio.id })).sale; assert.deepEqual(await delta(), [1600, 0, 1600], 'anche se compra un socio');
  // Un nuovo prezzo o la tessera annullata non toccano il venduto, e una vendita registrata non si cancella.
  await boss('/api/articles/' + grip.id, { name: 'Grip', price: 900 }); await desk(`/api/memberships/${card.id}/cancel`, {});
  for (const who of [desk, boss]) assert.equal((await who(`/api/sales/${b.id}/cancel`, {})).status, 404);
  assert.deepEqual(await delta(), [0, 0, 0]);
  const list = async q => (await desk('/api/sales/search', { q })).sales;
  assert.deepEqual((await list('')).map(s => [s.who, s.st, s.total]), [['Proshop Socio', 'ok', 1600], ['Proshop Altro', 'ok', 1600], [null, 'ok', 1600]]);
  assert.equal((await list('altro')).length, 1);
  // Eliminando la persona la vendita resta.
  assert.equal((await desk(`/api/people/${altro.id}/delete`, { rev: altro.rev })).status, 200);
  assert.equal((await list('')).length, 3); assert.deepEqual(await delta(), [0, 0, 0]);
});

test('conto crediti: ricarica con lo sconto della categoria, incassato solo quanto pagato', async () => {
  const t = R.today(), cash = async () => { const c = (await state(t, t)).cash[t] ?? {}; return [c.fiscale ?? 0, c.soci ?? 0]; };
  let z = await cash(); const delta = async () => { const n = await cash(), d = n.map((x, i) => x - z[i]); z = n; return d; };
  const set = (key, value, who = boss) => who('/api/config', { key, value });
  const mk = async name => (await desk('/api/people', { phone: '333 000 0000', surname: 'Credito', name })).person, socio = await mk('Socio'), altro = await mk('Altro');
  assert.equal(socio.credit, 0);
  const { type } = await boss('/api/card-types', { name: 'Credito', price: 0, expires: R.add(t, 9) });
  await desk('/api/memberships', { person: socio.id, type: type.id, start: t, price: 0, end: type.expires });
  const top = (o, who = desk) => who('/api/credits', { key: crypto.randomUUID(), person: socio.id, paid: 10000, bonus: 0, ...o });
  // All'inizio nessuno sconto; lo cambia solo il gestore.
  assert.deepEqual((await state()).cfg.credit, { pct: 0 });
  assert.equal((await set('credit.pct', 10, desk)).status, 403);
  for (const [k, v] of [['credit.pct', -1], ['credit.pct', 101], ['credit.pct', null], ['credit.who', 'tutti'], ['credit.x', 1]]) assert.equal((await set(k, v)).status, 400);
  assert.equal((await set('credit.pct', 10)).status, 200);
  assert.equal((await top({}, anna)).status, 403); assert.equal((await anna('/api/credits/search', { q: '' })).status, 403);
  for (const x of [{ paid: 0 }, { paid: -100 }, { paid: 10.5 }, { paid: 1e6 + 1 }, { key: 'x' }, { key: undefined }, { person: null }]) assert.equal((await top({ bonus: 1000, ...x })).status, 400);
  assert.equal((await top({ person: 999999 })).status, 409);
  assert.equal((await top()).status, 409, 'sconto diverso da quello visto');
  assert.deepEqual(await delta(), [0, 0]);
  // Lo stesso invio ripetuto, anche nello stesso istante, è una ricarica sola.
  const key = crypto.randomUUID(), same = await Promise.all([1, 2, 3].map(() => top({ key, bonus: 1000 })));
  assert.deepEqual(same.map(r => [r.status, r.balance, r.credit.id]), Array(3).fill([200, 11000, same[0].credit.id]));
  assert.deepEqual(await delta(), [0, 10000], 'lo sconto non è un incasso');
  // Solo i soci: il frequentatore non ricarica, con o senza sconto. Con la tessera sì, e quando finisce il credito gli resta.
  for (const bonus of [0, 1000]) { const r = await top({ person: altro.id, bonus }); assert.equal(r.status, 409); assert.match(r.error, /solo per i soci/); }
  assert.equal((await desk('/api/people/' + altro.id)).person.credit, 0); assert.deepEqual(await delta(), [0, 0]);
  const card = await makeMember(altro); await set('credit.pct', 0);
  assert.equal((await top({ person: altro.id })).balance, 10000); assert.deepEqual(await delta(), [0, 10000]);
  await set('credit.pct', 7.5);
  assert.equal((await top({ person: altro.id, paid: 1050, bonus: 79 })).balance, 11129); assert.deepEqual(await delta(), [0, 1050]);
  await desk(`/api/memberships/${card.id}/cancel`, {});
  assert.equal((await top({ person: altro.id, paid: 1050, bonus: 79 })).status, 409); assert.equal((await desk('/api/people/' + altro.id)).person.credit, 11129);
  // Una tessera che inizia domani non basta.
  const next = await desk('/api/memberships', { person: altro.id, type: type.id, start: R.add(t, 1), price: 0, end: type.expires }); assert.equal(next.status, 200);
  assert.equal((await top({ person: altro.id, paid: 1050, bonus: 79 })).status, 409);
  // Il saldo si vede nella scheda e dopo ogni movimento; le ricariche fatte restano com'erano.
  assert.equal((await desk('/api/people/' + socio.id)).person.credit, 11000);
  const list = async q => (await desk('/api/credits/search', { q })).credits.map(k => [k.who, k.paid, k.bonus, k.pct, k.balance]);
  assert.deepEqual(await list('credito'), [['Credito Altro', 1050, 79, 7.5, 11129], ['Credito Altro', 10000, 0, 0, 10000], ['Credito Socio', 10000, 1000, 10, 11000]]);
  assert.equal((await list('socio credito')).length, 1);
  // Eliminando la persona gli incassi restano.
  assert.equal((await desk(`/api/people/${altro.id}/delete`, { rev: altro.rev })).status, 200);
  assert.deepEqual(await delta(), [0, 0]); assert.equal((await desk('/api/credits/search', { q: '' })).total, 3);
});

test('conto crediti: paga quote e Proshop fin dove basta, senza contare due volte l’incasso', async () => {
  const t = R.today(), d = R.add(D, 60), look = async () => { const s = await state(t, t); return [total(s.cash), s.used[t] ?? 0]; };
  await boss('/api/config', { key: 'credit.pct', value: 0 });
  const mk = async (name, paid) => { const p = (await desk('/api/people', { phone: '333 000 0000', surname: 'Spesa', name })).person; if (paid) await oldTopup(p, paid); return p; }; // non più soci: il loro credito si spende ancora
  const uno = await mk('Uno', 2500), due = await mk('Due', 600), zero = await mk('Zero'), saldo = async p => (await desk('/api/people/' + p.id)).person.credit;
  let z = await look(); const delta = async () => { const n = await look(), x = n.map((v, i) => v - z[i]); z = n; return x; };
  const book = async o => (await desk('/api/bookings', form({ court: 'p1', date: d, person: uno.id, ...o }))).b[0];
  let b = await book({ start: 600 });
  const go = async (path, body, status = 200) => { const r = await desk(`/api/bookings/${b.id}${path}`, { rev: b.rev, ...body }); assert.equal(r.status, status); if (r.b) b = r.b; return r; };
  // Quote da 10 €: posti 0 e 3 di Uno, 1 di Due che ha solo 6 €, 2 di un ospite fuori anagrafica.
  await go('/player', { i: 1, person: due.id }); await go('/player', { i: 2, n: 'Ospite' });
  await go('/pay', { i: 2, credit: true }, 409);
  const { purse } = await go('/pay', { all: true, credit: true }); assert.deepEqual(purse, { [uno.id]: 500, [due.id]: 0 });
  assert.deepEqual(b.pl.map(p => [p.paid, p.cr ?? 0]), [[1000, 1000], [600, 600], [0, 0], [1000, 1000]]); assert.equal(R.due(b), 1400);
  assert.deepEqual([await saldo(uno), await saldo(due)], [500, 0]); assert.deepEqual(await delta(), [0, 2600], 'nessun nuovo incasso');
  assert.deepEqual((await state()).purse[uno.id], 500); assert.equal((await state()).purse[due.id], undefined);
  await go('/pay', { i: 1, credit: true }, 409);
  assert.equal((await go('/pay', { i: 1, paid: false })).purse[due.id], 600, 'il credito già usato si può rimettere sul conto'); await go('/pay', { i: 1, credit: true }); await delta();
  await go('/pay', { i: 1, paid: true }); assert.deepEqual(await delta(), [400, 0], 'in contanti solo il resto');
  // Il posto cambia nome: il credito resta di chi l'ha speso, e torna a lui insieme al denaro.
  await go('/player', { i: 1, person: zero.id }); await go('/pay', { i: 1, paid: false });
  assert.deepEqual([b.pl[1].paid, b.pl[1].cr, await saldo(due), await saldo(zero)], [0, undefined, 600, 0]); assert.deepEqual(await delta(), [-400, -600]);
  // Annullata: si rende il credito, non denaro.
  await go('/cancel', {}); b = (await state(d, d)).b.find(x => x.id === b.id); assert.equal(R.refund(b), 2000);
  await go('/pay', { i: 0, paid: true }); await go('/pay', { i: 3, paid: true }); assert.equal(await saldo(uno), 2500); assert.deepEqual(await delta(), [0, -2000]);
  // Due pagamenti nello stesso istante su prenotazioni diverse: il saldo non va sotto zero.
  const two = await Promise.all([book({ start: 720 }), book({ start: 840 }), book({ start: 960 })]);
  const rs = await Promise.all(two.map(x => desk(`/api/bookings/${x.id}/pay`, { rev: x.rev, all: true, credit: true })));
  assert.equal(rs.flatMap(r => r.b?.pl ?? []).reduce((s, p) => s + (p.cr ?? 0), 0), 2500); assert.equal(await saldo(uno), 0); assert.deepEqual(await delta(), [0, 2500]);
  // Proshop: serve chi compra, si usa solo il credito visto e il resto si incassa.
  const { article: a } = await boss('/api/articles', { name: 'Fascia', price: 1000 });
  const sell = o => desk('/api/sales', { key: crypto.randomUUID(), person: due.id, items: [{ id: a.id, q: 1, price: 1000 }], credit: 600, ...o });
  assert.equal((await sell({ person: null })).status, 400); for (const credit of [500, 1000]) assert.equal((await sell({ credit })).status, 409); assert.equal((await sell({ credit: -1 })).status, 400);
  assert.deepEqual(await delta(), [0, 0]);
  const key = crypto.randomUUID(), s = (await sell({ key })).sale; assert.equal(s.credit, 600);
  const again = (await sell({ key })).sale; assert.deepEqual([again.id, again.credit], [s.id, 600]);
  assert.equal(await saldo(due), 0); assert.deepEqual(await delta(), [400, 600]);
  await oldTopup(due, 5000); await delta();
  await sell({ credit: 1000 }); assert.deepEqual(await delta(), [0, 1000], 'tutto con il credito');
  // Movimenti con il saldo dopo ognuno, dal più recente.
  const { credits } = await desk('/api/credits/search', { q: 'spesa due' });
  assert.deepEqual(credits.map(k => [k.kind, k.amount, k.balance]), [['uso', -1000, 4000], ['ricarica', 5000, 5000], ['uso', -600, 0], ['storno', 600, 600], ['uso', -600, 0], ['storno', 600, 600], ['uso', -600, 0], ['ricarica', 600, 600]]);
  assert.equal(credits[3].court, 'p1'); assert.equal(credits[0].sale > 0, true);
  // Persona eliminata: il credito reso non torna a nessuno, e lo si dice.
  b = await book({ start: 1080, person: due.id }); await go('/pay', { i: 0, credit: true });
  assert.equal((await desk(`/api/people/${due.id}/delete`, { rev: due.rev })).status, 200);
  b = (await state(d, d)).b.find(x => x.id === b.id);
  assert.equal((await go('/pay', { i: 0, paid: false })).lost, R.shares(b)[0]); assert.equal(b.pl[0].paid, 0);
});

test('conto crediti: la rettifica del gestore cambia il saldo ma non incassi, bilancio e credito speso', async () => {
  const t = R.today(), day = async () => { const s = await state(t, t); return [s.cash[t], s.used[t], s.docs.todo, (await desk('/api/balance?date=' + t)).rows]; }, z = await day();
  const { person: p } = await desk('/api/people', { phone: '333 000 0000', surname: 'Rettifica', name: 'Uno' }), saldo = async () => (await desk('/api/people/' + p.id)).person.credit;
  const fix = (o, who = boss) => who('/api/credits/adjust', { key: crypto.randomUUID(), person: p.id, amount: 2500, note: 'Premio torneo', ...o });
  assert.match((await fix()).error, /solo per i soci/); const card = await makeMember(p);
  for (const who of [desk, anna]) assert.equal((await fix({}, who)).status, 403);
  for (const o of [{ amount: 0 }, { amount: 1.5 }, { amount: 1e6 + 1 }, { amount: -1e6 - 1 }, { amount: '5' }, { note: '' }, { note: '  ' }, { note: undefined }, { note: 'x'.repeat(101) }, { key: 'x' }, { person: null }]) assert.equal((await fix(o)).status, 400, JSON.stringify(o));
  assert.equal((await fix({ person: 999999 })).status, 409);
  assert.equal((await fix({ amount: -1 })).status, 409, 'il saldo non va sotto zero'); assert.equal(await saldo(), 0);
  // Lo stesso invio ripetuto è una rettifica sola.
  const key = crypto.randomUUID(), same = await Promise.all([1, 2, 3].map(() => fix({ key })));
  assert.deepEqual(same.map(r => [r.status, r.balance, r.credit.id]), Array(3).fill([200, 2500, same[0].credit.id]));
  // Senza più la tessera non se ne aggiunge, ma si può togliere. Due insieme non possono togliere lo stesso credito.
  await desk(`/api/memberships/${card.id}/cancel`, {}); assert.equal((await fix()).status, 409);
  assert.deepEqual((await Promise.all([1, 2].map(() => fix({ amount: -2000, note: 'Errore' })))).map(r => r.status).sort(), [200, 409]); assert.equal(await saldo(), 500);
  assert.deepEqual((await desk('/api/credits/search', { q: 'rettifica uno' })).credits.map(k => [k.kind, k.amount, k.note, k.balance, k.todo ?? 0]), [['rettifica', -2000, 'Errore', 500, 0], ['rettifica', 2500, 'Premio torneo', 2500, 0]]);
  assert.deepEqual(await day(), z);
  // Altre prove rifanno gli aggiornamenti precedenti, che non conoscono le rettifiche.
  await pool.query("DELETE FROM credit_moves WHERE kind = 'rettifica'");
});

test('incassi: gli articoli di una prenotazione sono sempre dell’azienda fiscale', async () => {
  const t = R.today(), d = R.add(D, 47), firms = async () => { const c = (await state(t, t)).cash[t] ?? {}; return [c.fiscale ?? 0, c.soci ?? 0]; };
  let z = await firms(); const delta = async () => { const n = await firms(), x = [n[0] - z[0], n[1] - z[1]]; z = n; return x; };
  await boss('/api/config', { key: 'credit.pct', value: 0 });
  const mk = async name => (await desk('/api/people', { phone: '333 000 0000', surname: 'Reparto', name })).person, socio = await mk('Socio'), altro = await mk('Altro');
  const { type } = await boss('/api/card-types', { name: 'Reparto', price: 0, expires: d });
  await desk('/api/memberships', { person: socio.id, type: type.id, start: t, price: 0, end: d });
  const { article: a } = await boss('/api/articles', { name: 'Asciugamano', price: 500 });
  let b; const book = async start => { b = (await desk('/api/bookings', form({ court: 'p3', date: d, start, person: socio.id }))).b[0]; return R.shares(b)[0]; };
  const go = async (path, body) => { const r = await desk(`/api/bookings/${b.id}${path}`, { rev: b.rev, ...body }); assert.equal(r.status, 200); b = r.b; }, sell = () => go('/sell', { i: 0, items: [{ id: a.id, q: 1, price: 500 }] });
  const pay = paid => go('/pay', { i: 0, paid });
  // Tutto insieme, poi un articolo dopo, poi si toglie: ognuno dalla sua azienda.
  let q = await book(600); await sell(); await pay(true); assert.deepEqual(await delta(), [500, q]);
  await sell(); await pay(true); assert.deepEqual(await delta(), [500, 0]);
  await go('/unsell', { i: 0, k: 0 }); await pay(true); assert.deepEqual(await delta(), [-500, 0]);
  // La luce è del campo, anche aggiunta o tolta quando gli articoli sono già pagati.
  await go('/light', { on: true }); const l = R.shares(b)[0] - q - 500; assert.ok(l > 0); await pay(true); assert.deepEqual(await delta(), [0, l]);
  await go('/light', { on: false }); await pay(true); assert.deepEqual(await delta(), [0, -l]);
  // Cambiando chi paga si sposta solo la quota del campo, e tornando indietro torna come prima.
  await go('/player', { i: 0, person: altro.id }); assert.deepEqual(await delta(), [q, -q]);
  await go('/player', { i: 0, person: socio.id }); assert.deepEqual(await delta(), [-q, q]);
  await pay(false); assert.deepEqual(await delta(), [-500, -q]);
  // Con il credito nessun incasso si muove; in denaro entra solo quello che manca, qui parte dell'articolo.
  await desk('/api/credits', { key: crypto.randomUUID(), person: socio.id, paid: q + 200, bonus: 0 }); assert.deepEqual(await delta(), [0, q + 200]);
  await go('/pay', { i: 0, credit: true }); assert.deepEqual(await delta(), [0, 0]);
  await pay(true); assert.deepEqual(await delta(), [300, 0]);
  await pay(false); assert.deepEqual(await delta(), [-300, 0]);
  // Quota in denaro e articolo con il credito rimasto.
  q = await book(720); await pay(true); await delta(); await sell(); await go('/pay', { i: 0, credit: true }); assert.deepEqual(await delta(), [0, 0]);
  await pay(false); assert.deepEqual(await delta(), [0, -q]);
  // Un frequentatore: tutto alla fiscale.
  q = await book(840); await go('/player', { i: 1, person: altro.id }); await go('/sell', { i: 1, items: [{ id: a.id, q: 1, price: 500 }] });
  const all = R.shares(b)[1]; await go('/pay', { i: 1, paid: true }); assert.deepEqual(await delta(), [all, 0]);
  assert.equal((await pool.query('SELECT count(*) AS n FROM (SELECT 1 FROM payments GROUP BY booking_id, player, company HAVING booking_id IS NOT NULL AND sum(amount) < 0) x')).rows[0].n, 0);
});

test('maestri: li cambia solo il gestore, una o più discipline', async () => {
  const k = { surname: 'Volée', name: 'Ugo', sports: ['padel', 'tennis'] };
  assert.equal((await desk('/api/coaches', k)).status, 403);
  for (const x of [{ sports: [] }, { sports: ['golf'] }, { name: ' ' }]) assert.equal((await boss('/api/coaches', { ...k, ...x })).status, 400);
  const { coach } = await boss('/api/coaches', k);
  assert.deepEqual(coach.sports, ['tennis', 'padel']);
  assert.equal((await boss('/api/coaches', { ...k, surname: 'volée' })).status, 409);
  assert.deepEqual((await boss('/api/coaches/' + coach.id, { ...k, sports: ['squash'] })).coach.sports, ['squash']);
  assert.deepEqual((await state()).coaches.map(x => [x.surname, x.active]), [['Volée', true]]);
  assert.equal((await desk(`/api/coaches/${coach.id}/delete`, {})).status, 403);
  assert.equal((await boss(`/api/coaches/${coach.id}/delete`, {})).n, 0);
  assert.equal((await state()).coaches[0].active, false);
  assert.equal((await boss('/api/coaches/' + coach.id, k)).status, 404);
  assert.equal((await boss('/api/coaches', k)).status, 200); // il nome torna disponibile
});

test('lezioni: tariffa per categoria e numero di persone, maestro libero, ognuno paga la sua', async () => {
  const d = R.add(D, 55), set = (key, value) => boss('/api/config', { key, value });
  const who = async (surname, card) => {
    const { person: p } = await desk('/api/people', { phone: '333 111 2222', surname, name: 'Allievo' });
    if (card) { const { type: t } = await boss('/api/card-types', { name: 'Lez ' + surname, price: 0, expires: R.add(d, 30) }); assert.equal((await desk('/api/memberships', { person: p.id, type: t.id, start: R.today(), price: 0, end: t.expires })).status, 200); }
    return p;
  };
  const soc = await who('Socio', true), fre = await who('Frequente'), ter = await who('Terzo');
  const mk = async (surname, sports) => (await boss('/api/coaches', { surname, name: 'Maestro', sports })).coach;
  const uno = await mk('Uno', ['tennis']), due = await mk('Due', ['tennis', 'padel']);
  const f = o => ({ type: 'lezione', court: 't1', sport: 'tennis', date: d, dates: [d], start: 600, dur: 60, coach: uno.id, pl: [{ p: soc.id }, { p: fre.id }], ...o });
  const book = (o, status = 200) => desk('/api/bookings', f(o)).then(r => { assert.equal(r.status, status, r.error); return r.b?.[0] ?? r; });
  // Senza tariffa non si prenota, e lo dice già il controllo.
  assert.match((await book({}, 409)).error, /tariffa/); assert.match((await desk('/api/check', f())).why, /tariffa/);
  assert.equal((await desk('/api/config', { key: 'les.tennis.socio.1', value: 20 })).status, 403);
  for (const [k, v] of [['les.tennis.socio.4', 1], ['les.golf.socio.0', 1], ['les.tennis.altro.0', 1], ['les.tennis.socio.0', -1]]) assert.equal((await set(k, v)).status, 400);
  await set('les.tennis.socio.1', 20);
  assert.match((await book({}, 409)).error, /Frequente Allievo è Frequentatore/); // manca solo quella dei frequentatori
  await set('les.tennis.esterno.1', 25.5);
  assert.deepEqual((await desk('/api/check', f({ pl: [{ p: soc.id }, { p: null }] }))).seats, [{ cat: 'socio', c: 2000 }, null]);
  // Servono maestro e persone, diverse tra loro.
  await book({ coach: null }, 400); await book({ pl: [] }, 400); await book({ pl: [{ p: soc.id }, { p: soc.id }] }, 400); await book({ pl: [{ p: soc.id }] }, 409); await book({ pl: Array(5).fill({ p: soc.id }) }, 400);
  let b = await book({});
  assert.deepEqual([b.coach, b.name, b.person, b.price, b.light, R.shares(b), R.due(b)], [uno.id, 'Socio Allievo', soc.id, 4550, 0, [2000, 2550], 4550]);
  // Il maestro non può essere in due campi insieme e insegna solo le sue discipline.
  assert.match((await book({ court: 't2', start: 630 }, 409)).error, /Uno Maestro ha già una lezione dalle 10:00 alle 11:00, su un altro campo/);
  await book({ court: 'p1', sport: 'padel', start: 900 }, 409);
  await assert.rejects(pool.query(`INSERT INTO bookings (court, sport, date, start_min, dur, type, name, cat, price, pl, coach_id) VALUES ('t2','tennis',$1,630,60,'lezione','x','esterno',0,'[]',$2)`, [d, uno.id]), { constraint: 'coach_busy' });
  const go = async (path, q, status = 200) => { const r = await desk(`/api/bookings/${b.id}${path}`, { rev: b.rev, ...q }); assert.equal(r.status, status, r.error); if (r.b) b = r.b; return r; };
  // Ognuno paga la sua, all'azienda della sua categoria.
  const cash = async () => (await state(R.today(), R.today())).cash[R.today()] ?? {}, was = await cash();
  await go('/pay', { all: true });
  const now = await cash(); assert.deepEqual([now.soci - (was.soci ?? 0), now.fiscale - (was.fiscale ?? 0)], [2000, 2550]); assert.ok(R.isPaid(b));
  // Una tariffa nuova non tocca la lezione già prenotata, neanche spostandola; più lunga costa in proporzione.
  await set('les.tennis.socio.1', 30);
  const m = await go('', { ...f({ start: 660 }) }); assert.equal(b.price, 4550);
  await go('', f({ start: 660, dur: 90 })); assert.deepEqual([b.pl.map(p => p.c), R.due(b)], [[4500, 3825], 3775]);
  assert.equal((await desk('/api/undo', { op: m.op })).status, 409);
  // Cambiando persona cambia la sua tariffa; non si può mettere due volte la stessa né un nome a mano.
  await go('/player', { i: 1, person: soc.id }, 400); await go('/player', { i: 1, n: 'Pippo' }, 400);
  await go('/player', { i: 1, person: ter.id }); assert.deepEqual([b.pl[1].n, b.pl[1].c, b.price], ['Terzo Allievo', 3825, 8325]);
  await go('/player', { i: 0, person: fre.id }); assert.deepEqual([b.name, b.person, b.cat, b.pl[0].c, b.price], ['Frequente Allievo', fre.id, 'esterno', 3825, 7650]);
  // Chi ha pagato non sparisce; una lezione può diventare una prenotazione, senza portarsi le tariffe.
  await set('les.tennis.esterno.0', 40);
  await go('', f({ start: 660, pl: [{ p: fre.id }] }), 409);
  for (const i of [0, 1]) await go('/pay', { i, paid: false });
  assert.deepEqual(await cash(), was.soci === undefined ? { ...was, soci: 0, fiscale: was.fiscale ?? 0 } : was);
  await go('', f({ type: 'gioco', start: 660, np: 2, person: soc.id })); assert.deepEqual([b.coach, b.pl.some(p => 'c' in p || 'cat' in p), b.pl.length], [null, false, 2]);
  await go('', f({ start: 660, pl: [{ p: fre.id }] })); assert.deepEqual([b.price, b.pl.length], [4000, 1]);
  // Il maestro eliminato resta sulle sue lezioni, che si possono ancora spostare, ma non si sceglie più.
  assert.equal((await boss(`/api/coaches/${uno.id}/delete`, {})).n, 1);
  await go('', f({ start: 720, pl: [{ p: fre.id }] })); assert.equal(b.coach, uno.id);
  await book({ start: 900 }, 409);
  // Annullata: ciò che era stato pagato si restituisce. Il maestro torna libero.
  await go('', f({ start: 720, coach: due.id, pl: [{ p: fre.id }] })); await go('/pay', { all: true });
  const { op } = await go('/cancel', {}); b = (await state(d, d)).b.find(x => x.id === b.id); assert.equal(R.refund(b), 4000);
  const x = await book({ start: 720, court: 't2', coach: due.id });
  assert.equal((await desk('/api/undo', { op })).status, 409);
  assert.equal((await desk(`/api/bookings/${x.id}/cancel`, { rev: x.rev })).status, 200); assert.equal((await desk('/api/undo', { op })).status, 200);
  // Eliminando la persona la lezione resta, con il nome, e si può spostare.
  b = (await state(d, d)).b.find(x => x.id === b.id); const p = (await desk('/api/people/' + fre.id)).person;
  assert.equal((await desk(`/api/people/${fre.id}/delete`, { rev: p.rev })).status, 200);
  await go('', f({ start: 780, coach: due.id, pl: b.pl })); assert.deepEqual([b.name, b.person, b.price], ['Frequente Allievo', null, 4000]);
});

test('lezioni: prenotata con il solo maestro, gli allievi si aggiungono e si tolgono dopo', async () => {
  const d = R.add(D, 57), set = (key, value) => boss('/api/config', { key, value });
  for (const cat of ['socio', 'esterno']) await set(`les.squash.${cat}.1`, 18);
  const { coach } = await boss('/api/coaches', { surname: 'Solo', name: 'Maestro', sports: ['squash'] }), { person: x } = await desk('/api/people', { phone: '333 111 2222', surname: 'Tardi', name: 'Pia' });
  const f = { type: 'lezione', court: 's1', sport: 'squash', date: d, dates: [d], start: 600, dur: 60, coach: coach.id, pl: [{ p: null }, { p: null }] };
  let r = await desk('/api/bookings', f), b = r.b[0]; assert.equal(r.status, 200);
  assert.deepEqual([b.name, b.person, b.price, R.due(b), R.isPaid(b), R.freeSeats(b)], ['Solo Maestro', null, 0, 0, false, 2]);
  const go = async (path, q, status = 200) => { r = await desk(`/api/bookings/${b.id}${path}`, { rev: b.rev, ...q }); assert.equal(r.status, status, r.error); if (r.b) b = r.b; };
  await go('/sell', { i: 0, items: [] }, 400);
  // Si sposta anche senza allievi. Il primo inserito, anche al secondo posto, dà il nome.
  await go('', { ...f, start: 660, pl: b.pl }); await go('/player', { i: 1, person: x.id });
  assert.deepEqual([b.name, b.person, b.price, R.shares(b)], ['Tardi Pia', null, 1800, [0, 1800]]);
  await go('/pay', { all: true }); assert.deepEqual([R.due(b), R.isPaid(b)], [0, false]); // manca ancora un allievo
  // Chi cambia nome in anagrafica lo cambia anche qui.
  const p = (await desk('/api/people/' + x.id)).person; assert.equal((await desk('/api/people/' + x.id, { ...p, name: 'Pina' })).status, 200);
  b = (await state(d, d)).b[0]; assert.equal(b.name, 'Tardi Pina');
  // Chi ha pagato non si toglie; altrimenti sì, e resta il maestro.
  await go('/player', { i: 1, n: '' }, 409); await go('', { ...f, start: 660 }, 409);
  await go('/pay', { i: 1, paid: false }); await go('/player', { i: 1, n: '' });
  assert.deepEqual([b.name, b.price, R.freeSeats(b)], ['Solo Maestro', 0, 2]);
  await go('/player', { i: 0, person: x.id }); assert.deepEqual([b.person, b.phone, b.price], [x.id, '3331112222', 1800]);
  await go('/player', { i: 0, n: '' }); assert.deepEqual([b.person, b.phone], [null, '']);
  // Senza tariffa per quel numero di persone resta non prenotabile.
  assert.equal((await desk('/api/bookings', { ...f, start: 900, pl: [{ p: null }] })).status, 409);
});

test('scontrini: impostazioni del registratore, solo per il gestore e mai ai giocatori', async () => {
  const set = (key, value, who = boss) => who('/api/config', { key, value });
  for (const ip of ['1.2.3.4', '192.168.1', '192.168.1.500', '192.168.1.5/x', 'http://192.168.1.5', '172.32.0.1', '010.0.0.1']) assert.equal((await set('doc.ip', ip)).status, 400, ip);
  assert.equal((await set('doc.ip', '192.168.1.50', desk)).status, 403);
  assert.equal((await set('doc.on', true)).status, 400, 'prima servono tutti i dati');
  const html = async () => { const r = await fetch(base + '/', { headers: { cookie: boss.cookie() } }); return [r.headers.get('content-security-policy').includes("connect-src 'self' http://192.168.1.50"), (await r.text()).includes('data-printer="http://192.168.1.50"')]; };
  assert.deepEqual(await html(), [false, false]);
  assert.equal((await set('doc.ip', ' 192.168.1.50 ')).cfg.doc.ip, '192.168.1.50');
  assert.deepEqual(await html(), [true, true]);
  assert.equal((await set('doc.serial', '123')).status, 400);
  assert.equal((await set('doc.serial', '99mex 012345')).cfg.doc.serial, '99MEX012345');
  for (const v of [0, 100, 1.5, '1']) assert.equal((await set('doc.dep.campo', v)).status, 400);
  assert.equal((await set('doc.dep.altro', 1)).status, 400);
  for (const [i, k] of Object.keys(R.DEPS).entries()) assert.equal((await set('doc.dep.' + k, i + 1)).status, 200);
  assert.equal((await set('doc.on', true)).cfg.doc.on, true);
  assert.equal((await set('doc.ip', '')).status, 400, 'finché è attivo i dati servono');
  assert.equal((await anna('/api/play')).cfg.doc, undefined);
});

test('scontrini: ogni incasso fiscale su un documento solo, annullo e ristampa', async () => {
  const day = R.add(D, 20), mk = async o => (await desk('/api/bookings', form({ date: day, ...o }))).b[0];
  const todo = async id => (await state(day, day)).docs.todo.filter(t => t.b === id).map(t => [t.i, t.n]);
  const print = (q, who = desk) => who('/api/receipts', { how: 'contanti', ...q }), done = (id, o) => desk(`/api/receipts/${id}/done`, { st: 'stampa', z: 12, date: R.today(), ...o });
  const { article } = await boss('/api/articles', { name: 'Fascia da scontrino', price: 300 });
  let b = await mk({ name: 'Scontrino', start: 600 }); const q = R.shares(b)[0];
  b = (await desk(`/api/bookings/${b.id}/sell`, { rev: b.rev, i: 0, items: [{ id: article.id, q: 2, price: 300 }] })).b;
  b = (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 0, paid: true })).b;
  b = (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 1, paid: true })).b;
  assert.deepEqual((await todo(b.id)).sort(), [[0, q + 600], [1, q]]);
  assert.equal((await print({ booking: b.id, seats: [0], total: q + 600 }, anna)).status, 403);
  assert.equal((await print({ booking: b.id, seats: [0, 1], total: 1 })).status, 409);
  for (const how of [undefined, 'assegno']) assert.equal((await print({ booking: b.id, seats: [0, 1], total: 2 * q + 600, how })).status, 400, 'la forma di pagamento è obbligatoria');
  // Due postazioni insieme: uno scontrino solo.
  const two = await Promise.all([1, 2].map(() => print({ booking: b.id, seats: [0, 1], total: 2 * q + 600, how: 'carta' })));
  assert.deepEqual(two.map(r => r.status).sort(), [200, 409]);
  const r = two.find(x => x.status === 200).receipt;
  assert.deepEqual(r.lines.map(l => [l.i, l.k, l.q, l.c, l.rep]), [[0, 'campo', 1, q, 1], [0, 'articoli', 2, 300, 3], [1, 'campo', 1, q, 1]]);
  assert.deepEqual([r.total, r.card, r.serial], [2 * q + 600, 2 * q + 600, '99MEX012345']);
  assert.deepEqual(await todo(b.id), []);
  // Non è uscito nulla: torna da stampare. Poi esce davvero.
  assert.equal((await desk(`/api/receipts/${r.id}/fail`, { st: 'stampa' })).status, 200);
  const s = (await print({ booking: b.id, seats: [0, 1], total: 2 * q + 600 })).receipt;
  assert.equal((await done(s.id, { n: 0 })).status, 400);
  assert.equal((await done(s.id, { n: 34 })).status, 200); assert.equal((await done(s.id, { n: 35 })).status, 409);
  assert.equal((await desk(`/api/receipts/${s.id}/fail`, { st: 'stampa' })).status, 409, 'uno scontrino uscito non sparisce');
  // Restituendo una quota lo scontrino va annullato, e l'altra quota si può ristampare.
  b = (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 1, paid: false })).b;
  assert.deepEqual(await todo(b.id), [[1, -q]]);
  const list = async () => (await desk('/api/receipts/search', {})).done.find(x => x.id === s.id);
  assert.deepEqual([(await list()).back, (await list()).who], [true, 'Scontrino']);
  const v = (await desk(`/api/receipts/${s.id}/void`, {})).receipt; assert.deepEqual([v.z, v.n], [12, 34]);
  assert.equal((await desk(`/api/receipts/${s.id}/void`, {})).status, 409);
  assert.equal((await desk(`/api/receipts/${s.id}/done`, { st: 'annullo' })).status, 200);
  assert.deepEqual(await todo(b.id), [[0, q + 600]]);
  const again = (await print({ booking: b.id, seats: [0], total: q + 600 })).receipt; assert.equal((await done(again.id, { n: 34 })).status, 409, 'numero già usato'); assert.equal((await done(again.id, { n: 36 })).status, 200);
  // Un articolo aggiunto dopo va su un nuovo scontrino, da solo.
  b = (await desk(`/api/bookings/${b.id}/sell`, { rev: b.rev, i: 0, items: [{ id: article.id, q: 1, price: 300 }] })).b;
  b = (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 0, paid: true })).b;
  const extra = (await print({ booking: b.id, seats: [0], total: 300 })).receipt;
  assert.deepEqual(extra.lines.map(l => [l.k, l.c, l.q]), [['articoli', 300, 1]]); assert.equal(extra.card, 0);
  await done(extra.id, { n: 37 });
});

test('scontrini: quote dei soci e incassi di prima no, Proshop e ricariche dei frequentatori di prima sì', async () => {
  const day = R.add(D, 21), t = R.today(), todo = async id => (await state(day, day)).docs.todo.filter(x => x.b === id).map(x => [x.i, x.n]);
  const pay = async (b, o) => (await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 0, paid: true, ...o })).b;
  const p = (await desk('/api/people', { phone: '333 000 0000', surname: 'Scontrino', name: 'Socio' })).person;
  const { type } = await boss('/api/card-types', { name: 'Scontrini', price: 0, expires: R.add(t, 60) });
  assert.equal((await desk('/api/memberships', { person: p.id, type: type.id, start: t, price: 0, end: type.expires })).status, 200);
  let a = (await desk('/api/bookings', form({ date: day, person: p.id }))).b[0]; a = await pay(a);
  assert.deepEqual(await todo(a.id), [], 'azienda dei soci');
  await boss('/api/config', { key: 'doc.on', value: false });
  let b = (await desk('/api/bookings', form({ date: day, start: 900, name: 'Prima' }))).b[0]; b = await pay(b);
  assert.equal((await desk('/api/receipts', { booking: b.id, seats: [0], total: 1, how: 'contanti' })).status, 409);
  await boss('/api/config', { key: 'doc.on', value: true });
  assert.deepEqual(await todo(b.id), []);
  b = await pay(b, { paid: false }); assert.deepEqual(await todo(b.id), [], 'restituito senza scontrino da annullare');
  b = await pay(b); assert.deepEqual(await todo(b.id), [[0, R.shares(b)[0]]]);
  const { article } = await boss('/api/articles', { name: 'Polsino', price: 500 });
  const { sale } = await desk('/api/sales', { key: crypto.randomUUID(), person: null, items: [{ id: article.id, q: 2, price: 500 }] });
  assert.equal(sale.todo, 1000);
  const r = (await desk('/api/receipts', { sale: sale.id, total: 1000, how: 'carta' })).receipt; assert.deepEqual([r.card, r.lines[0].t, r.lines[0].q], [1000, 'Polsino', 2]);
  await desk(`/api/receipts/${r.id}/done`, { st: 'stampa', z: 13, n: 1, date: t });
  const row = (await desk('/api/sales/search', { q: '' })).sales.find(s => s.id === sale.id); assert.deepEqual([row.todo, row.doc.z, row.doc.n], [0, 13, 1]);
  const f = (await desk('/api/people', { phone: '333 000 0000', surname: 'Scontrino', name: 'Esterno' })).person;
  const k = await oldTopup(f, 2000, true); assert.equal((await desk('/api/credits/search', { q: 'Scontrino Esterno' })).credits[0].todo, 2000);
  assert.equal((await desk('/api/receipts', { credit: k.id, total: 2000, how: 'contanti' })).receipt.lines[0].k, 'ricariche');
  assert.equal((await desk('/api/credits', { key: crypto.randomUUID(), person: p.id, paid: 2000, bonus: R.creditBonus((await state()).cfg, 2000) })).status, 200);
  assert.equal((await desk('/api/credits/search', { q: 'Scontrino Socio' })).credits[0].todo ?? 0, 0);
  await boss('/api/config', { key: 'doc.on', value: false });
});

test('registratore: documenti inviati e risposte', () => {
  const r = { total: 2600, card: 600, z: 12, n: 34, date: '2026-12-26', serial: '99MEX012345', lines: [{ t: 'Tubo "palline" & grip, confezione da quattro pezzi', q: 2, c: 300, rep: 3 }, { t: 'Quota campo', q: 1, c: 2000, rep: 1 }] };
  const x = P.saleXml(r);
  assert.match(x, /^<printerFiscalReceipt><beginFiscalReceipt operator="1" \/><printRecItem operator="1" description="Tubo &#34;palline&#34; &#38; grip, confezione da q" quantity="2" unitPrice="3.00" department="3" justification="1" \/>/);
  assert.match(x, /payment="20.00" paymentType="0" index="0".*payment="6.00" paymentType="2" index="1".*<endFiscalReceipt operator="1" \/><\/printerFiscalReceipt>$/);
  assert.equal(P.saleXml({ ...r, card: 0 }).match(/printRecTotal/g).length, 1);
  assert.match(P.voidXml(r), /messageType="4" message="VOID 0012 0034 26122026 99MEX012345"/);
  const ok = '<soapenv:Body><response success="true" code="" status="2"><addInfo><elementList>x</elementList><lastCommand>74</lastCommand><fiscalReceiptNumber>34</fiscalReceiptNumber><fiscalReceiptDate>26/12/2026</fiscalReceiptDate><zRepNumber>0012</zRepNumber></addInfo></response></soapenv:Body>';
  assert.deepEqual(P.parse(ok), { ok: true, code: '', z: 12, n: 34, date: '2026-12-26' });
  assert.deepEqual(P.parse('<response success="false" code="INCOMPLETE FILE" status="0" />'), { ok: false, code: 'INCOMPLETE FILE', z: 0, n: 0, date: '' });
  assert.equal(P.parse('<html>'), null);
});

test('bilancio: ricavi del giorno per argomento e per azienda', async () => {
  const t = R.today(), d = R.add(D, 48), read = async () => (await desk('/api/balance?date=' + t)).rows;
  assert.equal((await marco('/api/balance?date=' + t)).status, 403); assert.equal((await desk('/api/balance?date=ieri')).status, 400);
  assert.deepEqual((await desk('/api/balance?date=' + R.add(t, 1))).rows, {}, 'conta il giorno dell’incasso, non della partita');
  let z = await read();
  /** Solo ciò che è cambiato dall'ultima volta: {voce: [fiscale, soci]}. */
  const delta = async () => {
    const n = await read(), out = {}, of = (x, k, f) => x[k]?.[f] ?? 0;
    for (const k of Object.keys(R.INCOME)) { const v = ['fiscale', 'soci'].map(f => of(n, k, f) - of(z, k, f)); if (v.some(Boolean)) out[k] = v; }
    assert.ok(Object.keys(n).every(k => k in R.INCOME));
    // I totali per azienda sono gli stessi del Riepilogo.
    const cash = (await state(t, t)).cash[t] ?? {};
    for (const f of ['fiscale', 'soci']) assert.equal(Object.keys(n).reduce((s, k) => s + of(n, k, f), 0), cash[f] ?? 0);
    z = n; return out;
  };
  const mk = async name => (await desk('/api/people', { phone: '333 000 0000', surname: 'Bilancio', name })).person, socio = await mk('Socio'), altro = await mk('Altro');
  const { type } = await boss('/api/card-types', { name: 'Bilancio', price: 7000, expires: d });
  await desk('/api/memberships', { person: socio.id, type: type.id, start: t, price: 7000, end: d }); assert.deepEqual(await delta(), { tessere: [0, 7000] });
  await oldTopup(altro, 600); assert.deepEqual(await delta(), { ricariche: [600, 0] });
  await desk('/api/credits', { key: crypto.randomUUID(), person: socio.id, paid: 600, bonus: 0 }); assert.deepEqual(await delta(), { ricariche: [0, 600] });
  const { article: a } = await boss('/api/articles', { name: 'Polsino bilancio', price: 500 }), items = [{ id: a.id, q: 1, price: 500 }];
  await desk('/api/sales', { key: crypto.randomUUID(), items }); assert.deepEqual(await delta(), { articoli: [500, 0] });

  let b; const go = async (path, body) => { const r = await desk(`/api/bookings/${b.id}${path}`, { rev: b.rev, ...body }); assert.equal(r.status, 200); b = r.b; };
  const book = async o => { b = (await desk('/api/bookings', form({ date: d, ...o }))).b[0]; return R.shares(b)[0]; }, tennis = { court: 't1', sport: 'tennis', dur: 60, np: 2 };
  // Quota e articolo pagati insieme si dividono; un articolo aggiunto dopo è solo un articolo; tolto, torna indietro da lì.
  let q = await book({ ...tennis, person: altro.id }); await go('/sell', { i: 0, items }); await go('/pay', { i: 0, paid: true }); assert.deepEqual(await delta(), { tennis: [q, 0], articoli: [500, 0] });
  await go('/sell', { i: 0, items }); await go('/pay', { i: 0, paid: true }); assert.deepEqual(await delta(), { articoli: [500, 0] });
  await go('/unsell', { i: 0, k: 0 }); await go('/pay', { i: 0, paid: true }); assert.deepEqual(await delta(), { articoli: [-500, 0] });
  // Cambiando chi paga la quota passa all'altra azienda, l'articolo no.
  const q2 = R.shares(b)[0] - 500; await go('/player', { i: 0, person: socio.id }); const moved = await delta();
  assert.deepEqual(Object.keys(moved), ['tennis']); assert.equal(moved.tennis[0], -q2); assert.ok(moved.tennis[1] > 0);
  await go('/player', { i: 0, person: altro.id }); await go('/pay', { i: 0, paid: true }); await delta();
  // Annullata: si rende la quota, l'articolo resta venduto.
  await desk(`/api/bookings/${b.id}/cancel`, { rev: b.rev }); b = (await state(d, d)).b.find(x => x.id === b.id);
  const back = R.refund(b); assert.equal((await desk(`/api/bookings/${b.id}/pay`, { rev: b.rev, i: 0, paid: true })).status, 200); assert.deepEqual(await delta(), { tennis: [-back, 0] });

  // Il socio paga la quota alla sua azienda e l'articolo a quella fiscale. Il credito speso non è un altro ricavo.
  q = await book({ person: socio.id }); await go('/sell', { i: 0, items }); await go('/pay', { i: 0, paid: true }); assert.deepEqual(await delta(), { padel: [0, q], articoli: [500, 0] });
  await go('/pay', { i: 0, paid: false }); assert.deepEqual(await delta(), { padel: [0, -q], articoli: [-500, 0] });
  q = await book({ ...tennis, start: 720, person: altro.id }); await go('/sell', { i: 0, items }); await go('/pay', { i: 0, credit: true }); assert.deepEqual(await delta(), {});
  await go('/pay', { i: 0, paid: true }); assert.deepEqual(await delta(), { ...(q > 600 ? { tennis: [q - 600, 0] } : {}), articoli: [Math.min(500, q + 500 - 600), 0] });

  // Gli incassi fatti prima dell'aggiornamento si dividono allo stesso modo.
  const arts = async () => (await pool.query("SELECT id, art FROM payments WHERE booking_id = $1 ORDER BY id", [b.id])).rows, was = await arts();
  assert.ok(was.some(r => r.art > 0));
  await pool.query('ALTER TABLE payments DROP COLUMN art; DELETE FROM schema_version WHERE v >= 20');
  await migrate(pool); assert.deepEqual(await arts(), was);
});

test('attività sociali: elenco del gestore, iscrizioni e incassi', async () => {
  const t = R.today(), act = o => ({ name: 'Torneo sociale', start: R.add(t, 10), end: R.add(t, 12), price: 2500, members: true, ...o });
  const mk = async name => (await desk('/api/people', { phone: '333 000 0000', surname: 'Attività', name })).person, socio = await mk('Socio'), altro = await mk('Altro');
  const { type } = await boss('/api/card-types', { name: 'Attività', price: 1000, expires: R.add(t, 60) });
  await desk('/api/memberships', { person: socio.id, type: type.id, start: t, price: 1000, end: type.expires });
  await boss('/api/config', { key: 'doc.on', value: false });

  assert.equal((await desk('/api/activities', act())).status, 403); assert.equal((await marco('/api/activities')).status, 403);
  for (const o of [{ name: ' ' }, { price: -1 }, { price: 1.5 }, { start: null }, { end: R.add(t, 9) }, { start: 'ieri' }]) assert.equal((await boss('/api/activities', act(o))).status, 400, JSON.stringify(o));
  const { activity: a } = await boss('/api/activities', act()), { activity: gita } = await boss('/api/activities', act({ name: 'Gita', start: null, end: null, price: 4000, members: false }));
  assert.deepEqual([gita.start, gita.end, gita.members], [null, null, false]);
  assert.equal((await boss('/api/activities/' + gita.id, act({ name: 'Gita', start: t, end: t, price: 4000, members: false }))).activity.end, null, 'un giorno solo');

  const cash = async () => { const c = (await state(t, t)).cash[t] ?? {}; return [c.fiscale ?? 0, c.soci ?? 0]; }; let z = await cash();
  const delta = async () => { const n = await cash(), d = [n[0] - z[0], n[1] - z[1]]; z = n; return d; };
  const enrol = (who, x, o) => desk('/api/enrolments', { activity: x.id, person: who.id, price: x.price, ...o }), see = async x => { const { activity: y, enrolments } = await desk('/api/activities/' + x.id); return [y.n, y.cash, y.due, enrolments.length]; };
  assert.equal((await enrol(altro, a)).status, 409, 'riservata ai soci');
  assert.equal((await enrol(socio, a, { price: 1 })).status, 409, 'costo cambiato');
  const twice = await Promise.all([enrol(socio, a), enrol(socio, a)]); assert.deepEqual(twice.map(r => r.status).sort(), [200, 409]);
  const e = twice.find(r => r.status === 200).enrolment; assert.equal(e.paid, 0); assert.deepEqual(await see(a), [1, 0, 2500, 1]); assert.deepEqual(await delta(), [0, 0]);
  // Chi è iscritto resta al costo di allora. Due incassi insieme contano una volta.
  await boss('/api/activities/' + a.id, act({ price: 3000 }));
  await Promise.all([1, 2].map(() => desk(`/api/enrolments/${e.id}/pay`, { paid: true }))); assert.deepEqual(await delta(), [0, 2500]); assert.deepEqual(await see(a), [1, 2500, 0, 1]);
  await desk(`/api/enrolments/${e.id}/pay`, { paid: false }); assert.deepEqual(await delta(), [0, -2500]);
  await desk(`/api/enrolments/${e.id}/pay`, { paid: true }); await delta();
  assert.equal((await desk(`/api/enrolments/${e.id}/cancel`, {})).back, 2500); assert.deepEqual(await delta(), [0, -2500]); assert.deepEqual(await see(a), [0, 0, 0, 0]);
  assert.equal((await desk(`/api/enrolments/${e.id}/cancel`, {})).status, 409); assert.equal((await desk(`/api/enrolments/${e.id}/pay`, { paid: true })).status, 409);
  assert.equal((await boss(`/api/activities/${a.id}/delete`, {})).status, 409, 'ha incassi registrati');

  // Aperta a tutti: il frequentatore paga all'azienda fiscale. Nel bilancio ha la sua voce.
  const row = async () => (await desk('/api/balance?date=' + t)).rows.attivita ?? {}, was = (await row()).fiscale ?? 0;
  const f = (await enrol(altro, gita, { pay: true })).enrolment; assert.equal(f.paid, 4000); assert.equal(f.todo, 0); assert.deepEqual(await delta(), [4000, 0]); assert.equal((await row()).fiscale - was, 4000);
  await desk(`/api/people/${altro.id}/delete`, { rev: altro.rev }); assert.deepEqual(await see(gita), [1, 4000, 0, 1], 'l’iscrizione resta');

  await boss('/api/activities/' + a.id, act({ active: false })); assert.equal((await enrol(socio, a, { price: 2500 })).status, 409, 'iscrizioni chiuse');
  await boss('/api/activities/' + a.id, act({ start: R.add(t, -3), end: R.add(t, -1) })); assert.equal((await enrol(socio, a, { price: 2500 })).status, 409, 'finita');
  await boss('/api/activities/' + a.id, act({ start: R.add(t, -3), end: t, price: 0 })); const g = await enrol(socio, { ...a, price: 0 }, { pay: true }); assert.equal(g.status, 200, 'l’ultimo giorno vale'); assert.equal(g.enrolment.paid, 0);
  const { activity: vuota } = await boss('/api/activities', act()); assert.equal((await boss(`/api/activities/${vuota.id}/delete`, {})).status, 200);
});

test('attività sociali: pagamento con il conto crediti', async () => {
  const t = R.today(), p = (await desk('/api/people', { phone: '333 000 0000', surname: 'Credito', name: 'Gita' })).person;
  const top = paid => oldTopup(p, paid), saldo = async () => (await desk('/api/people/' + p.id)).person.credit;
  const cash = async () => Object.values((await state(t, t)).cash[t] ?? {}).reduce((s, n) => s + n, 0);
  const { activity: a } = await boss('/api/activities', { name: 'Gita con il credito', price: 3000, members: false }), base = { activity: a.id, person: p.id, price: 3000 };
  assert.equal((await desk('/api/enrolments', { ...base, pay: true, credit: true })).status, 409, 'senza credito'); assert.equal((await desk('/api/activities/' + a.id)).activity.n, 0);
  await top(2000); const z = await cash();
  // Il credito non basta: si usa tutto e il resto si paga in denaro.
  const { enrolment: e } = await desk('/api/enrolments', { ...base, pay: true, credit: true }); assert.deepEqual([e.paid, e.credit], [2000, 2000]); assert.equal(await saldo(), 0); assert.equal(await cash(), z, 'non è un nuovo incasso');
  assert.equal((await desk('/api/activities/' + a.id)).activity.due, 1000);
  const pay = o => desk(`/api/enrolments/${e.id}/pay`, { paid: true, ...o });
  assert.equal((await pay({ credit: true })).status, 409);
  assert.deepEqual([(await pay()).enrolment.paid, await cash() - z], [3000, 1000]);
  assert.equal((await desk('/api/credits/search', { q: 'Credito Gita' })).credits[0].activity, 'Gita con il credito');
  await pay({ paid: false }); assert.deepEqual([await saldo(), await cash() - z], [2000, 0]);
  // Due pagamenti insieme non spendono due volte.
  await top(3000); await Promise.all([1, 2].map(() => pay({ credit: true }))); assert.equal(await saldo(), 2000);
  assert.deepEqual((({ back, credit, lost }) => [back, credit, lost])(await desk(`/api/enrolments/${e.id}/cancel`, {})), [0, 3000, 0]); assert.equal(await saldo(), 5000);
  // Persona eliminata: il credito non torna a nessuno.
  const f = (await desk('/api/enrolments', { ...base, pay: true, credit: true })).enrolment; await desk(`/api/people/${p.id}/delete`, { rev: p.rev });
  assert.equal((await desk(`/api/enrolments/${f.id}/cancel`, {})).lost, 3000);
});

test('attività sociali: scontrino al frequentatore, annullo se si restituisce', async () => {
  const t = R.today(), p = (await desk('/api/people', { phone: '333 000 0000', surname: 'Scontrino', name: 'Gita' })).person;
  assert.equal((await boss('/api/config', { key: 'doc.on', value: true })).status, 200);
  const { activity: a } = await boss('/api/activities', { name: 'Gita al lago', price: 3000, members: false });
  const { enrolment: e } = await desk('/api/enrolments', { activity: a.id, person: p.id, price: 3000, pay: true }); assert.equal(e.todo, 3000);
  const list = () => desk('/api/receipts/search', {}), mine = (await list()).todo.find(x => x.enrol === e.id); assert.deepEqual([mine.total, mine.activity, mine.who], [3000, 'Gita al lago', 'Scontrino Gita']);
  // Registratore attivato prima che esistesse questa voce: senza reparto non si stampa.
  const dep = n => pool.query("UPDATE config SET data = jsonb_set(data, '{doc,dep,attivita}', $1)", [JSON.stringify(n)]);
  await dep(0); const no = await desk('/api/receipts', { enrol: e.id, total: 3000, how: 'carta' }); assert.equal(no.status, 409); assert.match(no.error, /reparto/); await dep(5);
  const { receipt: r } = await desk('/api/receipts', { enrol: e.id, total: 3000, how: 'carta' }); assert.deepEqual([r.card, r.lines[0].t, r.lines[0].rep], [3000, 'Iscrizione Gita al lago', 5]);
  await desk(`/api/receipts/${r.id}/done`, { st: 'stampa', z: 14, n: 1, date: t });
  const seen = (await desk('/api/activities/' + a.id)).enrolments[0]; assert.deepEqual([seen.todo, seen.doc.n], [0, 1]);
  await desk(`/api/enrolments/${e.id}/cancel`, {}); assert.equal((await list()).done.find(x => x.id === r.id).back, true);
  await desk(`/api/receipts/${r.id}/void`, {}); await desk(`/api/receipts/${r.id}/done`, { st: 'annullo' });
  assert.ok(!(await list()).todo.some(x => x.enrol === e.id)); assert.ok(!(await state(t, t)).docs.todo.some(x => x.n < 0 && !x.b));
});

test('l’aggiornamento conserva i dati già inseriti', async () => {
  const n = (await pool.query('SELECT count(*) AS n FROM bookings')).rows[0].n;
  await pool.query('ALTER TABLE payments DROP COLUMN membership_id; DELETE FROM payments WHERE booking_id IS NULL; ALTER TABLE payments DROP COLUMN sale_id, DROP COLUMN credit_id, DROP COLUMN enrolment_id, DROP COLUMN rate_id, DROP COLUMN receipt_id, DROP COLUMN fisc; DROP TABLE receipts, enrolments, activities, credit_moves, course_rates, course_enrolments, sales, memberships, card_types; ALTER TABLE users DROP COLUMN person_id; ALTER TABLE bookings DROP COLUMN person_id; DROP TABLE people; DELETE FROM schema_version WHERE v >= 2');
  await migrate(pool);
  assert.equal((await pool.query('SELECT count(*) AS n FROM bookings')).rows[0].n, n);
  assert.equal((await desk('/api/people/search', { q: '' })).total, 0);
});

test('corsi: periodi e scadenze proposti', () => {
  assert.equal(R.addMonths('2026-10-31', 4), '2027-02-28');
  assert.deepEqual(R.courseParts('2026-10-01', '2027-05-31', 2), [{ name: '1° quadrimestre', start: '2026-10-01', end: '2027-01-31' }, { name: '2° quadrimestre', start: '2027-02-01', end: '2027-05-31' }]);
  assert.deepEqual(R.rateDates('2026-10-01', '2027-05-31', 4), ['2026-12-01', '2027-02-01', '2027-04-01']);
  assert.deepEqual(R.rateDates('2026-10-01', '2027-05-31', 1), []);
  assert.deepEqual(R.courseParts('2027-06-07', '2027-06-20', 2).map(p => [p.name, p.start, p.end]), [['1° periodo', '2027-06-07', '2027-06-13'], ['2° periodo', '2027-06-14', '2027-06-20']]);
});

test('corsi: configurazione del gestore', async () => {
  const pr = (a, b) => ({ 1: a, 2: b }), start = '2026-10-01', end = '2027-05-31', parts = R.courseParts(start, end, 2);
  const lengths = [{ pr: pr(30000, 50000), pay: { 1: [1], 2: [4, 1] }, due: { 4: R.rateDates(start, end, 4), 3: ['resto'] } }, { ...parts[0], pr: pr(17000, 0), pay: { 1: [1] } }, { ...parts[1], pr: {}, pay: { 1: [2] }, due: { 2: ['2027-03-15'] } }];
  const course = o => ({ name: ' Scuola  tennis ', sport: 'tennis', start, end, freqs: [2, 1], lengths, ...o }), len = (i, o) => ({ lengths: lengths.map((l, j) => j === i ? { ...l, ...o } : l) });
  assert.equal((await desk('/api/courses', course())).status, 403); assert.equal((await marco('/api/courses')).status, 403);
  for (const [o, at] of [[{ name: '' }, 'name'], [{ sport: 'golf' }, 'sport'], [{ start: null }, 'start'], [{ end: start }, 'end'], [{ end: '2029-01-01' }, 'end'], [{ freqs: [] }, 'freq-1'], [{ freqs: [9] }, 'freq-1'], [{ lengths: [] }, 'part-1'], [{ lengths: lengths.slice(0, 2) }, 'part-1'], [{ lengths: [{ pr: { 1: 100 } }] }, 'l0-rate-1-1'],
    [len(1, { name: ' ' }), 'l1-name'], [len(1, { start: '2026-09-30' }), 'l1-start'], [len(2, { start: '2027-01-31' }), 'l2-start'], [len(2, { end: '2027-06-01' }), 'l2-end'], [len(0, { pr: { 1: -1 } }), 'l0-1'], [len(0, { pr: { 2: 1.5 } }), 'l0-2'],
    [len(0, { pay: { 1: [1] } }), 'l0-rate-2-1'], [len(0, { pay: { 1: [7], 2: [1] } }), 'l0-rate-1-1'], [len(0, { pay: { 1: [3], 2: [1] }, due: { 3: ['2027-01-01'] } }), undefined], [len(0, { due: {} }), undefined],
    [len(0, { pay: { 1: [3], 2: [1] }, due: { 3: ['2027-02-01', '2027-02-01'] } }), 'l0-due-3-1'], [len(1, { pay: { 1: [2] }, due: { 2: ['2027-03-01'] } }), 'l1-due-2-0'], [len(0, { pay: { 1: [2], 2: [2] }, due: { 2: [''] } }), 'l0-due-2-0']]) {
    const r = R.checkCourse(course(o)); assert.ok(r.error); assert.equal(r.at, at, JSON.stringify(o)); assert.equal((await boss('/api/courses', course(o))).status, 400, JSON.stringify(o));
  }
  const { course: a } = await boss('/api/courses', course());
  assert.deepEqual([a.name, a.start, a.end, a.freqs, a.lengths.map(l => [l.name, l.start, l.end])], ['Scuola tennis', start, end, [1, 2], [['Corso intero', start, end], ...parts.map(p => [p.name, p.start, p.end])]]);
  assert.deepEqual([a.lengths[0].pay, a.lengths[0].due], [{ 1: [1], 2: [1, 4] }, { 4: ['2026-12-01', '2027-02-01', '2027-04-01'] }]); assert.deepEqual(a.lengths[1].pr, { 1: 17000, 2: 0 }); assert.deepEqual(R.coursePrices(a.lengths[2]), []);
  // Il corso semplice: un periodo, una volta alla settimana. Prezzi di frequenze tolte non restano.
  const { course: b } = await boss('/api/courses/' + a.id, course({ name: 'Adulti', freqs: [1], lengths: [lengths[0]] })); assert.deepEqual([b.id, b.lengths.length, Object.keys(b.lengths[0].pr)], [a.id, 1, ['1']]);
  assert.deepEqual((await desk('/api/courses')).courses.map(x => x.name), ['Adulti']);
  assert.equal((await desk(`/api/courses/${a.id}/delete`, {})).status, 403); assert.equal((await boss(`/api/courses/${a.id}/delete`, {})).status, 200);
  assert.equal((await boss('/api/courses/' + a.id, course())).status, 404); assert.deepEqual((await desk('/api/courses')).courses, []);
});

test('corsi: rate di chi si iscrive a corso iniziato', () => {
  const l = { start: '2026-10-01', end: '2027-01-28', pr: { 1: 40000 }, due: { 2: ['2026-12-01'], 4: ['2026-10-31', '2026-11-30', '2026-12-30'] } }, on = (d, n = 4) => R.courseRates(l, 1, n, d).map(r => [r.due, r.c]);
  const all = d => [[d, 10000], ['2026-10-31', 10000], ['2026-11-30', 10000], ['2026-12-30', 10000]];
  assert.deepEqual(on('2026-09-10'), all('2026-09-10')); assert.deepEqual(on('2026-10-01'), all('2026-10-01'), 'il primo giorno si paga tutto');
  assert.deepEqual(on('2026-10-16'), [['2026-10-16', 5000], ...all().slice(1)]);
  assert.deepEqual(on('2026-10-31'), all().slice(1), 'il giorno della scadenza inizia la rata dopo');
  assert.deepEqual(on('2026-12-10'), [['2026-12-10', 6700], ['2026-12-30', 10000]], 'arrotondata per eccesso');
  assert.deepEqual(on('2027-01-28'), [['2027-01-28', 400]]); assert.deepEqual(on('2026-11-30', 1), [['2026-11-30', 20000]]);
  // Scadenze prima dell'inizio: a corso iniziato valgono come se fossero del primo giorno.
  const early = { ...l, due: { 2: ['2026-09-15'] } }; assert.deepEqual(R.courseRates(early, 1, 2, '2026-09-20').map(r => [r.due, r.c]), [['2026-09-20', 20000], ['2026-09-20', 20000]]);
  assert.deepEqual(R.courseRates(early, 1, 2, '2026-11-30').map(r => r.c), [10000, 10000]);
  assert.deepEqual(R.courseRates({ ...l, due: { 2: [l.start] } }, 1, 2, '2026-09-20').map(r => r.due), ['2026-09-20', l.start]);
  assert.equal(R.courseRates({ ...l, pr: { 1: 50 } }, 1, 1, '2026-12-01')[0].c, 50, 'mai più della rata');
});

test('corsi: iscrizioni dei soci e rate', async () => {
  const t = R.today(), at = n => R.add(t, n), mk = async name => (await desk('/api/people', { phone: '333 000 0000', surname: 'Corsista', name })).person, socio = await mk('Socio'), altro = await mk('Altro');
  const { type } = await boss('/api/card-types', { name: 'Corsi', price: 0, expires: at(30) });
  assert.equal((await desk('/api/memberships', { person: socio.id, type: type.id, start: t, price: 0, end: type.expires })).status, 200);
  // Iniziato 100 giorni fa: la prima rata è passata, la seconda è in corso. Il primo periodo è finito.
  const base = { name: 'Scuola', sport: 'tennis', start: at(-100), end: at(100), freqs: [1, 2], lengths: [{ pr: { 1: 40001, 2: 70000 }, pay: { 1: [1, 4], 2: [1] }, due: { 4: [at(-50), at(10), at(60)] } },
    { name: 'Primo', start: at(-100), end: at(-1), pr: { 1: 20000 }, pay: { 1: [1] } }, { name: 'Secondo', start: t, end: at(100), pr: { 1: 22000 }, pay: { 1: [1] } }] };
  const { course: c } = await boss('/api/courses', base); assert.deepEqual(R.openLengths(c).map(l => l.i), [0, 2]);
  const cash = async () => (await state(t, t)).cash[t] ?? {}, z = await cash(), delta = async () => { const n = await cash(); return [(n.soci ?? 0) - (z.soci ?? 0), (n.fiscale ?? 0) - (z.fiscale ?? 0)]; }, saldo = async () => (await desk('/api/people/' + socio.id)).person.credit;
  const enrol = (o = {}) => { const { len = 0, freq = 1, n = 1 } = o, l = c.lengths[len]; return desk('/api/course-enrolments', { course: c.id, person: socio.id, len, start: l.start, freq, n, rates: l.pay[freq]?.includes(n) ? R.courseRates(l, freq, n) : [], ...o }); };
  assert.equal((await marco('/api/course-enrolments', {})).status, 403);
  assert.match((await enrol({ person: altro.id })).error, /riservati ai soci/);
  for (const o of [{ len: 1 }, { freq: 2, n: 4 }, { len: 2, freq: 2 }, { freq: 3 }, { rates: [{ due: t, c: 1 }] }, { start: t }, { credit: true, pay: true }]) assert.equal((await enrol(o)).status, 409, JSON.stringify(o));
  const see = async () => { const { course: x, pupils } = await desk('/api/courses/' + c.id); return [x.n, x.cash, x.due, x.late, pupils.length]; }; assert.deepEqual(await see(), [0, 0, 0, 0, 0]);

  // Due invii insieme iscrivono una volta. Della rata in corso, di 60 giorni, si pagano i 10 che restano.
  const two = await Promise.all([1, 2].map(() => enrol({ n: 4, pay: true }))); assert.deepEqual(two.map(r => r.status).sort(), [200, 409]);
  let e = two.find(r => r.status === 200).enrolment; assert.deepEqual(e.rates.map(r => [r.due, r.c, r.paid]), [[t, 1700, 1700], [at(10), 10000, 0], [at(60), 10000, 0]]);
  assert.deepEqual(await delta(), [1700, 0]); assert.deepEqual(await see(), [1, 1700, 20000, 0, 1]);
  assert.equal((await enrol({ len: 2 })).status, 409, 'periodo che si sovrappone');
  // Nel bilancio ogni corso ha la sua voce, con il nome che ha.
  const income = async () => { const r = await desk('/api/balance?date=' + t); return [r.courses.map(x => [x.name, x.sport, r.rows['corso-' + x.id]]), Object.keys(r.rows).filter(k => k.startsWith('corso-')).length]; };
  const mine = ['Scuola', 'tennis', { soci: 1700 }]; assert.deepEqual(await income(), [[mine], 1]);
  const { course: pad } = await boss('/api/courses', { name: 'Scuola padel', sport: 'padel', start: t, end: at(60), freqs: [1], lengths: [{ pr: { 1: 9000 }, pay: { 1: [1] } }] }), l = pad.lengths[0];
  const other = await desk('/api/course-enrolments', { course: pad.id, person: socio.id, len: 0, start: l.start, freq: 1, n: 1, rates: R.courseRates(l, 1, 1), pay: true }); assert.equal(other.status, 200);
  assert.deepEqual(await income(), [[mine, ['Scuola padel', 'padel', { soci: 9000 }]], 2]);
  assert.equal((await desk(`/api/course-enrolments/${other.enrolment.id}/pay`, { rate: other.enrolment.rates[0].id, paid: false })).status, 200);
  assert.deepEqual(await income(), [[mine], 1]);

  const pay = (i, o) => desk(`/api/course-enrolments/${e.id}/pay`, { rate: e.rates[i].id, paid: true, ...o }), paid = r => r.enrolment.rates.map(x => [x.paid, x.credit]);
  assert.equal((await pay(0, { rate: 0 })).status, 404); assert.equal((await pay(1, { credit: true })).status, 409);
  // Il credito non basta: il resto in denaro. Togliendo la rata ognuno torna da dove veniva.
  await desk('/api/credits', { key: crypto.randomUUID(), person: socio.id, paid: 3000, bonus: 0 });
  assert.deepEqual(paid(await pay(1, { credit: true }))[1], [3000, 3000]); assert.equal(await saldo(), 0);
  assert.equal((await desk('/api/credits/search', { q: 'Corsista Socio' })).credits[0].course, 'Scuola');
  await Promise.all([1, 2].map(() => pay(1))); assert.deepEqual(await delta(), [1700 + 3000 + 7000, 0]);
  const off = await pay(1, { paid: false }); assert.deepEqual([off.back, off.credit, off.lost, await saldo()], [7000, 3000, 0, 3000]); assert.deepEqual(await delta(), [4700, 0]);

  // Ricevuta: solo per il personale, sempre aggiornata. Un logo che non si legge non la ferma.
  const pdf = (who = desk) => fetch(`http://127.0.0.1:${server.address().port}/api/course-enrolments/${e.id}/receipt.pdf`, { headers: { cookie: who.cookie() } }); assert.equal((await pdf(marco)).status, 403);
  for (const png of [null, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(2000, 7)])]) {
    assert.equal((await boss('/api/companies/logo', { id: 'soci', png: png?.toString('base64') })).status, 200);
    const r = await pdf(), b = Buffer.from(await r.arrayBuffer()); assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control')], [200, 'application/pdf', 'no-store']);
    assert.match(r.headers.get('content-disposition'), /ricevuta-corso-corsista-socio\.pdf/); assert.equal(b.subarray(0, 5).toString(), '%PDF-'); assert.match(b.subarray(-8).toString(), /%%EOF/);
  }
  await boss('/api/companies/logo', { id: 'soci' });

  // Rate scadute. Il corso cambia ma chi è iscritto no.
  await pool.query('UPDATE course_rates SET due = $2 WHERE id = $1', [e.rates[1].id, at(-1)]); assert.equal((await see())[3], 10000);
  const late = async () => (await desk('/api/courses')).late.filter(r => r.enrolment === e.id); assert.deepEqual((await late()).map(r => [r.left, r.title, r.who]), [[10000, 'Scuola', 'Corsista Socio']]);
  assert.equal((await boss('/api/courses/' + c.id, { ...base, active: false })).course.active, false); assert.equal((await enrol({ len: 2 })).status, 409, 'iscrizioni chiuse');
  assert.equal((await boss(`/api/courses/${c.id}/delete`, {})).status, 409); assert.equal((await see())[2], 20000);

  // Ritiro senza restituire: resta l'incasso e non si deve più nulla. Poi ci si può iscrivere di nuovo, e annullare restituendo.
  assert.equal((await desk(`/api/course-enrolments/${e.id}/cancel`, {})).status, 400);
  assert.deepEqual((({ back, credit }) => [back, credit])(await desk(`/api/course-enrolments/${e.id}/cancel`, { refund: false })), [0, 0]); assert.deepEqual(await see(), [0, 1700, 0, 0, 0]); assert.deepEqual(await late(), []);
  assert.equal((await pay(2)).status, 409); await boss('/api/courses/' + c.id, base);
  e = (await enrol({ len: 2, pay: true, credit: true })).enrolment; assert.deepEqual([e.name, e.rates[0].paid], ['Secondo', 3000]); await pay(0); assert.deepEqual(await delta(), [4700 + 19000, 0]);
  assert.deepEqual((({ back, credit, lost }) => [back, credit, lost])(await desk(`/api/course-enrolments/${e.id}/cancel`, { refund: true })), [19000, 3000, 0]); assert.equal(await saldo(), 3000); assert.deepEqual(await delta(), [4700, 0]);
  e = (await enrol({ len: 2, pay: true, credit: true })).enrolment; const { person: now } = await desk('/api/people/' + socio.id); await desk(`/api/people/${socio.id}/delete`, { rev: now.rev });
  assert.equal((await desk(`/api/course-enrolments/${e.id}/cancel`, { refund: true })).lost, 3000);
});

test('accesso unico: allo stesso indirizzo chi è entrato trova l’app, gli altri l’accesso', async () => {
  const page = async c => { const r = await fetch(base + '/', { headers: { cookie: c?.cookie() ?? 'sid=inventato' } }); assert.equal(r.headers.get('cache-control'), 'no-store'); return /accesso\.js/.test(await r.text()) ? 'accesso' : 'app'; };
  assert.equal(await page(), 'accesso');
  for (const c of [boss, desk, anna]) assert.equal(await page(c), 'app');
  // Con la password provvisoria si resta all'accesso, che fa scegliere quella nuova.
  const u = await desk('/api/users', { login: 'appena.creato', name: 'Nuovo', role: 'giocatore' }), c = client();
  assert.equal((await c('/api/login', { login: 'appena.creato', password: u.temp })).user.must_change, true); assert.equal(await page(c), 'accesso');
  assert.equal((await c('/api/password', { current: u.temp, next: 'password-scelta-1' })).status, 200); assert.equal(await page(c), 'app');
  await c('/api/logout', {}); assert.equal(await page(c), 'accesso');
});

test('pagina di accesso: senza il nome del circolo, e il vecchio indirizzo dei giocatori porta lì', async () => {
  const { name } = (await pool.query(`SELECT data->>'name' AS name FROM config`)).rows[0];
  const r = await fetch(base + '/'), page = await r.text();
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/html/);
  assert.ok(name && !page.includes(name)); assert.match(page, /alt="TheClub"/);
  const old = await fetch(base + '/giocatori', { redirect: 'manual' }); assert.equal(old.status, 302); assert.equal(old.headers.get('location'), '/');
});

test('registrazione: i dati restano in TheClub e passano al circolo con la prima prenotazione', async (t) => {
  await apart(t);
  const c = client(), { places } = await c('/api/register/places', { q: 'bergamo', birth: '1990-05-10' });
  const f = { surname: 'Nuovi', name: 'Carla', sex: 'F', birth: '1990-05-10', place: places[0], address: 'Via Roma 1', cap: '24100', city: 'Bergamo', prov: 'bg', phone: '+39 347 111 2233', email: 'Carla@Example.com', password: 'password-carla' };
  for (const k of ['surname', 'name', 'sex', 'birth', 'place', 'address', 'cap', 'city', 'prov', 'phone', 'email']) assert.equal((await signUp(c, { ...f, [k]: '' })).status, 400, k);
  assert.equal((await signUp(c, { ...f, password: 'corta' })).status, 400);
  assert.equal((await pool.query(`SELECT 1 FROM people WHERE surname = 'Nuovi'`)).rows.length, 0);

  const r = await signUp(c, { ...f, cf: 'RSSMRA80A01H501U', role: 'gestore' });
  assert.equal(r.status, 200); assert.equal(r.user.role, 'giocatore'); assert.equal(r.user.pass, undefined);
  // Finché non prenota il circolo non ne sa nulla.
  const seen = async () => (await desk('/api/people/search', { q: 'nuovi carla' })).people, user = async (w = desk) => (await w('/api/users')).users.find(u => u.login === 'carla@example.com');
  assert.deepEqual(await seen(), []); assert.equal(await user(), undefined); assert.equal(await user(boss), undefined);
  const { id } = (await pool.query(`SELECT id FROM users WHERE login = 'carla@example.com'`)).rows[0];
  for (const x of ['', '/reset']) assert.equal((await boss(`/api/users/${id}${x}`, { name: 'X', role: 'giocatore', active: false })).status, 404);
  const play = await c('/api/play'); assert.equal(play.who, 'Nuovi Carla'); assert.equal(play.share, true); // già dentro
  assert.equal((await client()('/api/login', { login: 'carla@example.com', password: 'password-carla' })).status, 200);
  // I suoi dati li vede e li corregge già ora.
  const { me } = await c('/api/play/me'); assert.equal(me.city, 'Bergamo'); assert.ok(!('id' in me) && !('profile' in me));
  // Il circolo non li vede, quindi li corregge tutti lui. L'email no: è il nome utente, confermato con il codice.
  assert.equal(me.own, true); assert.equal((await c('/api/play/me', { ...me, surname: 'Altra', email: 'x@example.com' })).me.email.toLowerCase(), 'carla@example.com');
  assert.equal((await c('/api/play')).who, 'Altra Carla'); assert.equal((await c('/api/play/me', { ...me, birth: '' })).status, 400);
  assert.equal((await c('/api/play/me', { ...me, address: 'Via Roma 7' })).me.address, 'Via Roma 7'); assert.deepEqual(await seen(), []); assert.equal(await user(), undefined);

  // Senza l'avviso, o se la prenotazione non riesce, i dati non passano.
  assert.equal((await plays(c, 600, { share: undefined })).status, 409); assert.equal((await plays(c, 600, { dur: 90 })).status, 400); assert.deepEqual(await seen(), []);
  // Due prenotazioni insieme: una scheda sola.
  const two = await Promise.all([plays(c, 600), plays(c, 660)]); assert.deepEqual(two.map(x => x.status), [200, 200]);
  const [p, ...more] = await seen(); assert.equal(more.length, 0); assert.ok(two.every(x => x.b.person === p.id && x.b.name === 'Nuovi Carla'));
  assert.equal(p.cf, CF.compute({ surname: 'Nuovi', name: 'Carla', sex: 'F', birth: '1990-05-10', code: 'A794' })); // non quello inviato
  assert.deepEqual(R.missingData(p), []); assert.equal(p.prov, 'BG'); assert.equal(p.phone, '3471112233'); assert.equal(p.address, 'Via Roma 7');
  assert.equal((await user()).person, p.id); assert.equal((await c('/api/play')).share, false);
  assert.equal((await pool.query('SELECT profile FROM users WHERE id = $1', [id])).rows[0].profile, null, 'non ci sono più dati da passare');
  assert.equal((await plays(c, 720, { share: undefined })).status, 200, 'l’avviso è solo per la prima');

  // Con un'altra email nasce un'altra scheda, senza il codice fiscale, che resta alla prima.
  const other = { ...f, email: 'altra@example.com' };
  assert.equal((await signUp(c, { ...f, surname: 'Diversa' })).status, 409);
  const twin = client(); assert.equal((await signUp(twin, other)).status, 200);
  assert.equal((await plays(twin, 780)).status, 200); assert.deepEqual((await seen()).map(x => x.cf).sort(), ['', p.cf]);
  // Email già scritta nella scheda di un'altra persona, con un altro codice fiscale: qui decide la segreteria.
  const { person: ugo } = await desk('/api/people', { surname: 'Rapido', name: 'Ugo', phone: '347 999 8877', email: 'ugo@example.com', sex: 'M', birth: '1950-01-02', place: f.place }), u = client();
  assert.equal((await signUp(u, { ...other, email: 'ugo@example.com', surname: 'Rapido', name: 'Ugo', sex: 'M', phone: '+39 3479998877' })).status, 200);
  const users = async () => (await desk('/api/users')).users.find(x => x.login === 'ugo@example.com');
  assert.equal(await users(), undefined); assert.equal((await plays(u, 840)).status, 409);
  // Ora la segreteria vede l'accesso, lo collega, e alla prima prenotazione la scheda si completa.
  const acc = await users(); assert.equal(acc.person, null); assert.equal(acc.profile, undefined);
  assert.equal((await desk('/api/users/' + acc.id, { name: acc.name, phone: acc.phone, role: 'giocatore', person: ugo.id, active: true })).status, 200);
  assert.equal((await desk('/api/people/' + ugo.id)).person.address, '');
  assert.equal((await plays(u, 840)).b.person, ugo.id); assert.equal((await desk('/api/people/' + ugo.id)).person.address, 'Via Roma 1');
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE date = $1", [R.add(R.today(), 13)]);
});

test('registrazione: chi non ha ancora prenotato si può registrare di nuovo, con un’altra password', async (t) => {
  await apart(t);
  const c = client(), { places } = await c('/api/register/places', { q: 'bergamo' });
  const f = { surname: 'Ancora', name: 'Ivo', sex: 'M', birth: '1985-01-02', place: places[0], address: 'Via Roma 4', cap: '24100', city: 'Bergamo', prov: 'BG', phone: '348 7778899', email: 'ivo@example.com', password: 'password-prima' };
  assert.equal((await signUp(c, f)).status, 200); const d = client(); assert.equal((await signUp(d, { ...f, password: 'password-dopo-1' })).status, 200);
  assert.equal((await c('/api/play')).status, 401, 'la sessione di prima è chiusa');
  assert.equal((await client()('/api/login', { login: f.email, password: f.password })).status, 401); assert.equal((await d('/api/play')).share, true);
  assert.equal((await plays(d, 600)).status, 200); assert.equal((await signUp(client(), f)).status, 409, 'dopo la prenotazione no');
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE date = $1", [R.add(R.today(), 13)]);
});

test('registrazione: due accessi della stessa persona, due schede e un solo codice fiscale', async () => {
  const c = client(), { places } = await c('/api/register/places', { q: 'bergamo' });
  const f = { surname: 'Doppi', name: 'Aldo', sex: 'M', birth: '1985-01-02', place: places[0], address: 'Via Roma 2', cap: '24100', city: 'Bergamo', prov: 'BG', phone: '348 5556677', password: 'password-aldo' };
  const cs = [client(), client()], rs = await Promise.all(['uno@example.com', 'due@example.com'].map((email, i) => signUp(cs[i], { ...f, email })));
  assert.deepEqual(rs.map(r => r.status), [200, 200]);
  assert.deepEqual((await Promise.all(cs.map((x, i) => plays(x, 600 + 60 * i)))).map(r => r.status), [200, 200]);
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE date = $1", [R.add(R.today(), 13)]);
  assert.deepEqual((await pool.query(`SELECT cf <> '' AS cf FROM people WHERE surname = 'Doppi' ORDER BY 1`)).rows.map(x => x.cf), [false, true]);
});

test('schede doppie: di due accessi ne resta uno, con le prenotazioni di tutti e due', async t => {
  await apart(t);
  const cs = [client(), client()], { places } = await cs[0]('/api/register/places', { q: 'bergamo' }), day = R.add(R.today(), 13);
  const f = { surname: 'Bis', name: 'Ezio', sex: 'M', birth: '1985-01-02', place: places[0], address: 'Via Roma 2', cap: '24100', city: 'Bergamo', prov: 'BG', phone: '348 5556677', password: 'password-ezio' };
  for (const [i, email] of ['ezio1@example.com', 'ezio2@example.com'].entries()) { assert.equal((await signUp(cs[i], { ...f, email })).status, 200); const r = await plays(cs[i], 600 + 60 * i); assert.equal(r.status, 200, r.error); }
  const ps = (await desk('/api/people/search', { q: 'bis ezio' })).people, [a, b] = ['ezio1@example.com', 'ezio2@example.com'].map(e => ps.find(p => p.email === e));
  const { a: x, b: y } = await desk(`/api/people/${a.id}/compare`, { other: b.id }); assert.deepEqual([x.login, y.login], ['ezio1@example.com', 'ezio2@example.com']);
  const go = login => desk(`/api/people/${a.id}/merge`, { rev: a.rev, other: b.id, other_rev: b.rev, take: ['email'], login });
  assert.equal((await go('altro')).status, 400); assert.equal((await go()).status, 400); assert.equal((await desk('/api/people/' + b.id)).status, 200, 'senza la scelta non cambia nulla');
  const r = await go('ezio2@example.com'); assert.equal(r.status, 200); assert.equal(r.person.email, 'ezio2@example.com'); assert.equal(r.person.cf, a.cf);
  assert.equal((await cs[0]('/api/play')).status, 401); assert.equal((await client()('/api/login', { login: 'ezio1@example.com', password: f.password })).status, 401);
  const mine = (await cs[1]('/api/play')).b.filter(z => z.mine && z.date === day); assert.equal(mine.length, 2);
  assert.equal((await cs[1](`/api/play/${mine.find(z => z.start === 600).id}/cancel`, {})).status, 200, 'disdice anche quella fatta con l’altro accesso');
  const us = (await desk('/api/users')).users.filter(u => u.login.startsWith('ezio')); assert.deepEqual(us.map(u => [u.login, u.active, u.person]).sort(), [['ezio1@example.com', false, null], ['ezio2@example.com', true, a.id]]);
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE date = $1", [day]);
});

test('registrazione: senza il codice arrivato per email non si crea nulla', async () => {
  const c = client(), { places } = await c('/api/register/places', { q: 'bergamo' }), email = 'posta@example.com';
  const f = { surname: 'Postini', name: 'Lia', sex: 'F', birth: '1985-01-02', place: places[0], address: 'Via Roma 3', cap: '24100', city: 'Bergamo', prov: 'BG', phone: '+41 79 123 45 67', email, password: 'password-lia' };
  const last = () => mails.findLast(m => m.to === email).subject.slice(0, 6), wrong = () => last() === '000000' ? '111111' : '000000';
  for (const phone of ['347 555', '123456', '+39 000 0000000', '079 123 45 67 89']) assert.equal((await c('/api/register/code', { ...f, phone })).status, 400, phone);
  assert.equal((await c('/api/register', { ...f, code: '123456' })).status, 409); // mai chiesto
  mailDown = true; assert.equal((await c('/api/register/code', f)).status, 502); mailDown = false;

  assert.deepEqual(await c('/api/register/code', f), { status: 200 });
  const first = last(), { from, subject, text, html } = mails.at(-1), club = (await pool.query(`SELECT data->>'name' AS name FROM config`)).rows[0].name;
  assert.equal(from, 'TheClub'); assert.match(subject, /TheClub/); assert.ok(club && ![from, subject, text, html].some(x => x.includes(club)));
  assert.ok(mails.at(-1).text.includes(first)); assert.ok(mails.at(-1).html.includes(`>${first}<`));
  // Il logo dell'email è su theclub.center: il file deve esserci, e uscire come PNG.
  const logo = await fetch(base + new URL(html.match(/<img src="([^"]+)"/)[1]).pathname); assert.equal(logo.status, 200); assert.equal(logo.headers.get('content-type'), 'image/png');
  assert.ok(codeMail({ name: '<img src=x>', code: '123456', minutes: 15 }).html.includes('Ciao &#60;img src=x&#62;,')); // il nome lo scrive chiunque
  // Il codice vale solo per l'indirizzo a cui è arrivato.
  assert.equal((await c('/api/register', { ...f, email: 'altrui@example.com', code: first })).status, 409);
  for (let i = 0; i < 5; i++) assert.equal((await c('/api/register', { ...f, code: wrong() })).status, 400);
  assert.equal((await c('/api/register', { ...f, code: first })).status, 409); // troppi tentativi
  await c('/api/register/code', f);
  await pool.query(`UPDATE email_codes SET expires_at = now() - interval '1 second' WHERE email = $1`, [email]);
  assert.equal((await c('/api/register', { ...f, code: last() })).status, 409);
  assert.equal((await pool.query('SELECT 1 FROM users WHERE login = $1', [email])).rows.length, 0);
  await c('/api/register/code', f);
  assert.equal((await c('/api/register', { ...f, code: ` ${last().slice(0, 3)} ${last().slice(3)}` })).status, 200);
  assert.equal((await c('/api/play/me')).me.phone, '+41791234567');
  assert.equal((await pool.query('SELECT 1 FROM email_codes WHERE email = $1', [email])).rows.length, 0);

  const g = { ...f, surname: 'Tanti', email: 'tanti@example.com', phone: '348 1112233' };
  for (let i = 0; i < 4; i++) assert.equal((await c('/api/register/code', g)).status, 200);
  assert.equal((await c('/api/register/code', g)).status, 429); // non si può riempire la posta di qualcuno
});

test('password dimenticata: con il codice arrivato per email se ne sceglie una nuova, per ogni ruolo', async t => {
  await apart(t);
  const c = client(), { places } = await c('/api/register/places', { q: 'bergamo' }), email = 'smemorata@example.com';
  const f = { surname: 'Smemorati', name: 'Ada', sex: 'F', birth: '1985-01-02', place: places[0], address: 'Via Roma 3', cap: '24100', city: 'Bergamo', prov: 'BG', phone: '348 9990001', email, password: 'password-ada' };
  const code = to => mails.findLast(m => m.to === to).subject.slice(0, 6), enter = (login, password) => client()('/api/login', { login, password });
  assert.equal((await signUp(c, f)).status, 200); // non ha ancora prenotato: il circolo non ha la sua scheda
  assert.equal((await c('/api/recover/code', { email: 'gestore' })).status, 400);
  // Chi non ha un accesso riceve la stessa risposta, ma nessuna email.
  const n = mails.length;
  assert.deepEqual(await c('/api/recover/code', { email: 'nessuno@example.com' }), { status: 200 }); assert.equal(mails.length, n);
  // Un codice chiesto per registrarsi non cambia la password.
  await c('/api/register/code', f);
  assert.equal((await c('/api/recover', { email, code: code(email), password: 'password-nuova' })).status, 400);

  assert.deepEqual(await c('/api/recover/code', { email: ' Smemorata@Example.com ' }), { status: 200 });
  assert.match(mails.at(-1).text, /nuova password/); assert.doesNotMatch(mails.at(-1).html, /registra/);
  const x = client();
  assert.equal((await x('/api/register', { ...f, code: code(email) })).status, 400); // e viceversa
  assert.equal((await x('/api/recover', { email, code: code(email), password: 'corta' })).status, 400);
  assert.equal((await x('/api/recover', { email, code: code(email), password: 'password-nuova' })).user.login, email);
  assert.equal((await x('/api/me')).user.login, email); assert.equal((await c('/api/me')).user, null); // chi era dentro esce
  assert.equal((await enter(email, f.password)).status, 401); assert.equal((await enter(email, 'password-nuova')).status, 200);
  assert.equal((await x('/api/recover', { email, code: code(email), password: 'password-altra' })).status, 409); // vale una volta sola

  // Anche la segreteria, con una password provvisoria ancora da cambiare; chi non è più attivo no.
  const s = 'nuova.segreteria@example.com', { user } = await boss('/api/users', { login: s, name: 'Nuova', role: 'segreteria' }), y = client();
  await y('/api/recover/code', { email: s });
  assert.equal((await y('/api/recover', { email: s, code: code(s), password: 'password-segr' })).user.must_change, false);
  await boss('/api/users/' + user.id, { name: 'Nuova', role: 'segreteria', active: false });
  const m = mails.length; assert.equal((await y('/api/recover/code', { email: s })).status, 200); assert.equal(mails.length, m);
});

test('descrizione dei campi: la vede il giocatore, e con le luci comprese il prezzo non cambia con il buio', async () => {
  const cfg = async () => (await boss('/api/state?from=' + D + '&to=' + D)).cfg, set = (key, value, c = boss) => c('/api/config', { key, value });
  const old = await cfg(), d = R.add(D, 7), evening = Math.ceil(old.luci / 30) * 30, cost = R.lightCost(old, 'p1', 'padel');
  if (!cost) assert.equal((await set('sp.padel.l', 4)).status, 200);
  const l = R.lightCost(await cfg(), 'p1', 'padel'); assert.ok(l > 0);
  assert.equal((await set('about.p1.fondo', 'Erba', desk)).status, 403);
  for (const [k, v] of [['about.zz.fondo', 'x'], ['about.p1.boh', 'si'], ['about.p1.cop', 'forse'], ['about.p1.fondo', 'x'.repeat(41)], ['about.p1.luci', true], ['about.p1', 'si']]) assert.equal((await set(k, v)).status, 400, k);
  for (const [k, v] of [['fondo', ' Erba  sintetica '], ['cop', 'si'], ['luci', 'si']]) assert.equal((await set('about.p1.' + k, v)).status, 200);
  const seen = (await anna('/api/play')).cfg; assert.deepEqual(seen.about.p1, { fondo: 'Erba sintetica', cop: 'si', luci: 'si' });
  assert.deepEqual(R.about(seen, 'p2'), { fondo: '', cop: '', luci: '' });

  const book = async court => (await desk('/api/bookings', form({ court, date: d, dates: [d], start: evening }))).b[0];
  const a = await book('p1'), b = await book('p2');
  assert.equal(a.light, 0); assert.equal(b.light, l); assert.equal(b.price - a.price, l);
  assert.equal((await desk(`/api/bookings/${a.id}/light`, { rev: a.rev, on: true })).status, 400); // è già compresa
  // Spostando la prenotazione cambia solo la luce: il resto del prezzo già concordato resta.
  const move = async (x, court) => (await desk('/api/bookings/' + x.id, { ...form({ court, date: d, start: evening }), rev: x.rev })).b;
  const away = await move(a, 'p3'); assert.equal(away.light, l); assert.equal(away.price, a.price + l);
  const back = await move(away, 'p1'); assert.equal(back.light, 0); assert.equal(back.price, a.price);
  assert.equal((await move(b, 'p3')).price, b.price);
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE date = $1", [d]);
});

test('registrazione di chi è già in anagrafica: si collega solo con la stessa email, e solo senza dubbi', async t => {
  await apart(t);
  const { places: [place] } = await client()('/api/register/places', { q: 'bergamo' });
  const data = (surname, i) => ({ surname, name: 'Rosa', sex: 'F', birth: '1970-03-04', place, address: 'Via Nuova 9', cap: '24100', city: 'Bergamo', prov: 'BG', phone: '349 222330' + i, email: surname.toLowerCase() + '@example.com', password: 'password-rosa' });
  const add = async o => (await desk('/api/people', o)).person;
  const people = async surname => (await pool.query('SELECT rev FROM people WHERE surname = $1', [surname])).rows;
  const refused = async (f, n, why, says = /Risulti già/) => {
    const c = client(); assert.equal((await signUp(c, f)).status, 200, why);
    const r = await plays(c, 600);
    assert.equal(r.status, 409, why); assert.match(r.error, says, why); assert.ok(!r.error.includes(f.surname) && !r.error.includes('@'), why); assert.deepEqual((await people(f.surname)).map(x => x.rev), Array(n).fill(1), why);
  };

  // L'email non è in nessuna scheda: nasce sempre la sua, anche con nome, telefono o codice fiscale di un'altra, che resta com'è.
  const born = { sex: 'F', birth: '1970-03-04', place };
  for (const [i, [surname, extra]] of [['Senzamail', {}], ['Altramail', { email: 'diversa@example.com' }], ['Stessocodice', born]].entries()) {
    const f = data(surname, i), old = await add({ surname, name: 'Rosa', phone: f.phone, ...extra }), c = client();
    assert.equal((await signUp(c, f)).status, 200, surname); const r = await plays(c, 600); assert.equal(r.status, 200, surname); assert.notEqual(r.b.person, old.id, surname);
    await pool.query("UPDATE bookings SET st = 'annullata' WHERE id = $1", [r.b.id]);
    const [a, b] = await Promise.all([old.id, r.b.person].map(async id => (await desk('/api/people/' + id)).person));
    assert.deepEqual(a, old, surname); assert.equal(b.email, f.email); assert.equal(b.cf !== '', surname !== 'Stessocodice', surname);
    if (surname !== 'Stessocodice') continue;
    // La segreteria sistema il doppione: la prenotazione, con la tariffa giusta, e l'accesso sulla scheda del socio, via l'altra, poi l'email.
    const w = await plays(c, 660); assert.equal(w.b.cat, 'esterno');
    const type = (await boss('/api/card-types', { name: 'Doppioni', price: 0, expires: R.add(R.today(), 30) })).type;
    assert.equal((await desk('/api/memberships', { person: old.id, type: type.id, start: R.today(), price: 0, end: type.expires, details: { ...a, email: 'vecchia@example.com', address: 'Via Vecchia 1', cap: '24100', city: 'Bergamo', prov: 'BG' } })).status, 200);
    assert.equal((await desk('/api/credits', { key: crypto.randomUUID(), person: old.id, paid: 1500, bonus: 0 })).status, 200);
    const mv = (await desk(`/api/bookings/${w.b.id}/player`, { rev: w.b.rev, i: 0, person: old.id })).b; assert.equal(mv.person, old.id); assert.equal(mv.cat, 'socio');
    const u = (await desk('/api/users')).users.find(x => x.login === f.email);
    assert.equal((await desk('/api/users/' + u.id, { ...u, person: old.id })).status, 200);
    assert.equal((await desk(`/api/people/${b.id}/delete`, { rev: b.rev })).status, 200);
    const full = (await desk('/api/people/' + old.id)).person; assert.equal((await desk('/api/people/' + old.id, { ...full, email: f.email })).status, 200);
    const mine = await c('/api/play'); assert.equal(mine.purse, 1500); assert.ok(mine.b.some(x => x.id === w.b.id && x.mine)); await pool.query("UPDATE bookings SET st = 'annullata' WHERE id = $1", [w.b.id]);
    const again = await plays(c, 600); assert.equal(again.b?.person, old.id); assert.equal(again.b.cat, 'socio'); await pool.query("UPDATE bookings SET st = 'annullata' WHERE id = $1", [again.b.id]);
  }
  // Stessa email con un altro codice fiscale: ci pensa la segreteria. Ci si registra, ma non si prenota e la scheda resta com'è.
  const cf = data('Altrocodice', 3); await add({ surname: 'Altrocodice', name: 'Rosa', phone: cf.phone, email: cf.email, sex: 'F', birth: '1971-03-04', place });
  await refused(cf, 1, 'Altrocodice', /già usata in questo circolo per un’altra persona/);
  // La segreteria non vede ancora l'accesso, ma le basta scrivere l'email nella scheda per evitare il doppione.
  const bf = data('Indirizzata', 6), bare = await add({ surname: 'Indirizzata', name: 'Rosa', phone: '333 9998866' }), e = client();
  assert.equal((await signUp(e, bf)).status, 200);
  assert.match((await desk('/api/users', { login: bf.email, name: 'Rosa', role: 'giocatore', person: bare.id })).error, /Scrivi questa email nella sua scheda/);
  assert.equal((await desk('/api/people/' + bare.id, { ...bare, email: bf.email })).status, 200);
  const joined = await plays(e, 660); assert.equal(joined.b?.person, bare.id); assert.equal((await people('Indirizzata')).length, 1);
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE id = $1", [joined.b.id]);
  // Senza codice fiscale e con un altro nome si chiede all'utente, senza dire quale nome c'è scritto.
  const gf = data('Cambionome', 4), kid = await add({ surname: 'Cambionome', name: 'Figlio', phone: gf.phone, email: gf.email }), g = client();
  assert.equal((await signUp(g, gf)).status, 200);
  const login = async () => (await pool.query('SELECT person_id, asked FROM users WHERE login = $1', [gf.email])).rows[0];
  for (const mine of [undefined, 'si']) { const r = await plays(g, 630, { mine }); assert.equal(r.status, 409); assert.equal(r.ask, true); assert.match(r.error, /Sei tu\?/); assert.ok(!/Figlio/.test(r.error)); }
  assert.deepEqual(await login(), { person_id: null, asked: false });
  const no = await plays(g, 630, { mine: false }); assert.equal(no.status, 409); assert.equal(no.ask, undefined); assert.match(no.error, /già usata in questo circolo per un’altra persona/);
  assert.deepEqual(await login(), { person_id: null, asked: true }); assert.equal((await desk('/api/people/' + kid.id)).person.name, 'Figlio');
  assert.equal((await plays(g, 630, { mine: true, share: undefined })).status, 409, 'senza avviso');
  const yes = await plays(g, 630, { mine: true }); assert.equal(yes.status, 200); assert.equal(yes.b.person, kid.id);
  assert.deepEqual(await login(), { person_id: kid.id, asked: false }); assert.equal((await desk('/api/people/' + kid.id)).person.name, 'Rosa');
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE id = $1", [yes.b.id]);
  const two = data('Famiglia', 5);
  await add({ surname: 'Famiglia', name: 'Rosa', phone: two.phone, email: two.email });
  // Una scheda di prima della regola, con la stessa email.
  const son = await add({ surname: 'Famiglia', name: 'Figlio', phone: two.phone }); await pool.query('UPDATE people SET email = upper($2) WHERE id = $1', [son.id, two.email]);
  await refused(two, 2, 'email su due schede');
  const has = data('Conaccesso', 6), own = await add({ surname: 'Conaccesso', name: 'Rosa', phone: has.phone, email: has.email });
  assert.equal((await desk('/api/users', { login: 'conaccesso', name: 'Rosa', role: 'giocatore', person: own.id })).status, 200);
  await refused(has, 1, 'ha già un accesso');

  const code = data('Doppiocodice', 8); await add({ ...code, email: '' }); await add({ surname: 'Doppiocodice', name: 'Rosa', phone: code.phone, email: code.email });
  await refused(code, 2, 'il codice fiscale è di un’altra scheda');
  // Scheda inserita dopo la registrazione, con la stessa email e altri dati: vale l'email.
  const late = client(), lf = { ...data('Giusta', 9), name: 'Anna' }; assert.equal((await signUp(late, lf)).status, 200);
  const wrong = await add({ surname: 'ÀNNA', name: ' giu sta', sex: 'M', birth: '1971-03-04', phone: '349 2223399', email: lf.email });
  assert.equal((await plays(late, 660)).b.person, wrong.id);
  const fixed = (await desk('/api/people/' + wrong.id)).person; assert.deepEqual([fixed.surname, fixed.name, fixed.sex, fixed.birth, fixed.phone], ['Giusta', 'Anna', 'F', '1970-03-04', '3492223309']);

  // Stessa email: entra nella sua scheda e trova il suo credito. Dove i dati sono diversi valgono i suoi.
  const f = data('Ritrovata', 7), p = await add({ surname: 'Ritrovata', name: 'Rosa', phone: '035 111222', email: 'Ritrovata@Example.com', city: 'Milano', address: 'Via Vecchia 1' });
  // Omocodia: è lo stesso codice, scritto come sulla tessera.
  const omo = CF.compute({ ...f, code: place.code }).slice(0, 14) + 'Q', card = omo + CF.check(omo); await pool.query('UPDATE people SET cf = $2 WHERE id = $1', [p.id, card]);
  const w = R.add(R.today(), 12), { b: [old] } = await desk('/api/bookings', form({ court: 's1', sport: 'squash', date: w, dates: [w], start: 600, dur: 60, np: 2, person: p.id, phone: p.phone }));
  await oldTopup(p, 1500);
  const c = client(), r = await signUp(c, f);
  assert.equal(r.status, 200); assert.equal(r.user.role, 'giocatore'); assert.equal((await people('Ritrovata')).length, 1);
  // Tariffa e credito li trova subito; i dati della scheda cambiano solo con la prima prenotazione.
  assert.equal((await c('/api/play')).purse, 1500); assert.equal((await c('/api/play')).share, true); assert.equal((await desk('/api/people/' + p.id)).person.city, 'Milano');
  assert.equal((await plays(c, 600)).b.person, p.id); await pool.query("UPDATE bookings SET st = 'annullata' WHERE date = $1", [R.add(R.today(), 13)]);
  const now = (await desk('/api/people/' + p.id)).person;
  assert.deepEqual([now.phone, now.email, now.city, now.address, now.birth, now.cf], ['3492223307', 'ritrovata@example.com', 'Bergamo', 'Via Nuova 9', '1970-03-04', card]);
  assert.equal(now.credit, 1500); assert.equal((await state(w, w)).b.find(x => x.id === old.id).phone, '3492223307', 'anche nelle prenotazioni da fare');
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE id = $1", [old.id]);
  assert.equal((await desk('/api/people/search', { q: now.cf })).people[0].id, p.id);
  assert.equal((await signUp(client(), f)).status, 409, 'una volta sola');
});

test('persone: ogni email è di una persona sola, ma resta facoltativa', async () => {
  const add = o => desk('/api/people', { surname: 'Unica', phone: '333 4445566', ...o }), save = (p, o) => desk('/api/people/' + p.id, { ...p, ...o });
  const { person: a } = await add({ name: 'Ada', email: 'unica@example.com' }), { person: b } = await add({ name: 'Bea' }), { person: c } = await add({ name: 'Cleo' });
  const no = await add({ name: 'Dora', email: 'UNICA@example.com' }); assert.equal(no.status, 409); assert.match(no.error, /Unica Ada/);
  assert.equal((await save(b, { email: 'Unica@Example.com' })).status, 409);
  // Due insieme non possono prendere lo stesso indirizzo.
  assert.deepEqual((await Promise.all([b, c].map(p => save(p, { email: 'insieme@example.com' })))).map(r => r.status).sort(), [200, 409]);
  const up = await save(a, { email: 'Unica@example.com', city: 'Bergamo' }); assert.equal(up.status, 200, 'la propria si può tenere');
  // Una doppia di prima non impedisce di correggere altro.
  await pool.query(`UPDATE people SET email = 'unica@example.com' WHERE id = $1`, [b.id]);
  assert.equal((await save(up.person, { city: 'Milano' })).status, 200);
});

test('conto crediti del giocatore: vede solo il suo saldo e i suoi movimenti, senza gli appunti del gestore', async () => {
  const add = async n => (await desk('/api/people', { phone: '333 000 0001', surname: 'Credito', name: n })).person, [p, o] = [await add('Uno'), await add('Due')];
  const r = await desk('/api/users', { login: 'credito1', name: 'Credito', role: 'giocatore', person: p.id }), me = await enter('credito1', r.temp, 'password-credito');
  assert.equal((await me('/api/play')).purse, null); assert.deepEqual((await me('/api/play/credit')).moves, []);
  const fix = (person, amount, note) => boss('/api/credits/adjust', { key: crypto.randomUUID(), person, amount, note });
  await makeMember(o); const card = await makeMember(p);
  await fix(o.id, 9900, 'di un altro'); await fix(p.id, 2500, 'appunto riservato'); await fix(p.id, -2500, 'appunto riservato');
  assert.equal((await me('/api/play')).purse, 0, 'speso tutto: il conto resta visibile');
  const res = await me('/api/play/credit');
  assert.deepEqual(res.moves.map(k => [k.kind, k.amount, k.balance]), [['rettifica', -2500, 0], ['rettifica', 2500, 2500]]);
  assert.ok(!/riservato|note|company/.test(JSON.stringify(res)));
  assert.equal((await desk('/api/play/credit')).status, 403);
  // Chi non è più socio lo vede solo finché gli resta del credito.
  await desk(`/api/memberships/${card.id}/cancel`, {}); assert.equal((await me('/api/play')).purse, null);
  await oldTopup(p, 700); assert.equal((await me('/api/play')).purse, 700);
  // Un accesso senza scheda in anagrafica non ha un conto.
  const u = await desk('/api/users', { login: 'credito2', name: 'Senza', role: 'giocatore' }), none = await enter('credito2', u.temp, 'password-credito');
  assert.equal((await none('/api/play')).purse, null); assert.deepEqual((await none('/api/play/credit')).moves, []);
  await pool.query("DELETE FROM credit_moves WHERE kind = 'rettifica'");
});

test('sport che interessano: si scelgono nella registrazione o dopo, e vale solo per ciò che si vede', async (t) => {
  await apart(t);
  const c = client(), { places: [place] } = await c('/api/register/places', { q: 'bergamo' });
  const f = { surname: 'Sportiva', name: 'Pia', sex: 'F', birth: '1991-04-05', place, address: 'Via Roma 1', cap: '24100', city: 'Bergamo', prov: 'BG', phone: '347 5550001', email: 'pia@example.com', password: 'password-pia-1' };
  for (const sports of [['golf'], 'padel', ['toString']]) assert.equal((await c('/api/register/code', { ...f, sports })).status, 400);
  assert.equal((await signUp(c, { ...f, sports: ['padel', 'tennis', 'padel'] })).status, 200);
  const { likes, v } = await c('/api/play'); assert.deepEqual(likes, ['tennis', 'padel']);
  assert.equal((await c('/api/play?v=' + v)).same, true);
  assert.equal((await c('/api/play/sports', { sports: ['golf'] })).status, 400); assert.equal((await c('/api/play/sports', {})).status, 400);
  assert.deepEqual((await c('/api/play/sports', { sports: ['padel'] })).likes, ['padel']);
  assert.deepEqual((await c('/api/play?v=' + v)).likes, ['padel'], 'la pagina già aperta altrove si aggiorna');
  const { b, status } = await plays(c, 900); assert.equal(status, 200, 'può comunque prenotare un altro sport');
  assert.ok(!JSON.stringify([await desk('/api/users'), await desk('/api/people/' + b.person)]).includes('"sports"'), 'il circolo non la vede');
  assert.deepEqual((await c('/api/play/sports', { sports: [] })).likes, []);
  assert.equal((await desk('/api/play/sports', { sports: [] })).status, 403);
  // Chi non ha scelto li vede tutti, e anche dove non c'è nessuno dei suoi. Un campo con due sport resta per chi ne vuole uno solo.
  const cfg = { courts: [{ id: 'a', n: 'A', sp: ['tennis', 'calcio'] }, { id: 'b', n: 'B', sp: ['padel'] }] };
  assert.deepEqual([[], ['squash'], ['tennis'], ['padel', 'squash']].map(x => R.sportsFor(cfg, x)), [['tennis', 'padel', 'calcio'], ['tennis', 'padel', 'calcio'], ['tennis'], ['padel']]);
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE id = $1", [b.id]);
});

test('i miei dati: il giocatore cambia telefono e indirizzo della sua scheda, e nient’altro', async () => {
  const { person: p } = await desk('/api/people', { surname: 'Profilo', name: 'Lea', sex: 'F', birth: '1992-02-03', phone: '333 1110000', email: 'lea.profilo@example.com' });
  const r = await desk('/api/users', { login: 'lea.profilo', name: 'Lea', role: 'giocatore', person: p.id }), lea = await enter('lea.profilo', r.temp, 'password-lea-1');
  const { me } = await lea('/api/play/me'), f = { phone: '347 1234567', address: 'Via Po 3', cap: '24100', city: 'Bergamo', prov: 'bg', rev: me.rev };
  assert.equal(me.email, 'lea.profilo@example.com'); assert.ok(!('id' in me) && !('credit' in me));
  for (const k of ['phone', 'address', 'cap', 'city', 'prov']) assert.equal((await lea('/api/play/me', { ...f, [k]: ' ' })).status, 400, k);
  for (const o of [{ phone: '123456' }, { prov: 'B1' }]) assert.equal((await lea('/api/play/me', { ...f, ...o })).status, 400);
  const w = R.add(R.today(), 4), { b } = await lea('/api/play', { court: 's1', sport: 'squash', date: w, dur: 60, np: 2, start: 540 });
  const s = await lea('/api/play/me', { ...f, surname: 'Altra', email: 'x@example.com', cf: 'RSSMRA80A01H501U', birth: '1950-01-01', id: 1 });
  assert.equal(s.status, 200);
  const now = (await desk('/api/people/' + p.id)).person;
  assert.deepEqual([now.surname, now.email, now.birth, now.cf, now.phone, now.address, now.prov], ['Profilo', 'lea.profilo@example.com', '1992-02-03', '', '3471234567', 'Via Po 3', 'BG']);
  assert.equal((await state(w, w)).b.find(x => x.id === b.id).phone, '3471234567', 'anche nelle prenotazioni da fare');
  assert.equal((await lea('/api/play/me', f)).status, 409, 'dati cambiati nel frattempo');
  assert.equal((await desk('/api/play/me')).status, 403);
  const u = await desk('/api/users', { login: 'senza.scheda', name: 'Senza', role: 'giocatore' }), none = await enter('senza.scheda', u.temp, 'password-senza-1');
  // Un nome utente non è un'email confermata.
  assert.equal((await none('/api/play/me')).me.email, '');
});

test('i miei dati: li scrive anche chi non è collegato a nessuna persona del circolo', async t => {
  await apart(t);
  const { places: [place] } = await client()('/api/register/places', { q: 'bergamo' }), add = async o => (await desk('/api/people', { name: 'Ivo', sex: 'M', birth: '1988-03-04', place, phone: '349 7770001', ...o })).person;
  const f = { surname: 'Soli', name: 'Ivo', sex: 'M', birth: '1988-03-04', place, phone: '349 7770001', address: 'Via Po 3', cap: '24100', city: 'Bergamo', prov: 'bg' };
  // La scheda a cui era collegato è stata eliminata.
  const old = await add({ surname: 'Soli', email: 'ivo.soli@example.com' }), u = await desk('/api/users', { login: 'ivo.soli@example.com', name: 'Ivo', role: 'giocatore', person: old.id }), ivo = await enter('ivo.soli@example.com', u.temp, 'password-ivo-1');
  assert.equal((await desk(`/api/people/${old.id}/delete`, { rev: old.rev })).status, 200);
  // Senza dati non prenota: prima li compila, poi legge l'avviso e conferma. La pagina già aperta se ne accorge.
  const seen = await ivo('/api/play'); assert.equal(seen.need, true); assert.equal(seen.share, false); assert.equal((await plays(ivo, 600)).need, true);
  const { me } = await ivo('/api/play/me'); assert.deepEqual([me.own, me.surname, me.email], [true, '', 'ivo.soli@example.com']);
  for (const k of ['surname', 'name', 'sex', 'birth', 'place', 'phone', 'address', 'cap', 'city', 'prov']) assert.equal((await ivo('/api/play/me', { ...f, [k]: '' })).status, 400, k);
  const s = await ivo('/api/play/me', { ...f, email: 'altri@example.com', cf: 'RSSMRA80A01H501U' });
  assert.equal(s.me.email, 'ivo.soli@example.com'); assert.equal(s.me.cf, CF.compute({ ...f, code: 'A794' })); assert.equal((await ivo('/api/play/me')).me.address, 'Via Po 3');
  assert.equal((await ivo('/api/me')).user.name, 'Ivo Soli');
  const then = await ivo('/api/play?v=' + seen.v); assert.equal(then.need, false); assert.equal(then.share, true); assert.equal((await plays(ivo, 600, { share: false })).status, 409);
  assert.equal((await desk('/api/people/search', { q: 'soli ivo' })).total, 0); // al circolo passano prenotando
  assert.ok((await desk('/api/users')).users.some(x => x.id === u.user.id)); // l'accesso, che vedeva già, resta visibile
  const r = await plays(ivo, 600); assert.equal(r.status, 200);
  assert.equal((await desk('/api/people/' + r.b.person)).person.email, 'ivo.soli@example.com');

  // Con un nome utente al posto dell'email nessuna scheda già presente si collega da sola, nemmeno una senza email.
  const shade = await add({ surname: 'Ombra', phone: '349 7770002' });
  const v = await desk('/api/users', { login: 'ombra', name: 'Ivo', role: 'giocatore' }), o = await enter('ombra', v.temp, 'password-ombra');
  assert.equal((await o('/api/play/me', { ...f, surname: 'Ombra', phone: '349 7770002' })).status, 200);
  const mine = await plays(o, 660); assert.equal(mine.status, 200); assert.notEqual(mine.b.person, shade.id);
});

test('i dati di una persona si salvano sempre nella stessa forma, da qualsiasi finestra arrivino', async () => {
  for (const [a, b] of [['DE LUCA', 'De Luca'], ['d’angelo', "D'Angelo"], [' anna   MARIA ', 'Anna Maria'], ['ROSSI-bianchi', 'Rossi-Bianchi'], ['àngela', 'Àngela'], ["NICOLO'", "Nicolo'"]]) assert.equal(CF.properName(a), b);
  for (const [a, b] of [['+39 333 123 4567', '3331234567'], ['0039 030/12-34.56', '030123456'], ['0041 79 123 45 67', '+41791234567'], ['39 333 1112223', '393331112223'], ['', '']]) assert.equal(CF.tel(a), b);
  const add = o => desk('/api/people', { surname: 'x', name: 'y', phone: '333 000 0000', ...o });
  let { person: p } = await add({ surname: 'DE  FORMA', name: "maria d'arco", phone: '+39 335 77 88 990', email: ' Forma@Example.COM ' });
  assert.deepEqual([p.surname, p.name, p.phone, p.email], ['De Forma', "Maria D'Arco", '3357788990', 'forma@example.com']);
  for (const q of ['de forma', '335 7788990', '+39 335 7788990', '0039 3357788990']) assert.equal((await desk('/api/people/search', { q })).people[0]?.id, p.id, q);
  // Una scheda di prima, con il numero scritto con gli spazi: salvandola si sistema, anche nelle prenotazioni da fare.
  const w = R.add(D, 47), { b: [b] } = await desk('/api/bookings', form({ date: w, person: p.id, phone: p.phone }));
  await pool.query(`UPDATE people SET surname = 'DE FORMA', phone = '335 77 88 990' WHERE id = $1`, [p.id]);
  await pool.query(`UPDATE bookings SET phone = '335 7788990' WHERE id = $1`, [b.id]);
  p = (await desk('/api/people/' + p.id, (await desk('/api/people/' + p.id)).person)).person;
  assert.deepEqual([p.surname, p.phone], ['De Forma', '3357788990']);
  const now = (await state(w, w)).b.find(x => x.id === b.id); assert.deepEqual([now.name, now.phone], ["De Forma Maria D'Arco", '3357788990']);
  const { user } = await desk('/api/users', { login: 'forma', name: 'maria FORMA', role: 'giocatore', phone: '335 77 88 990' }); assert.deepEqual([user.name, user.phone], ['Maria Forma', '3357788990']);
  const { coach } = await boss('/api/coaches', { surname: 'DELLA FORMA', name: 'ugo', sports: ['padel'] }); assert.deepEqual([coach.surname, coach.name], ['Della Forma', 'Ugo']);
});

test('le schede scritte prima della regola si sistemano tutte insieme, una volta sola', async () => {
  const { person: p } = await desk('/api/people', { surname: 'Vecchia', name: 'Ada', phone: '3391112223', email: 'vecchia@example.com' }), w = R.add(D, 73);
  const made = await desk('/api/bookings', form({ date: w, person: p.id, phone: p.phone })); assert.equal(made.status, 200, JSON.stringify(made)); const [b] = made.b;
  await pool.query(`UPDATE people SET surname = 'VECCHIA', name = 'ada', phone = '+39 339 111 2223', email = 'Vecchia@Example.com' WHERE id = $1`, [p.id]);
  await pool.query(`UPDATE bookings SET name = 'VECCHIA ada', phone = '339 111 2223', pl = jsonb_set(pl, '{0,n}', '"VECCHIA ada"') WHERE id = $1`, [b.id]);
  const count = async () => (await pool.query('SELECT (SELECT count(*) FROM people) AS p, (SELECT count(*) FROM bookings) AS b, (SELECT count(*) FROM users) AS u, (SELECT sum(amount) FROM payments) AS m')).rows[0], was = await count();
  await pool.query('DELETE FROM schema_version WHERE v >= 33'); await migrate(pool);
  const x = (await desk('/api/people/' + p.id)).person; assert.deepEqual([x.surname, x.name, x.phone, x.email], ['Vecchia', 'Ada', '3391112223', 'vecchia@example.com']);
  const now = (await state(w, w)).b.find(y => y.id === b.id); assert.deepEqual([now.name, now.phone, now.pl[0].n], ['Vecchia Ada', '3391112223', 'Vecchia Ada']);
  assert.equal((await desk('/api/people/search', { q: 'vecchia 3391112223' })).people[0].id, p.id); assert.deepEqual(await count(), was);
  const { rev } = x; await migrate(pool); assert.equal((await desk('/api/people/' + p.id)).person.rev, rev);
});

test('schede doppie: si uniscono quelle di due frequentatori, senza perdere nulla', async () => {
  const neu = async o => (await desk('/api/people', { surname: 'Doppione', name: 'Gino', phone: '333 111 2222', ...o })).person, card = async id => (await desk('/api/people/' + id)).person;
  const cf = CF.compute({ surname: 'Doppione', name: 'Luigi', sex: 'M', birth: '1980-01-01', code: 'A794' });
  const a = await neu({ address: 'Via Vecchia 1' }), b = await neu({ name: 'Luigi', phone: '333 444 5555', email: 'luigi@example.com', cf, address: 'Via Nuova 2', city: 'Bergamo' }), z = await neu({ surname: 'Terzo' });
  const book = async o => { const r = await desk('/api/bookings', form(o)); assert.equal(r.status, 200, r.error); return r.b?.[0] ?? r.b; };
  const old = await book({ person: b.id, name: 'x', start: 1200, date: R.add(D, 1), dates: [R.add(D, 1)] }), next = await book({ person: b.id, name: 'x', start: 1290, date: R.add(D, 1), dates: [R.add(D, 1)] }), seat = await book({ person: z.id, name: 'x', court: 'p2', start: 1200, date: R.add(D, 1), dates: [R.add(D, 1)] });
  await pool.query('UPDATE bookings SET date = $2 WHERE id = $1', [old.id, R.add(R.today(), -30)]); // già giocata
  await pool.query(`UPDATE bookings SET pl = jsonb_set(pl, '{1}', $2) WHERE id = $1`, [seat.id, JSON.stringify({ n: 'Doppione Luigi', p: b.id, paid: 0 })]);
  await oldTopup(a, 1000); await oldTopup(b, 500);
  const go = (o = {}) => desk(`/api/people/${a.id}/merge`, { rev: a.rev, other: b.id, other_rev: b.rev, take: ['name', 'phone'], ...o });

  // Chi può, e quando no.
  assert.equal((await anna(`/api/people/${a.id}/merge`, { rev: a.rev, other: b.id, other_rev: b.rev, take: [] })).status, 403);
  assert.equal((await desk(`/api/people/${a.id}/compare`, { other: a.id })).status, 400); assert.equal((await go({ take: ['rev'] })).status, 400); assert.equal((await go({ take: null })).status, 400);
  assert.equal((await go({ other_rev: 99 })).status, 409); assert.equal((await go({ other: 999999 })).status, 404);
  const later = R.add(R.today(), 20), { type } = await boss('/api/card-types', { name: 'Prova unione', price: 0, expires: later });
  for (const x of [a, b]) {
    const { rows: [m] } = await pool.query("INSERT INTO memberships (person_id, type_id, name, price, start_date, end_date, user_id) SELECT $1, $2, 'Prova', 0, $3, $3, min(id) FROM users RETURNING id", [x.id, type.id, later]);
    const r = await go(); assert.equal(r.status, 409); assert.match(r.error, /frequentatori/); // anche se vale solo più avanti
    // Una tessera scaduta non lo impedisce, e passa alla scheda che resta.
    await pool.query('UPDATE memberships SET start_date = $2, end_date = $2 WHERE id = $1', [m.id, R.add(R.today(), x === a ? -60 : -400)]);
  }
  await pool.query(`UPDATE bookings SET pl = jsonb_set(pl, '{2}', $2) WHERE id = $1`, [seat.id, JSON.stringify({ n: 'Doppione Gino', p: a.id, paid: 0 })]);
  assert.match((await go()).error, /tutti e due nella prenotazione/);
  await pool.query(`UPDATE bookings SET pl = jsonb_set(pl, '{2}', '{"n":"","paid":0}') WHERE id = $1`, [seat.id]);
  const { rows: [act] } = await pool.query("INSERT INTO activities (name, price, members) VALUES ('Gita doppia', 0, false) RETURNING id");
  for (const x of [a, b]) await pool.query('INSERT INTO enrolments (activity_id, person_id, price, user_id) SELECT $1, $2, 0, min(id) FROM users', [act.id, x.id]);
  assert.match((await go()).error, /Gita doppia/);
  await pool.query("UPDATE enrolments SET st = 'annullata' WHERE person_id = $1", [a.id]);

  const cmp = await desk(`/api/people/${a.id}/compare`, { other: b.id });
  assert.equal(cmp.problem, ''); assert.equal(cmp.together, 0); assert.deepEqual([cmp.a.games, cmp.b.games], [0, 3]); assert.equal(cmp.b.id, b.id);
  const cash = async () => (await pool.query('SELECT count(*) AS n, sum(amount) AS s FROM payments')).rows[0], before = await cash();
  const rs = await Promise.all([go(), go()]); assert.deepEqual(rs.map(r => r.status).sort(), [200, 404], 'due volte insieme: una sola');
  const p = await card(a.id);
  // Scelti: nome e telefono dell'altra. L'indirizzo resta il suo; email e codice fiscale, che non aveva, arrivano.
  assert.deepEqual([p.name, p.phone, p.address, p.city, p.email, p.cf, p.credit, p.card_last], ['Luigi', '3334445555', 'Via Vecchia 1', '', 'luigi@example.com', cf, 1500, null]);
  assert.equal((await desk('/api/people/' + b.id)).status, 404); assert.deepEqual(await cash(), before);
  assert.deepEqual((await desk('/api/people/search', { q: 'doppione luigi' })).people.map(x => x.id), [a.id]);
  const bs = Object.fromEntries((await pool.query('SELECT id, person_id, name, pl FROM bookings WHERE id = ANY ($1)', [[old.id, next.id, seat.id]])).rows.map(x => [x.id, x]));
  assert.equal(bs[old.id].person_id, a.id); assert.equal(bs[next.id].person_id, a.id); assert.equal(bs[seat.id].person_id, z.id); assert.equal(bs[seat.id].pl[1].p, a.id);
  assert.equal((await pool.query('SELECT 1 FROM memberships WHERE person_id = $1', [a.id])).rows.length, 2); assert.equal((await pool.query('SELECT 1 FROM enrolments WHERE person_id = $1', [a.id])).rows.length, 2);
  assert.ok(!JSON.stringify((await pool.query("SELECT * FROM audit WHERE action = 'schede unite' AND booking_id IS NULL")).rows).includes('Doppione'));

  // Ogni tabella che indica una persona va considerata nell'unione: se se ne aggiunge una, qui si vede.
  const refs = (await pool.query("SELECT DISTINCT conrelid::regclass::text AS t FROM pg_constraint WHERE contype = 'f' AND confrelid = 'people'::regclass")).rows.map(x => x.t);
  assert.deepEqual(refs.sort(), [...OWNED, 'bookings', 'users'].sort());
  await pool.query("UPDATE bookings SET st = 'annullata' WHERE id = ANY ($1)", [[old.id, next.id, seat.id]]); await pool.query('DELETE FROM enrolments WHERE activity_id = $1', [act.id]); await pool.query('DELETE FROM activities WHERE id = $1', [act.id]);
});

test('sezione di TheClub: accesso, abbonamento, dati del circolo e persone registrate', async t => {
  await apart(t);
  const ok = async (c, ...a) => { const r = await c(...a); assert.equal(r.status, 200, JSON.stringify(r)); return r; };
  // Un accesso che c'è già non prende i poteri, e una password corta non basta.
  await pool.query('UPDATE users SET super = false');
  await firstSuper(pool, 'capo', 'provvisoria-9'); await firstSuper(pool, 'admin', 'corta'); await firstSuper(pool, 'admin', undefined);
  assert.equal((await pool.query('SELECT 1 FROM users WHERE super')).rows.length, 0);
  await firstSuper(pool, 'Admin', 'provvisoria-9'); await firstSuper(pool, 'admin2', 'provvisoria-9');
  assert.deepEqual((await pool.query('SELECT login, must_change FROM users WHERE super')).rows, [{ login: 'admin', must_change: true }]);
  const top = await enter('admin', 'provvisoria-9', 'password-di-theclub');

  // Gli altri non entrano, né nei dati né nella pagina.
  const [{ id }] = (await ok(top, '/api/theclub/clubs')).clubs, sub = `/api/theclub/clubs/${id}/subscription`;
  for (const c of [boss, desk, anna]) {
    for (const [p, b] of [['/api/theclub/clubs'], ['/api/theclub/clubs/' + id], [sub, { start: '', end: '' }], ['/api/theclub/people/search', { q: '' }], ['/api/theclub/people/1']]) assert.equal((await c(p, b)).status, 403, p);
  }
  assert.equal((await client()('/api/theclub/clubs')).status, 401);
  const page = async (c, p) => { const r = await fetch(base + p, { headers: { cookie: c?.cookie() ?? '' }, redirect: 'manual' }); return r.status === 302 ? r.headers.get('location') : /src="\/(\w+)\.js"/.exec(await r.text())[1]; };
  assert.equal(await page(top, '/'), 'theclub'); assert.equal(await page(top, '/circolo'), 'app');
  assert.equal(await page(boss, '/'), 'app'); assert.equal(await page(null, '/'), 'accesso');
  for (const c of [boss, anna, null]) assert.equal(await page(c, '/circolo'), '/');

  // Abbonamento.
  for (const b of [{ start: '2027-01-01', end: '2027-01-01' }, { start: '2027-02-30', end: '' }, { start: 5, end: '' }]) assert.equal((await top(sub, b)).status, 400, JSON.stringify(b));
  assert.equal((await top('/api/theclub/clubs/999/subscription', { start: '', end: '' })).status, 404);
  const { club } = await ok(top, sub, { start: '2027-01-01', end: '2027-12-31' }); assert.deepEqual([club.start, club.end], ['2027-01-01', '2027-12-31']);
  const st = now => R.subState(club, now)[0];
  assert.deepEqual(['2026-12-31', '2027-01-01', '2027-11-30', '2027-12-01', '2027-12-31', '2028-01-01'].map(st), ['prima', 'attivo', 'attivo', 'quasi', 'quasi', 'scaduto']);
  // Il gestore legge le stesse date in Licenza; segreteria e giocatori no.
  assert.deepEqual((await ok(boss, '/api/license')).license, { start: '2027-01-01', end: '2027-12-31' });
  for (const c of [desk, anna]) assert.equal((await c('/api/license')).status, 403);
  assert.equal((await ok(top, sub, { start: '', end: '' })).club.start, null);
  const full = await ok(top, '/api/theclub/clubs/' + id);
  assert.deepEqual(full.companies.map(c => c.id), ['fiscale', 'soci']); assert.ok(full.staff.some(u => u.login === 'capo')); assert.ok(!full.staff.some(u => u.login === 'admin' || 'pass' in u));
  assert.equal('doc' in full.club, false);

  // Persone: chi si registra non è in nessun circolo; alla prima prenotazione i dati passano, e resta scritto quando.
  const f = { surname: 'Zanetti', name: 'Ivo', sex: 'M', birth: '1988-04-12', place: { code: 'A794', label: 'Bergamo (BG)' }, phone: '333 7654321', address: 'Via Roma 1', cap: '24100', city: 'Bergamo', prov: 'BG', email: 'ivo.zanetti@example.com', password: 'password-di-ivo' };
  const ivo = client(); await ok(signUp, ivo, f);
  const find = async q => (await ok(top, '/api/theclub/people/search', { q })).people, get = async pid => ok(top, '/api/theclub/people/' + pid);
  let [p, ...rest] = await find('zanetti ivo'); assert.equal(rest.length, 0); assert.deepEqual(p.clubs, []);
  for (const q of ['ivo.zanetti@example', '3337654321', 'Zanetti']) assert.deepEqual((await find(q)).map(x => x.id), [p.id], q);
  let one = await get(p.id); assert.equal(one.person.data.cf.length, 16); assert.equal(one.total, 0); assert.ok(!('pass' in one.person));
  const made = await ok(plays, ivo, 540, { date: R.add(R.today(), 12) });
  one = await get(p.id); assert.deepEqual(one.person.clubs.map(c => [c.id, c.st, !!c.at]), [[id, 'passati', true]]);
  assert.deepEqual(one.bookings.map(b => [b.id, b.by, b.st]), [[made.b.id, 'online', 'ok']]);
  // Anche quelle fatte dalla segreteria a suo nome, e quelle in cui gioca con altri, senza dire con chi.
  const { person } = (await pool.query('SELECT person_id AS person FROM users WHERE id = $1', [p.id])).rows[0];
  await ok(desk, '/api/bookings', form({ date: R.add(D, 90), person, name: 'Zanetti Ivo' }));
  const { b: [other] } = await ok(desk, '/api/bookings', form({ date: R.add(D, 91), name: 'Segreto' })); await ok(desk, `/api/bookings/${other.id}/player`, { rev: other.rev, i: 1, person });
  one = await get(p.id); assert.deepEqual(one.bookings.map(b => b.by), ['altri', 'circolo', 'online']); assert.doesNotMatch(JSON.stringify(one), /Segreto/);
  // Tolta la scheda, resta scritto che i dati erano passati.
  const { rev } = (await pool.query('SELECT rev FROM people WHERE id = $1', [person])).rows[0]; await ok(desk, `/api/people/${person}/delete`, { rev });
  one = (await get(p.id)).person; assert.equal(one.clubs[0].st, 'tolta');
  // I dati della registrazione restano a TheClub: prenotando di nuovo si rilegge l'avviso, senza riscriverli.
  assert.equal(one.data.address, 'Via Roma 1'); assert.equal(one.data.cf.length, 16); assert.deepEqual((await find('zanetti')).map(x => x.id), [p.id]);
  const now = await ok(ivo, '/api/play'); assert.equal(now.need, false); assert.equal(now.share, true);
  assert.ok((await ok(desk, '/api/users')).users.some(u => u.id === p.id), 'il circolo vede ancora l’accesso');
  assert.equal((await plays(ivo, 600, { date: R.add(R.today(), 12), share: undefined })).status, 409);
  const again = (await ok(plays, ivo, 600, { date: R.add(R.today(), 12) })).b.person; assert.notEqual(again, person);
  assert.equal((await ok(desk, '/api/people/' + again)).person.address, 'Via Roma 1'); assert.equal((await get(p.id)).person.clubs[0].st, 'passati');
  // Ciò che cambia lui vale anche per la copia; ciò che corregge il circolo resta al circolo.
  const { me } = await ok(ivo, '/api/play/me'); await ok(ivo, '/api/play/me', { ...me, address: 'Via Nuova 2' });
  const card = (await ok(desk, '/api/people/' + again)).person; await ok(desk, '/api/people/' + again, { ...card, city: 'Milano' });
  one = (await get(p.id)).person.data; assert.equal(one.address, 'Via Nuova 2'); assert.equal(one.city, 'Bergamo');
  // Scollegando l'accesso i dati tornano da condividere, come eliminando la scheda.
  const { user } = await ok(desk, '/api/users/' + p.id, { name: 'Ivo Zanetti', phone: '3337654321', role: 'giocatore', person: null, active: true }); assert.equal(user.person, null);
  assert.equal((await ok(ivo, '/api/play')).need, false);
  await ok(desk, '/api/users/' + p.id, { name: 'Ivo Zanetti', phone: '3337654321', role: 'giocatore', person: again, active: true }); await ok(plays, ivo, 660, { date: R.add(R.today(), 12) });

  // Aggiornamento: a chi si era registrato la copia si rifà dalla scheda, non a chi ha un accesso creato dalla segreteria.
  const { person: solo } = await ok(desk, '/api/people', { surname: 'Creato', name: 'Dalcircolo', phone: '3331234567' });
  const { user: his } = await ok(desk, '/api/users', { login: 'creato@example.com', name: 'Dalcircolo Creato', role: 'giocatore', person: solo.id });
  await pool.query('UPDATE users SET data = NULL'); await pool.query('DELETE FROM schema_version WHERE v >= 38'); await migrate(pool);
  const copy = async uid => (await pool.query('SELECT data FROM users WHERE id = $1', [uid])).rows[0].data;
  assert.equal((await copy(p.id)).address, 'Via Nuova 2'); assert.equal((await copy(p.id)).birth, '1988-04-12'); assert.equal(await copy(his.id), null);
  // Il personale non è tra le persone registrate.
  const capo = (await pool.query("SELECT id FROM users WHERE login = 'capo'")).rows[0].id; assert.equal((await top('/api/theclub/people/' + capo)).status, 404);
});

test('app per telefono: sessione senza cookie, più lunga, e solo per i giocatori', async () => {
  const app = (path, body, token, extra) => fetch(base + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-app': '1', 'x-client': 'app', ...token && { authorization: 'Bearer ' + token }, ...extra } })
    .then(async r => ({ status: r.status, set: r.headers.get('set-cookie'), ...await r.json() }));
  const days = async () => +(await pool.query("SELECT max(extract(epoch FROM expires_at - now()) / 86400) AS d FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.login = 'anna'")).rows[0].d;
  const web = client(); assert.equal((await web('/api/login', { login: 'anna', password: 'password-anna' })).token, undefined, 'il sito non riceve il codice nella risposta');
  assert.ok(await days() < 15);
  const r = await app('/api/login', { login: 'anna', password: 'password-anna' });
  assert.equal(r.status, 200); assert.equal(r.set, null); assert.match(r.token, /^[\w-]{20,}$/); assert.equal(r.user.role, 'giocatore'); assert.ok(await days() > 89);
  // Ogni apertura fa ripartire i 90 giorni, solo dall'app.
  await pool.query("UPDATE sessions SET expires_at = now() + interval '3 days' WHERE user_id = $1", [r.user.id]);
  assert.equal((await web('/api/me')).user.login, 'anna'); assert.ok(await days() < 4);
  assert.equal((await app('/api/me', null, r.token)).user.login, 'anna'); assert.ok(await days() > 89);
  assert.equal((await app('/api/play', null, r.token)).status, 200);
  // Il cookie non vale per l'app, il codice dell'app non vale senza la sua intestazione.
  assert.equal((await app('/api/play', null, null, { cookie: web.cookie() })).status, 401);
  assert.equal((await app('/api/play', null, r.token, { 'x-client': 'altro' })).status, 401);
  assert.equal((await app('/api/play', null, 'inventato')).status, 401);
  // Gestore e segreteria usano il sito: niente sessione, e quella del sito non passa dall'app.
  const open = async () => +(await pool.query('SELECT count(*) AS n FROM sessions')).rows[0].n, n = await open();
  const no = await app('/api/login', { login: 'segreteria', password: 'password-segreteria' });
  assert.equal(no.status, 403); assert.equal(no.token, undefined); assert.equal(await open(), n);
  assert.equal((await app('/api/state?from=' + D + '&to=' + D, null, desk.cookie().slice(4))).status, 403);
  // La nuova password apre un'altra sessione e chiude quella vecchia; uscendo si chiude anche questa.
  const next = await app('/api/password', { current: 'password-anna', next: 'password-anna-2' }, r.token);
  assert.equal(next.status, 200); assert.ok(next.token); assert.equal((await app('/api/me', null, r.token)).user, null);
  assert.equal((await app('/api/logout', {}, next.token)).status, 200); assert.equal((await app('/api/me', null, next.token)).user, null);
});
