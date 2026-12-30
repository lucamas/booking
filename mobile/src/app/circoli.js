import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import * as R from '../../../public/rules.js';
import { useData } from '../lib/data';
import { photo } from '../lib/api';
import { eur, list } from '../lib/text';
import { Logo } from '../lib/logo';
import { Bar, C, Lines, st, T, Wait } from '../lib/ui';

/** Elenco dei circoli. Per ora ce n'è uno, quello di questa installazione. */
export default function Circoli() {
  const { S, error, load, club, pickClub } = useData(), [picked, setPicked] = useState(false);
  const pick = () => { if (club && router.canGoBack()) return router.back(); pickClub(); setPicked(true); };
  // Le pagine del circolo si aprono solo dopo che la scelta è stata registrata.
  useEffect(() => { if (picked && club) router.replace('/'); }, [picked, club]);
  if (!S) return <><Bar><Logo w={150} /></Bar><Wait error={error} retry={() => load().catch(() => {})} /></>;
  const k = S.cfg, where = [k.addr, k.city].filter(Boolean).join(', ');
  return <><Bar><Logo w={150} /></Bar><ScrollView contentContainerStyle={[st.page, { paddingTop: 28 }]}>
    <View><T h s={30} w={700}>Dove vuoi giocare?</T><T s={17} c={C.mut}>Scegli il circolo in cui prenotare.</T></View>
    <Pressable accessibilityRole="button" onPress={pick} style={({ pressed }) => [x.card, pressed && { opacity: 0.85 }]}>
      {k.photo ? <Image source={photo(k.photo)} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <Lines size={380} opacity={0.3} style={{ top: -90, right: -40 }} />}
      <View style={[x.text, !!k.photo && { backgroundColor: 'rgba(0,0,0,0.62)' }]}><View style={{ flex: 1, gap: 2 }}><T s={26} w={700} c="#fff">{k.name}</T>{!!where && <T c="#fff">{where}</T>}<T c="#fff">{list(R.sportsOf(k).map(s => R.SPORTS[s].n))}</T></View>
        {S.purse > 0 && <View style={{ alignItems: 'flex-end' }}><T s={15} c="#fff">Credito</T><T s={26} w={700} c={C.ball}>{eur(S.purse)}</T></View>}</View>
    </Pressable></ScrollView></>;
}
const x = StyleSheet.create({ card: { minHeight: 230, borderRadius: 18, overflow: 'hidden', backgroundColor: '#000', justifyContent: 'flex-end' }, text: { flexDirection: 'row', alignItems: 'flex-end', gap: 12, padding: 18 } });
