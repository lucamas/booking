import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { connect, migrate } from './db.js';
import * as A from './auth.js';
import { mailer } from './mail.js';
import { routes, LOGIN, register, forgot, recover, sendCode, places, Fail } from './api.js';
import { printerUrl } from '../public/rules.js';
import { LOGO_MAX } from '../public/company.js';
import { PHOTO_MAX } from '../public/rules.js';

const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const PUB = new URL('../public/', import.meta.url);
const MIME = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', woff2: 'font/woff2', svg: 'image/svg+xml', png: 'image/png' };
const files = new Map();
for (const dir of ['', 'fonts/']) for (const f of readdirSync(new URL(dir, PUB))) {
  const type = MIME[f.split('.').pop()];
  if (type) files.set('/' + dir + f, { type, body: readFileSync(new URL(dir + f, PUB)) });
}
files.set('/', files.get('/index.html'));
const GATE = files.get('/accesso.html'), THECLUB = files.get('/theclub.html');

const table = Object.entries(routes).map(([k, [roles, fn]]) => {
  const [method, path] = k.split(' ');
  return { method, re: new RegExp('^' + path.replace(':id', '(\\d{1,9})') + '$'), roles, fn };
});

async function readBody(req, max) {
  let n = 0; const parts = [];
  for await (const p of req) { if ((n += p.length) > max) throw new Fail(413, 'Richiesta troppo grande.'); parts.push(p); }
  let q;
  try { q = JSON.parse(Buffer.concat(parts).toString() || '{}'); } catch { throw new Fail(400, 'Richiesta non valida.'); }
  if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Fail(400, 'Richiesta non valida.');
  return q;
}

