import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import * as R from '../../../../public/rules.js';
import { useData } from '../../lib/data';
import { dayNo, eur, longDay, month, shortDay } from '../../lib/text';
import { Bar, C, Court, Err, Icon, Note, SPORT, T, Wait } from '../../lib/ui';

const PARTS = [['Mattina', 0, 780], ['Pomeriggio', 780, 1080], ['Sera', 1080, 1440]];

export default function Prenota() {
  const { S, error, load } = useData(), [pick, setPick] = useState(null), [when, setWhen] = useState(null), [pull, setPull] = useState(false);
  if (!S) return <><Bar title="TheClub" /><Wait error={error} retry={() => load().catch(() => {})} /></>;
  const k = S.cfg, today = R.today(), days = Array.from({ length: k.adv + 1 }, (_, i) => R.add(today, i)), sports = R.sportsFor(k, S.likes);
  const sport = sports.includes(pick) ? pick : sports[0], date = days.includes(when) ? when : days[0];
  const free = R.freeAt(k, S.b, sport, date), hidden = k.fill && R.freeAt({ ...k, fill: false }, S.b, sport, date).length > free.length, turns = R.turnsOn(k, sport, date), cat = R.catOn(S.mycards, date);
  /** Prezzo più basso a quell'ora: singolo o doppio e campo si scelgono dopo. */
  const from = ({ t, dur, cs }) => { const ps = cs.flatMap(c => R.SPORTS[sport].pl.map(n => R.price(k, c.id, sport, cat, t, dur, n))), lo = Math.min(...ps); return (ps.some(p => p !== lo) ? 'da ' : '') + eur(lo); };
  const refresh = async () => { setPull(true); await load().catch(() => {}); setPull(false); };
  return <><Bar><Pressable accessibilityRole="button" accessibilityLabel={`${k.name}, cambia circolo`} onPress={() => router.push('/circoli')} style={x.club}><T s={24} w={700} c="#fff" numberOfLines={1} style={{ flexShrink: 1 }}>{k.name}</T><Icon n="down" s={20} c="#fff" /></Pressable>
    {S.purse != null && <Pressable accessibilityRole="button" onPress={() => router.push('/movimenti')} style={x.credit}><T w={500} c="#fff">Credito <T w={700} c={C.ball}>{eur(S.purse)}</T></T></Pressable>}</Bar>
  <ScrollView refreshControl={<RefreshControl refreshing={pull} onRefresh={refresh} />} contentContainerStyle={{ paddingVertical: 16, gap: 16 }}>
    <View style={{ paddingHorizontal: 20, gap: 14 }}><T h s={26} w={700}>Prenota un campo</T><Err>{error}</Err>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 10 }}>{sports.map(s => <View key={s} style={[x.ring, s === sport && { borderColor: '#000' }]}>
        <Pressable accessibilityRole="radio" accessibilityState={{ checked: s === sport }} onPress={() => setPick(s)} style={[x.sport, { backgroundColor: SPORT[s] }]}><Court sp={[s]} h={56} /><T s={15} w={600} c="#fff" numberOfLines={1} adjustsFontSizeToFit>{R.SPORTS[s].n}</T></Pressable></View>)}</View></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>{days.map(d => {
      const on = d === date, shut = R.isClosed(k, d), c = on ? '#fff' : shut ? C.mut : C.ink;
      return <Pressable key={d} accessibilityRole="button" accessibilityLabel={longDay(d) + (shut ? ', chiuso' : '')} accessibilityState={{ selected: on, disabled: shut }} disabled={shut} onPress={() => setWhen(d)} style={[x.day, on && { backgroundColor: '#000', borderColor: '#000' }, shut && { backgroundColor: C.pan }]}>
        <T s={15} c={c}>{d === today ? 'Oggi' : shortDay(d)}</T><T s={22} w={700} c={c}>{dayNo(d)}</T><T s={13} c={c}>{shut ? 'chiuso' : month(d)}</T></Pressable>;
    })}</ScrollView>
    <View style={{ paddingHorizontal: 20, gap: 16 }}><T h s={18} w={700}>{longDay(date)}</T>
      {!R.isClosed(k, date) && R.shutOn(k, date).length > 0 && <Note>Quel giorno il circolo è chiuso {R.shutText(k, date)}.</Note>}
      {PARTS.map(([name, a, z]) => [name, free.filter(f => f.t >= a && f.t < z)]).filter(p => p[1].length).map(([name, fs]) => <View key={name} style={{ gap: 10 }}><T h w={600} c={C.mut}>{name}</T><View style={x.grid}>{fs.map(f =>
        <View key={f.t} style={x.cell}><Pressable accessibilityRole="button" accessibilityLabel={`Ore ${R.hm(f.t)}, ${from(f)}, ${f.cs.length} ${f.cs.length > 1 ? 'campi liberi' : 'campo libero'}`} onPress={() => router.push({ pathname: '/conferma', params: { sport, date, t: f.t } })} style={({ pressed }) => [x.hour, pressed && { backgroundColor: C.ball, borderColor: C.ball }]}>
          <T s={21} w={700}>{R.hm(f.t)}</T><T s={15} w={500}>{from(f)}</T>{(f.dur !== k.sp[sport].dur || turns.some(([a]) => a === f.t)) && <T s={13} c={C.mut}>fino alle {R.hm(f.t + f.dur)}</T>}<T s={13} c={C.mut}>{f.cs.length} {f.cs.length > 1 ? 'liberi' : 'libero'}</T></Pressable></View>)}</View></View>)}
      {!free.length && <View style={x.none}><T s={18} w={700}>Nessuna ora libera</T><T c={C.mut}>Prova un altro giorno.</T></View>}
      {hidden && <T s={14} c={C.mut}>Alcuni orari non compaiono perché lascerebbero 30 minuti vuoti accanto a un’altra prenotazione, all’apertura o alla chiusura.</T>}
      {sports.length < R.sportsOf(k).length && <T s={14} c={C.mut}>Vedi solo gli sport che ti interessano: si cambiano dal Profilo.</T>}</View>
  </ScrollView></>;
}
const x = StyleSheet.create({
  club: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, flexShrink: 1 }, credit: { minHeight: 44, justifyContent: 'center' },
  ring: { flex: 1, borderWidth: 3, borderColor: 'transparent', borderRadius: 18, padding: 2, margin: -3 }, sport: { height: 100, borderRadius: 13, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 4 },
  day: { width: 62, minHeight: 82, borderRadius: 14, borderWidth: 1, borderColor: C.edge, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', margin: -5 }, cell: { width: '33.33%', padding: 5 }, hour: { minHeight: 80, borderRadius: 14, borderWidth: 1, borderColor: C.edge, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, backgroundColor: '#fff' },
  none: { backgroundColor: C.pan, borderRadius: 16, padding: 28, alignItems: 'center' },
});
