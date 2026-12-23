// Rigenera src/luoghi.json, l'elenco di comuni italiani (anche soppressi) e Stati esteri con il codice usato nel codice fiscale.
// Fonte: dati di python-codicefiscale (licenza MIT), ricavati dagli archivi pubblici di comuni e Stati.
//   pip download python-codicefiscale --no-deps -d /tmp/cf && unzip /tmp/cf/*.whl -d /tmp/cf
//   node tools/luoghi.mjs /tmp/cf/codicefiscale/data
// Ogni voce: [nome, provincia, codice, periodi, altri nomi]. Periodi: [dal, al], con "" se non è finito. Provincia "EE" = Stato estero.
import { readFileSync, writeFileSync } from 'node:fs';
import { words } from '../public/cf.js';

const dir = process.argv[2], load = f => JSON.parse(readFileSync(`${dir}/${f}.json`, 'utf8'));
const small = s => s.replace(/ (Di|Del|Della|Dello|Dei|Degli|Delle|Da|Dal|Dalla|In|Al|Alla|Alle|Ai|Sul|Sulla|Con|E|Ed|A|Nel|Nella|Per|Tra|Fra)(?= )/g, x => x.toLowerCase())
  .replace(/ (Dell|Nell|All|Sull|D)'(?=\S)/g, x => x.toLowerCase());
const fix = { "Peru'": 'Perù', "Stato Citta' Del Vaticano": 'Città del Vaticano', "Sao Tome' E Principe": 'São Tomé e Principe' };
// Nomi di uso comune che la fonte non riporta.
const ALSO = { Z210: 'Cina', Z114: 'Inghilterra Gran Bretagna Scozia Galles', Z126: 'Olanda', Z404: 'USA America', Z154: 'Russia', Z156: 'Cechia', Z139: 'Belarus', Z140: 'Moldavia', Z347: 'Sudafrica' };
const next = k => { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const all = new Map();
const rows = [...load('municipalities'), ...load('municipalities-patch'), ...load('deleted-countries'), ...load('countries'), ...load('countries-patch')]
  .filter(x => /^[A-Z]\d{3}$/.test(x.code) && (!x.date_deleted || x.date_deleted >= '1900'))
  .sort((a, b) => a.date_created.localeCompare(b.date_created));
for (const x of rows) {
  const name = small(fix[x.name] ?? x.name), from = x.date_created.slice(0, 10), to = x.date_deleted.slice(0, 10), key = x.code + name;
  const e = all.get(key) ?? { name, code: x.code, alt: new Set(), t: [] };
  all.set(key, e);
  e.prov = x.province;
  for (const s of [x.name_alt, ...x.name_slugs, ALSO[x.code] ?? '']) for (const w of words(s)) if (!words(name).includes(w)) e.alt.add(w);
  // Un cambio di provincia o di confini apre un nuovo periodo nella fonte, ma il codice resta lo stesso: qui si uniscono.
  const last = e.t.at(-1);
  if (last && (last[1] === '' || from <= next(last[1]))) last[1] = last[1] && to && (to > last[1] ? to : last[1]);
  else e.t.push([from, to]);
}
const out = [...all.values()].sort((a, b) => a.name.localeCompare(b.name, 'it') || a.code.localeCompare(b.code))
  .map(e => [e.name, e.prov, e.code, e.t, [...e.alt].join(' ')]);
writeFileSync(new URL('../src/luoghi.json', import.meta.url), '[\n' + out.map(x => JSON.stringify(x)).join(',\n') + '\n]\n');
console.log(out.length, 'luoghi');
