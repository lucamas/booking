import { readFileSync } from 'node:fs';
import { words, existed } from '../public/cf.js';

// Elenco creato da tools/luoghi.mjs: comuni, anche soppressi, e Stati esteri.
const PLACES = JSON.parse(readFileSync(new URL('./luoghi.json', import.meta.url), 'utf8')).map(([name, prov, code, t, alt]) =>
  ({ label: `${name} (${prov === 'EE' ? 'estero' : prov})`, code, t, key: words(name).join(' '), w: [...words(name), ...words(alt), ...(prov === 'EE' ? [] : [prov])] }));
const out = ({ label, code, t }) => ({ label, code, t });
const byKey = new Map(PLACES.map(p => [p.code + p.label, p]));

export const getPlace = (code, label) => { const p = byKey.get(String(code) + String(label)); return p && out(p); };

/** Luoghi il cui nome contiene tutte le parole scritte, prima quelli che esistevano alla data di nascita. */
export function findPlaces(q, birth, max = 8) {
  const ws = words(q), key = ws.join(' ');
  if (key.length < 2) return [];
  const rank = p => (p.key === key ? 0 : 4) + (birth ? !existed(p.t, birth) : !!p.t.at(-1)[1]) * 2 + !p.key.startsWith(key);
  return PLACES.filter(p => ws.every(w => p.w.some(x => x.startsWith(w)))).map(p => [rank(p), p])
    .sort((a, b) => a[0] - b[0] || a[1].key.length - b[1].key.length || (a[1].label < b[1].label ? -1 : 1)).slice(0, max).map(([r, p]) => ({ ...out(p), exact: r < 2 }));
}
