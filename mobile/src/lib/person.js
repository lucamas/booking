import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import * as R from '../../../public/rules.js';
import * as CF from '../../../public/cf.js';
import { post } from './api';
import { itDate } from './text';
import { C, Choice, Field, T } from './ui';

/** Telefono e indirizzo: li può cambiare chiunque. */
const ADDRESS = [['address', 'Via e numero civico', { maxLength: 120, autoCapitalize: 'words', autoComplete: 'street-address' }], ['cap', 'CAP', { maxLength: 12, autoComplete: 'postal-code' }],
  ['city', 'Comune', { maxLength: 80, autoCapitalize: 'words' }], ['prov', 'Provincia (EE per l’estero)', { maxLength: 2, autoCapitalize: 'characters' }], ['phone', 'Telefono', { maxLength: 25, keyboardType: 'phone-pad', autoComplete: 'tel' }]];
export const Address = ({ p, set }) => ADDRESS.map(([k, l, a]) => <Field key={k} label={l} value={p[k]} onChangeText={v => set(k, k === 'prov' ? v.toUpperCase() : v)} {...a} />);

/** Le barre della data si aggiungono da sole dopo giorno e mese. */
const slashes = s => { const n = s.replace(/\D/g, '').slice(0, 8); return [n.slice(0, 2), n.slice(2, 4), n.slice(4)].filter(Boolean).join('/'); };
const isoDate = s => /^\d\d\/\d\d\/\d{4}$/.test(s) ? s.split('/').reverse().join('-') : '';

/** Tutti i dati di una persona, per la registrazione e per I miei dati. who = le caselle su chi è; read() li controlla e li restituisce, o lancia un errore con ciò che non va. */
export function usePerson(me) {
  const [p, setP] = useState(me), [birth, setBirth] = useState(me.birth ? itDate(me.birth) : ''), query = useRef(me.place?.label ?? '');
  const set = (k, v) => setP(o => ({ ...o, [k]: v })), iso = isoDate(birth), good = CF.isBirth(iso, R.today()), now = { ...p, birth: good ? iso : '' };
  const cf = CF.compute({ ...now, code: p.place?.code }), gone = good && p.place?.t.length && !CF.existed(p.place.t, iso);
  const read = async () => {
    let { place } = p;
    if (birth && !good) throw new Error('La data di nascita non è valida: scrivi giorno, mese e anno, per esempio 05/05/1990.');
    // Chi scrive il nome intero e passa oltre non deve anche sceglierlo, se è uno solo.
    if (!place && query.current.trim()) {
      const ones = (await post('/api/register/places', { q: query.current, birth: now.birth })).places.filter(x => x.exact);
      if (ones.length !== 1) throw new Error('Scegli il luogo di nascita dall’elenco.');
      place = ones[0]; set('place', place);
    }
    const miss = [...p.sex ? [] : ['sesso'], ...R.missingData({ ...now, place, cf: 'x' }).map(x => x[1])];
    if (miss.length) throw new Error(`${miss.length > 1 ? 'Mancano' : 'Manca'}: ${miss.join(', ')}.`);
    return { ...now, place, cf: '' };
  };
  const who = <>
    <Field label="Nome" value={p.name} onChangeText={v => set('name', v)} maxLength={60} autoCapitalize="words" autoComplete="given-name" />
    <Field label="Cognome" value={p.surname} onChangeText={v => set('surname', v)} maxLength={60} autoCapitalize="words" autoComplete="family-name" />
    <Choice label="Sesso" items={[['F', 'Femmina'], ['M', 'Maschio']]} value={p.sex} onPick={v => set('sex', v)} />
    <Field label="Data di nascita" value={birth} onChangeText={v => setBirth(slashes(v))} placeholder="gg/mm/aaaa" keyboardType="number-pad" />
    <Luogo place={p.place} birth={now.birth} onPick={x => set('place', x)} onText={q => { query.current = q; }} />
    <View><T s={15} w={600}>Codice fiscale</T><T s={18} w={500} selectable>{cf || '—'}</T><T s={14} c={gone ? C.err : C.mut}>{gone ? `${p.place.label} non esisteva come comune in quella data: cerca il comune di allora.` : cf ? 'Calcolato dai dati.' : 'Si calcola da solo.'}</T></View></>;
  return { p, set, who, read };
}

/** Comune o Stato estero di nascita: si scrivono le prime lettere e si sceglie dall'elenco. */
function Luogo({ place, birth, onPick, onText }) {
  const [q, setQ] = useState(place?.label ?? ''), [found, setFound] = useState([]);
  useEffect(() => {
    if (place || q.trim().length < 2) return;
    let live = true;
    const timer = setTimeout(() => post('/api/register/places', { q, birth }).then(r => live && setFound(r.places), () => {}), 250);
    return () => { live = false; clearTimeout(timer); };
  }, [q, birth, place]);
  const shown = place || q.trim().length < 2 ? [] : found, note = t => { const [a, z] = t.at(-1) ?? []; return z ? `fino al ${z.slice(0, 4)}` : birth && a > birth ? `dal ${a.slice(0, 4)}` : ''; };
  return <View><Field label="Comune o Stato estero di nascita" value={place ? place.label : q} placeholder="Scrivi le prime lettere" maxLength={80} autoCapitalize="words" onChangeText={v => { setQ(v); onText(v); if (place) onPick(null); }} />
    {shown.length > 0 && <View style={{ borderWidth: 1, borderColor: C.edge, borderRadius: 12, marginTop: 6, overflow: 'hidden' }}>{shown.map((x, i) => <Pressable key={x.code + x.label} accessibilityRole="button" onPress={() => { setQ(x.label); onText(x.label); onPick({ code: x.code, label: x.label, t: x.t }); }} style={({ pressed }) => ({ minHeight: 48, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTopWidth: i ? 1 : 0, borderTopColor: C.line, backgroundColor: pressed ? C.pan : '#fff' })}><T s={17} style={{ flexShrink: 1 }}>{x.label}</T><T s={14} c={C.mut}>{note(x.t)}</T></Pressable>)}</View>}</View>;
}
