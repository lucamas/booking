import Constants from 'expo-constants';
import { Platform } from 'react-native';
import * as Secure from 'expo-secure-store';

// EXPO_PUBLIC_API serve solo per le prove, con un TheClub che gira altrove.
export const SITE = Constants.expoConfig.extra.api;
const API = process.env.EXPO_PUBLIC_API ?? SITE;

// Il codice della sessione sta nel portachiavi del telefono. Nel browser, usato solo per le prove, il portachiavi non c'è.
const web = Platform.OS === 'web';
export const store = {
  get: k => web ? Promise.resolve(localStorage.getItem(k)) : Secure.getItemAsync(k),
  set: (k, v) => web ? Promise.resolve(localStorage.setItem(k, v)) : Secure.setItemAsync(k, v),
  del: k => web ? Promise.resolve(localStorage.removeItem(k)) : Secure.deleteItemAsync(k),
};

let token = null, lost = () => {};
/** fn si chiama quando il server non riconosce più la sessione. */
export const onLost = fn => { lost = fn; };
export async function restore() { token = await store.get('sid').catch(() => null); return !!token; }
export async function forget() { token = null; await store.del('sid').catch(() => {}); }
const headers = () => ({ 'X-App': '1', 'X-Client': 'app', ...token && { Authorization: 'Bearer ' + token } });
/** Foto del circolo: si legge solo dopo l'accesso. v cambia quando cambia l'immagine. */
export const photo = v => ({ uri: `${API}/api/photo?v=${v}`, headers: headers() });

async function call(path, body) {
  const sent = token, stop = new AbortController(), timer = setTimeout(() => stop.abort(), 70000); // il server di prova impiega fino a un minuto a ripartire
  let r;
  try {
    r = await fetch(API + path, { method: body ? 'POST' : 'GET', signal: stop.signal, credentials: 'omit', headers: { ...headers(), ...body && { 'Content-Type': 'application/json' } }, body: body && JSON.stringify(body) });
  } catch { throw new Error('Connessione assente. Controlla e riprova.'); } finally { clearTimeout(timer); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && sent && sent === token) { await forget(); lost(); }
    throw Object.assign(new Error(d.error || 'Errore del server. Riprova tra poco.'), { status: r.status, ask: d.ask });
  }
  if (d.token) { token = d.token; await store.set('sid', token); }
  return d;
}
export const get = path => call(path);
export const post = (path, body = {}) => call(path, body);