export function createApp(pool, { secure = false, trustProxy = false, mail = null } = {}) {
  const tries = A.limiter(), day = A.limiter(24 * 60 * 60e3);
  const publicUser = u => ({ name: u.name, login: u.login, role: u.role, super: u.super, must_change: u.must_change, id: u.id });

  const ipOf = req => trustProxy && String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress;
  /** Ciò che si può fare senza accesso ha un limite per indirizzo; dal circolo più persone possono avere lo stesso. */
  const open = (req, what, max) => count(what + ipOf(req), max);
  const count = (k, max) => {
    if (tries.full(k, max)) throw new Fail(429, 'Troppe richieste. Riprova tra un quarto d’ora.');
    tries.add(k);
  };

  async function login(req, q) {
    const name = String(q.login ?? '').trim().toLowerCase().slice(0, 80), pass = String(q.password ?? '').slice(0, 200);
    const ip = ipOf(req);
    const keys = [['a:' + ip + ':' + name, 8], ['i:' + ip, 60], ['l:' + name, 100]];
    if (keys.some(([k, max]) => tries.full(k, max))) throw new Fail(429, 'Troppi tentativi. Riprova tra un quarto d’ora.');
    for (const [k] of keys) tries.add(k); // contati prima della verifica, così le richieste in parallelo non aggirano il limite
    const u = (await pool.query('SELECT * FROM users WHERE login = $1 AND active', [name])).rows[0];
    if (!await A.verify(pass, u?.pass)) throw new Fail(401, 'Nome utente o password non corretti.');
    tries.clear(keys[0][0]);
    return { user: publicUser(u), cookie: await A.openSession(pool, u.id) };
  }

  // L'app per telefono non usa i cookie: riceve il codice della sessione nella risposta e lo rimanda in Authorization.
  const isApp = req => req.headers['x-client'] === 'app';
  const tokenOf = req => (isApp(req) ? /^Bearer ([\w-]+)$/.exec(req.headers.authorization ?? '') : /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie ?? ''))?.[1];
  /** Dall'app entrano solo i giocatori: chi lavora nel circolo usa il sito. */
  async function appApi(req, url) {
    const { cookie, ...out } = await api(req, url);
    if (!cookie) return out;
    if (out.user && (out.user.role !== 'giocatore' || out.user.super)) {
      await A.closeSession(pool, cookie);
      throw new Fail(403, 'L’app è solo per i giocatori. Gestore e segreteria entrano dal sito.');
    }
    await A.keepSession(pool, cookie);
    return { ...out, token: cookie };
  }
  async function api(req, url) {
    const token = tokenOf(req);
    // Una pagina di un altro sito non può inviare questa intestazione a nome dell'utente.
    if (req.method === 'POST' && req.headers['x-app'] !== '1') throw new Fail(403, 'Richiesta non consentita.');
    const q = req.method === 'POST' ? await readBody(req, ({ '/api/companies/logo': LOGO_MAX, '/api/photo': PHOTO_MAX })[url.pathname] * 1.4 || 32768) : Object.fromEntries(url.searchParams);
    const at = req.method + ' ' + url.pathname;
    if (at === 'POST /api/login') return login(req, q);
    if (at === 'POST /api/register/code') { open(req, 'c:', 30); return sendCode(pool, mail, q, login => count('e:' + login, 4)); }
    if (at === 'POST /api/register') { open(req, 'r:', 30); const r = await register(pool, q); return { user: publicUser(r.user), cookie: r.cookie }; }
    if (at === 'POST /api/recover/code') { open(req, 'c:', 30); return forgot(pool, mail, q, login => {
      count('e:' + login, 4);
      // Senza un limite al giorno, a forza di codici se ne potrebbe indovinare uno.
      if (day.full(login, 12)) throw new Fail(429, 'Troppi codici richiesti oggi. Riprova domani.');
      day.add(login);
    }); }
    if (at === 'POST /api/recover') { open(req, 'r:', 30); const { user: u, cookie } = await recover(pool, q); for (const k of ['a:' + ipOf(req) + ':', 'l:']) tries.clear(k + u.login); return { user: publicUser(u), cookie }; }
    if (at === 'POST /api/register/places') { open(req, 'p:', 1000); return places(q); }
    if (at === 'POST /api/logout') { if (token) await A.closeSession(pool, token); return { cookie: '' }; }
    const me = await A.sessionUser(pool, token);
    if (me && isApp(req)) {
      if (me.role !== 'giocatore' || me.super) throw new Fail(403, 'L’app è solo per i giocatori.');
      if (at === 'GET /api/me') await A.keepSession(pool, token);
    }
    if (at === 'GET /api/me') return { user: me && publicUser(me) };
    if (!me) throw new Fail(401, 'Accedi per continuare.');
    if (me.must_change && at !== 'POST /api/password') throw new Fail(403, 'Prima scegli una nuova password.');
    for (const r of table) {
      const m = r.method === req.method && r.re.exec(url.pathname);
      if (!m) continue;
      if (!r.roles.includes(me.role) && !(me.super && r.roles.includes('theclub'))) throw new Fail(403, 'Non hai il permesso per questa operazione.');
      return r.fn({ pool, me, q, id: m[1], token });
    }
    throw new Fail(404, 'Pagina non trovata.');
  }

  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', CSP);
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/healthz') return send(200, { ok: true }); // senza database: i controlli continui dell'hosting lo terrebbero sempre acceso
      if (url.pathname.startsWith('/api/')) {
        const { cookie, ...out } = await (isApp(req) ? appApi : api)(req, url);
        if (out.file) {
          // L'indirizzo contiene la versione: la copia nel browser resta valida finché l'immagine non cambia.
          // Un documento con un nome invece cambia a ogni pagamento: si apre nel browser e non se ne tiene copia.
          const { type, name } = out.file;
          res.writeHead(200, { 'Content-Type': type, ...name ? { 'Cache-Control': 'no-store', 'Content-Disposition': `inline; filename="${name}"` } : { 'Cache-Control': 'private, max-age=31536000, immutable' } });
          return res.end(out.file.body);
        }
        if (cookie !== undefined) res.setHeader('Set-Cookie', A.cookie(cookie, secure));
        return send(200, out);
      }
      // L'indirizzo che avevano i giocatori quando l'accesso era separato.
      if (url.pathname === '/giocatori') { res.writeHead(302, { Location: '/' }); return res.end(); }
      // Chi gestisce TheClub trova la sua sezione in "/", e da lì entra nel gestionale del circolo.
      const inside = url.pathname === '/circolo';
      let f = files.get(inside ? '/' : url.pathname);
      if (!f || !['GET', 'HEAD'].includes(req.method)) return send(404, { error: 'Pagina non trovata.' });
      // Lo stesso indirizzo per tutti: chi non è entrato, o deve ancora scegliere la password, trova l'accesso; gli altri l'app.
      if (url.pathname === '/') { const me = await A.sessionUser(pool, tokenOf(req)); if (!me || me.must_change) f = GATE; else if (me.super) f = THECLUB; }
      if (inside) { const me = await A.sessionUser(pool, tokenOf(req)); if (!me?.super || me.must_change) { res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' }); return res.end(); } }
      let { body } = f;
      if (f === files.get('/')) {
        // La pagina può parlare solo con questo server e con il registratore scritto in Configurazione.
        const url = printerUrl((await pool.query('SELECT data->\'doc\' AS doc FROM config')).rows[0]?.doc ?? {});
        if (url) res.setHeader('Content-Security-Policy', `${CSP}; connect-src 'self' ${url}`);
        body = body.toString().replace('<html', `<html data-printer="${url}"`);
      }
      res.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': f.type === 'font/woff2' ? 'public, max-age=31536000' : url.pathname === '/' || inside ? 'no-store' : 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (e) {
      if (e instanceof Fail) return send(e.status, { error: e.message, ...e.data });
      // Due richieste nello stesso istante: il database ne accetta una sola.
      if (e.constraint === 'users_person') return send(409, { error: 'Questa persona è già collegata a un altro accesso.' });
      if (e.constraint === 'users_person_fk') return send(409, { error: 'La persona scelta non è più in anagrafica.' });
      if (e.constraint === 'articles_name') return send(409, { error: 'C’è già un articolo con questo nome.' });
      if (e.constraint === 'coaches_name') return send(409, { error: 'C’è già un maestro con questo nome.' });
      if (e.constraint === 'course_once') return send(409, { error: 'Questa persona è già iscritta a questo corso in quel periodo.' });
      if (e.constraint === 'coach_busy') return send(409, { error: 'Il maestro ha già un’altra lezione a quell’ora.' });
      if (e.constraint === 'receipts_number') return send(409, { error: 'C’è già uno scontrino con questo numero: ricontrolla.' });
      if (e.constraint === 'one_card') return send(409, { error: 'Questa persona ha già una tessera valida in quel periodo.' });
      if (e.code === '23P01' || e.code === '40P01') return send(409, { error: 'Il campo è stato appena occupato da un’altra prenotazione.' });
      if (e.code === '23505' && e.constraint === 'people_cf') return send(409, { error: 'Esiste già una persona con questo codice fiscale.' });
      console.error(e);
      send(500, { error: 'Errore del server. Riprova tra poco.' });
    }
  });
}

