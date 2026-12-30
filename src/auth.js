import { scrypt, randomBytes, timingSafeEqual, createHash, randomInt } from 'node:crypto';
import { promisify } from 'node:util';

const run = promisify(scrypt), OPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DAYS = 14, APP_DAYS = 90;

export async function hash(password) {
  const salt = randomBytes(16);
  return salt.toString('hex') + ':' + (await run(password, salt, 32, OPT)).toString('hex');
}
const DUMMY = await hash(randomBytes(12).toString('hex'));
/** Con un utente inesistente impiega lo stesso tempo, per non rivelare quali nomi esistono. */
export async function verify(password, stored) {
  const [salt, key] = (stored || DUMMY).split(':');
  const ok = timingSafeEqual(await run(password, Buffer.from(salt, 'hex'), 32, OPT), Buffer.from(key, 'hex'));
  return ok && !!stored;
}
const ABC = 'abcdefghjkmnpqrstuvwxyz23456789';
/** Password provvisoria facile da dettare: niente caratteri che si confondono. */
export const tempPassword = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => ABC[randomInt(ABC.length)]).join('')).join('-');

const sha = t => createHash('sha256').update(t).digest('hex');
export async function openSession(db, userId) {
  const token = randomBytes(32).toString('base64url');
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
  await db.query(`INSERT INTO sessions VALUES ($1, $2, now() + interval '${DAYS} days')`, [sha(token), userId]);
  return token;
}
export async function sessionUser(db, token) {
  if (!token) return null;
  const r = await db.query(`SELECT u.id, u.login, u.name, u.phone, u.role, u.super, u.sports, u.person_id, coalesce(u.profile->>'surname' || ' ' || (u.profile->>'name'), p.surname || ' ' || p.name) AS who, u.profile IS NOT NULL AS fresh, u.must_change
    FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN people p ON p.id = u.person_id WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [sha(token)]);
  return r.rows[0] || null;
}
/** Nell'app dei giocatori l'accesso dura di più, e riparte da capo ogni volta che si apre. */
export const keepSession = (db, token) => db.query(`UPDATE sessions SET expires_at = now() + interval '${APP_DAYS} days' WHERE token_hash = $1`, [sha(token)]);
export const closeSession = (db, token) => db.query('DELETE FROM sessions WHERE token_hash = $1', [sha(token)]);
export const cookie = (token, secure) => `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? DAYS * 86400 : 0}${secure ? '; Secure' : ''}`;

/** Limita i tentativi di accesso falliti negli ultimi 15 minuti. */
export function limiter(windowMs = 15 * 60e3) {
  const m = new Map();
  const recent = k => (m.get(k) || []).filter(t => t > Date.now() - windowMs);
  return {
    full: (k, max) => recent(k).length >= max,
    add(k) { if (m.size > 5000) for (const x of m.keys()) if (!recent(x).length) m.delete(x); m.set(k, [...recent(k), Date.now()]); },
    clear: k => m.delete(k),
  };
}
