import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import * as R from '../../../../public/rules.js';
import { useData } from '../../lib/data';
import { eur } from '../../lib/text';
import { Bar, Box, Btn, C, Lines, Row, st, T } from '../../lib/ui';

export default function Profilo() {
  const { S, user, logout } = useData(), likes = S?.likes ?? [];
  return <View style={{ flex: 1, backgroundColor: C.pan }}><Bar title="Profilo" /><ScrollView contentContainerStyle={[st.page, { gap: 14 }]}>
    <View><T h s={24} w={700}>{S?.who || user.name}</T><T c={C.mut}>{user.login}</T></View>
    {S?.purse != null && <View style={{ backgroundColor: '#000', borderRadius: 18, padding: 20, overflow: 'hidden', flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}><Lines size={240} opacity={0.22} style={{ right: -40, top: -60 }} /><View style={{ flex: 1 }}><T c="#fff">Credito al {S.cfg.name}</T><T s={38} w={700} c={C.ball}>{eur(S.purse)}</T></View><Btn small kind="line" label="Movimenti" onPress={() => router.push('/movimenti')} style={{ alignSelf: 'flex-end', backgroundColor: '#fff' }} /></View>}
    <Box><Row icon="card" label="I miei dati" onPress={() => router.push('/dati')} /><Row icon="ball" label="Sport che mi interessano" value={likes.length && likes.length < Object.keys(R.SPORTS).length ? String(likes.length) : 'Tutti'} onPress={() => router.push('/sport')} /><Row icon="lock" label="Cambia password" last onPress={() => router.push('/password')} /></Box>
    <Box><Row icon="out" label="Esci" last onPress={logout} /></Box></ScrollView></View>;
}