/** Il primo accesso si crea dalle variabili d'ambiente, solo se non esiste ancora nessun utente. */
export async function firstUser(pool, login = 'gestore', pass) {
  if ((await pool.query('SELECT 1 FROM users LIMIT 1')).rows.length) return;
  if (!pass || pass.length < 10) { console.warn('Nessun utente: imposta ADMIN_PASSWORD (almeno 10 caratteri) e riavvia per creare il primo accesso.'); return; }
  await pool.query(`INSERT INTO users (login, name, role, pass) VALUES ($1, 'Gestore', 'gestore', $2) ON CONFLICT DO NOTHING`, [login.toLowerCase(), await A.hash(pass)]);
  console.log(`Creato il primo accesso: ${login.toLowerCase()}`);
}
/** L'accesso di chi gestisce TheClub, dalle variabili d'ambiente, solo se non ce n'è ancora uno attivo. Un accesso che esiste già non prende questi poteri. */
export async function firstSuper(pool, login, pass) {
  if (!login || !pass || (await pool.query('SELECT 1 FROM users WHERE super AND active LIMIT 1')).rows.length) return;
  const name = login.trim().toLowerCase();
  if (!LOGIN.test(name) || pass.length < 10) { console.warn('Accesso di TheClub non creato: controlla THECLUB_LOGIN e usa in THECLUB_PASSWORD almeno 10 caratteri.'); return; }
  const r = await pool.query(`INSERT INTO users (login, name, role, super, pass) VALUES ($1, 'TheClub', 'gestore', true, $2) ON CONFLICT DO NOTHING RETURNING id`, [name, await A.hash(pass)]);
  console.log(r.rows.length ? 'Creato l’accesso di TheClub.' : 'Accesso di TheClub non creato: il nome utente in THECLUB_LOGIN è già usato, scegline un altro.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { DATABASE_URL, PORT = 3000, ADMIN_LOGIN, ADMIN_PASSWORD, THECLUB_LOGIN, THECLUB_PASSWORD, NODE_ENV } = process.env;
  if (!DATABASE_URL) { console.error('Manca DATABASE_URL.'); process.exit(1); }
  const prod = NODE_ENV === 'production', pool = connect(DATABASE_URL);
  const mail = mailer(process.env);
  if (!mail) console.warn('Email non configurate: senza BREVO_API_KEY e MAIL_FROM i giocatori non possono registrarsi da soli.');
  await migrate(pool);
  await firstUser(pool, ADMIN_LOGIN || undefined, ADMIN_PASSWORD);
  await firstSuper(pool, THECLUB_LOGIN, THECLUB_PASSWORD);
  const server = createApp(pool, { secure: prod, trustProxy: prod, mail }).listen(PORT, () => console.log(`In ascolto sulla porta ${PORT}`));
  process.on('SIGTERM', () => server.close(() => pool.end().then(() => process.exit(0))));
}
