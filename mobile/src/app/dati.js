import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as R from '../../../public/rules.js';
import * as CF from '../../../public/cf.js';
import { post } from '../lib/api';
import { useData } from '../lib/data';
import { useGet } from '../lib/useget';
import { itDate } from '../lib/text';
import { Bar, Btn, C, Choice, Err, Field, st, T, Wait } from '../lib/ui';

export default function Dati() {
  const { from = 'Profilo' } = useLocalSearchParams(), { data, error, load } = useGet('/api/play/me');
  return <><Bar back={from} />{data ? <Modulo me={data.me} /> : <Wait error={error} retry={load} />}</>;
}

const ADDRESS = [['address', 'Via e numero civico', { maxLength: 120, autoCapitalize: 'words', autoComplete: 'street-address' }], ['cap', 'CAP', { maxLength: 12, autoComplete: 'postal-code' }],
  ['city', 'Comune', { maxLength: 80, autoCapitalize: 'words' }], ['prov', 'Provincia (EE per l’estero)', { maxLength: 2, autoCapitalize: 'characters' }], ['phone', 'Telefono', { maxLength: 25, keyboardType: 'phone-pad', autoComplete: 'tel' }]];
/** Le barre della data si aggiungono da sole dopo giorno e mese. */
const slashes = s => { const n = s.replace(/\D/g, '').slice(0, 8); return [n.slice(0, 2), n.slice(2, 4), n.slice(4)].filter(Boolean).join('/'); };
const isoDate = s => /^\d\d\/\d\d\/\d{4}$/.test(s) ? s.split('/').reverse().join('-') : '';

/**
 * me.own = dati che stanno solo in TheClub: li cambia tutti lui, tranne l'email, che è il nome utente.
 * Chi è già in anagrafica al circolo cambia telefono e indirizzo; il resto lo corregge la segreteria. Sono le regole del sito.
 */
function Modulo({ me }) {
  const { saveMe } = useData(), { bottom } = useSafeAreaInsets(), [p, setP] = useState(me), [birth, setBirth] = useState(me.birth ? itDate(me.birth) : ''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const set = (k, v) => setP(o => ({ ...o, [k]: v })), own = !!me.own, iso = isoDate(birth), good = CF.isBirth(iso, R.today());
  const now = { ...p, birth: good ? iso : '' }, gone = own && good && p.place?.t.length && !CF.existed(p.place.t, iso), cf = own ? CF.compute({ ...now, code: p.place?.code }) : me.cf;
  const query = useRef(me.place?.label ?? '');
  const save = async () => {
    setErr('');
    let place = p.place;
    if (own) {
      if (birth && !good) return setErr('La data di nascita non è valida: scrivi giorno, mese e anno, per esempio 05/05/1990.');
      setBusy(true);
      // Chi scrive il nome intero e passa oltre non deve anche sceglierlo, se è uno solo.
      if (!place && query.current.trim()) {
        const ones = await post('/api/register/places', { q: query.current, birth: now.birth }).then(r => r.places.filter(x => x.exact), () => []);
        if (ones.length !== 1) { setBusy(false); return setErr('Scegli il luogo di nascita dall’elenco.'); }
        place = ones[0]; set('place', place);
      }
      const miss = [...p.sex ? [] : ['sesso'], ...R.missingData({ ...now, place, cf: 'x' }).map(x => x[1])];
      if (miss.length) { setBusy(false); return setErr(`${miss.length > 1 ? 'Mancano' : 'Manca'}: ${miss.join(', ')}.`); }
    }
    setBusy(true);
    try { await saveMe(own ? { ...now, place, cf: '' } : { ...p, rev: me.rev }); router.back(); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={st.page}><T h s={26} w={700}>I miei dati</T>
    {own ? <><T c={C.mut}>Sono tutti obbligatori. Li conserva TheClub: un circolo li riceve quando prenoti lì per la prima volta.</T>
      <Field label="Nome" value={p.name} onChangeText={v => set('name', v)} maxLength={60} autoCapitalize="words" autoComplete="given-name" />
      <Field label="Cognome" value={p.surname} onChangeText={v => set('surname', v)} maxLength={60} autoCapitalize="words" autoComplete="family-name" />
      <Choice label="Sesso" items={[['F', 'Femmina'], ['M', 'Maschio']]} value={p.sex} onPick={v => set('sex', v)} />
      <Field label="Data di nascita" value={birth} onChangeText={v => setBirth(slashes(v))} placeholder="gg/mm/aaaa" keyboardType="number-pad" />
      <Luogo place={p.place} birth={now.birth} onPick={x => set('place', x)} onText={q => { query.current = q; }} />
      <View><T s={15} w={600}>Codice fiscale</T><T s={18} w={500} selectable>{cf || '—'}</T><T s={14} c={gone ? C.err : C.mut}>{gone ? `${p.place.label} non esisteva come comune in quella data: cerca il comune di allora.` : cf ? 'Calcolato dai dati.' : 'Si calcola da solo.'}</T></View></>
      : <><T c={C.mut}>Puoi cambiare telefono e indirizzo. Per correggere gli altri dati rivolgiti alla segreteria del circolo.</T>
        {[['Nome', [me.name, me.surname].filter(Boolean).join(' ')], ['Nascita', [me.birth && itDate(me.birth), me.birth_place].filter(Boolean).join(', ')], ['Codice fiscale', me.cf], ['Email', me.email]].filter(r => r[1]).map(([l, v]) => <View key={l}><T s={15} c={C.mut}>{l}</T><T s={18} w={500} selectable>{v}</T></View>)}</>}
    {ADDRESS.map(([k, l, a]) => <Field key={k} label={l} value={p[k]} onChangeText={v => set(k, k === 'prov' ? v.toUpperCase() : v)} {...a} />)}
    {own && !!me.email && <T c={C.mut}>Email: {me.email}. È il tuo nome utente e non si cambia da qui.</T>}
  </ScrollView><View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: bottom + 12, gap: 10, borderTopWidth: 1, borderTopColor: C.line }}><Err>{err}</Err><Btn label="Salva" busy={busy} onPress={save} /></View></KeyboardAvoidingView>;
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
