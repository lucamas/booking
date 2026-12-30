import { useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useData } from '../lib/data';
import { useGet } from '../lib/useget';
import { itDate } from '../lib/text';
import { Address, usePerson } from '../lib/person';
import { Bar, C, FormPage, T, Wait } from '../lib/ui';

export default function Dati() {
  const { from = 'Profilo' } = useLocalSearchParams(), { data, error, load } = useGet('/api/play/me');
  return <><Bar back={from} />{data ? <Modulo me={data.me} /> : <Wait error={error} retry={load} />}</>;
}

/**
 * me.own = dati che stanno solo in TheClub: li cambia tutti lui, tranne l'email, che è il nome utente.
 * Chi è già in anagrafica al circolo cambia telefono e indirizzo; il resto lo corregge la segreteria. Sono le regole del sito.
 */
function Modulo({ me }) {
  const { saveMe } = useData(), { p, set, who, read } = usePerson(me), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const save = async () => { setBusy(true); setErr(''); try { await saveMe(me.own ? await read() : p); router.back(); } catch (e) { setErr(e.message); setBusy(false); } };
  return <FormPage title="I miei dati" err={err} busy={busy} label="Salva" onSend={save}>
    {me.own ? <><T c={C.mut}>Sono tutti obbligatori. Li conserva TheClub: un circolo li riceve quando prenoti lì per la prima volta.</T>{who}</>
      : <><T c={C.mut}>Puoi cambiare telefono e indirizzo. Per correggere gli altri dati rivolgiti alla segreteria del circolo.</T>
        {[['Nome', [me.name, me.surname].filter(Boolean).join(' ')], ['Nascita', [me.birth && itDate(me.birth), me.birth_place].filter(Boolean).join(', ')], ['Codice fiscale', me.cf], ['Email', me.email]].filter(r => r[1]).map(([l, v]) => <View key={l}><T s={15} c={C.mut}>{l}</T><T s={18} w={500} selectable>{v}</T></View>)}</>}
    <Address p={p} set={set} />
    {me.own && !!me.email && <T c={C.mut}>Email: {me.email}. È il tuo nome utente e non si cambia da qui.</T>}</FormPage>;
}
