import { View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as R from '../../../public/rules.js';
import { useData } from '../lib/data';
import { eur, longDay, span } from '../lib/text';
import { Btn, C, Icon, Lines, T } from '../lib/ui';

export default function Fatto() {
  const p = useLocalSearchParams(), { S } = useData(), { bottom } = useSafeAreaInsets(), { width } = useWindowDimensions();
  if (!S || !R.isDate(p.date)) return null;
  return <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'flex-end', overflow: 'hidden', paddingHorizontal: 24, paddingBottom: bottom + 20, gap: 22 }}><Lines size={width * 1.6} opacity={0.28} style={{ left: -width * 0.23, top: -width * 0.55 }} />
    <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: C.ball, alignItems: 'center', justifyContent: 'center' }}><Icon n="check" s={38} c="#000" w={2.6} /></View>
    <T h s={40} w={700} c="#fff">Campo prenotato</T>
    <View><T s={20} w={700} c="#fff">{R.courtName(S.cfg, p.court)}</T><T s={20} c="#fff">{longDay(p.date)}, {span({ start: +p.start, dur: +p.dur })}</T><T s={20} c="#fff">{S.cfg.name}, {eur(+p.price)} da pagare al circolo</T></View>
    <View style={{ gap: 10, marginTop: 10 }}><Btn kind="ball" label="Invita alla partita" onPress={() => router.push({ pathname: '/invito', params: { id: p.id } })} /><Btn kind="line" label="Vedi le mie prenotazioni" onPress={() => router.dismissTo('/prenotazioni')} /><Btn kind="bare" label="Torna agli orari" onPress={() => router.dismissTo('/')} /></View></View>;
}
