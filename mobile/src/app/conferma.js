import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as R from '../../../public/rules.js';
import { useData } from '../lib/data';
import { SITE } from '../lib/api';
import { eur, list, longDay, perHead } from '../lib/text';
import { Bar, Btn, C, Choice, Court, Err, Note, st, T, Wait } from '../lib/ui';

/** Ciò che cambia il prezzo: fascia serale e luci. */
function rateText(k, cat, { court, sport, t, np }, dur) {
  const lit = R.light(k, court, sport, t, dur), fee = at => R.fee(k, sport, cat, at, dur, np);
  return `Tariffa ${t >= k.sera && fee(t) !== fee(0) ? 'serale ' : ''}${cat}${lit ? `, con ${eur(lit)} in più per le luci` : R.about(k, court).luci === 'si' ? ', luci comprese' : ''}`;
}
export default function Conferma() {
  const p = useLocalSearchParams(), { S, user, book, load, error } = useData(), { bottom } = useSafeAreaInsets();
  const [len, setLen] = useState(null), [where, setWhere] = useState(null), [size, setSize] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [ask, setAsk] = useState('');
  if (!S) return <><Bar back="Orari" /><Wait error={error} retry={() => load().catch(() => {})} /></>;
  const k = S.cfg, { sport, date } = p, t = +p.t, valid = Object.hasOwn(R.SPORTS, sport ?? '') && R.isDate(date) && Number.isInteger(t);
  const can = d => R.freeAt(k, S.b, sport, date, d).find(f => f.t === t), lens = valid ? R.playerDurations(k, sport, date, t).filter(can) : [];
  if (!lens.length) return <><Bar back="Orari" /><View style={st.page}><T h s={26} w={700}>Ora non più disponibile</T><T s={17}>Qualcuno l’ha appena prenotata. Scegli un’altra ora.</T><Err>{err}</Err><Btn label="Torna alle ore libere" onPress={() => router.back()} /></View></>;
  const dur = lens.includes(len) ? len : lens[0], { cs } = can(dur), court = cs.some(c => c.id === where) ? where : cs[0].id, { pl, dbl, n } = R.SPORTS[sport], np = size ?? pl[0], cat = R.catOn(S.mycards, date), price = R.price(k, court, sport, cat, t, dur, np);
  const send = async mine => {
    setBusy(true); setErr('');
    try { const b = await book({ court, sport, date, start: t, dur, np, mine }); router.replace({ pathname: '/fatto', params: { court: b.court, date: b.date, start: b.start, dur: b.dur, price: b.price } }); }
    catch (e) { setBusy(false); if (e.ask) return setAsk(e.message); setAsk(''); setErr(e.message); if (e.status === 409) load().catch(() => {}); }
  };
  if (ask) return <><Bar back="Orari" /><View style={st.page}><T h s={26} w={700}>Hai già una scheda?</T><T s={17}>{ask}</T><Note>Se è la tua, sarà aggiornata con i dati della tua registrazione e la prenotazione sarà confermata.</Note><Btn label="Sì, sono io" busy={busy} onPress={() => send(true)} /><Btn kind="line" label="No, è un’altra persona" disabled={busy} onPress={() => send(false)} /></View></>;
  return <><Bar back="Orari" /><ScrollView contentContainerStyle={[st.page, { gap: 22 }]}>
    <View><T h s={28} w={700}>{n}, {R.hm(t)}-{R.hm(t + dur)}</T><T s={18} style={{ marginTop: 4 }}>{longDay(date)}, {k.name}</T></View>
    {S.share && <Note>È la tua prima prenotazione in questo circolo. Confermando, i dati della tua registrazione (nome, sesso, data e luogo di nascita, codice fiscale, indirizzo, telefono ed email) saranno condivisi con la gestione dell’impianto, <T w={700}>{k.name}</T>. Se ha già una tua scheda, sarà aggiornata con questi dati.</Note>}
    {S.need && <Note>Prima di prenotare servono i tuoi dati. Per ora si compilano una volta sola sul sito, poi torni qui.</Note>}
    <View style={{ gap: 10 }}><T h s={18} w={700}>Scegli il campo</T><View accessibilityRole="radiogroup" style={x.grid}>{cs.map(c => {
      const on = c.id === court, { fondo, cop } = R.about(k, c.id);
      return <View key={c.id} style={{ width: '50%', padding: 5 }}><Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => setWhere(c.id)} style={[x.court, on && { borderColor: '#000', backgroundColor: C.pan }]}><Court sp={c.sp} h={80} /><T s={17} w={700} style={{ marginTop: 6, textAlign: 'center' }}>{c.n}</T>
        {[c.sp[1] && list(c.sp.map(s => R.SPORTS[s].n)), fondo, { si: 'Coperto', no: 'Scoperto' }[cop]].filter(Boolean).map(l => <T key={l} s={14} c={C.mut} style={{ textAlign: 'center' }}>{l}</T>)}</Pressable></View>;
    })}</View></View>
    {dbl && <Choice label="Singolo o doppio" items={pl.map(i => [i, R.formatName(i)])} value={np} onPick={setSize} />}
    {lens.length > 1 && <Choice label="Durata" items={lens.map(d => [d, d + ' min'])} value={dur} onPick={setLen} />}
    <View style={x.tot}><View style={{ flex: 1 }}><T h s={18} w={700}>Totale</T><T c={C.mut}>{rateText(k, cat, { court, sport, t, np }, dur)}</T><T c={C.mut}>Si paga al circolo{np > 1 ? ', ognuno la sua quota' : ''}</T></View><View style={{ alignItems: 'flex-end' }}><T s={36} w={700}>{eur(price)}</T>{np > 1 && <T c={C.mut}>{perHead(price, np)}</T>}</View></View>
    <T c={C.mut}>Prenoti a nome di {S.who || user.name}. {R.isLate(k, { date, start: t }) ? `Mancano meno di ${k.free} ore: dopo la conferma non si può disdire.` : `Disdetta gratuita fino a ${k.free} ore prima.`}</T>
  </ScrollView>
  <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: bottom + 12, gap: 10, borderTopWidth: 1, borderTopColor: C.line }}><Err>{err}</Err>{S.need ? <Btn label="Compila i tuoi dati sul sito" onPress={() => Linking.openURL(SITE)} /> : <Btn label={`Conferma, ${eur(price)}`} busy={busy} onPress={() => send()} />}</View></>;
}
const x = StyleSheet.create({ grid: { flexDirection: 'row', flexWrap: 'wrap', margin: -5 }, court: { flexGrow: 1, alignItems: 'center', padding: 12, borderRadius: 14, borderWidth: 2, borderColor: C.line }, tot: { flexDirection: 'row', alignItems: 'flex-end', gap: 12, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 18 } });
