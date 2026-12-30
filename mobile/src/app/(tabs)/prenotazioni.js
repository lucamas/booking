import { useState } from 'react';
import { Modal, RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import * as R from '../../../../public/rules.js';
import { useData } from '../../lib/data';
import { eur, longDay, span, sportText } from '../../lib/text';
import { Bar, Btn, C, Court, Err, st, T, Wait } from '../../lib/ui';

/** Deve ancora iniziare; con la durata, deve ancora finire. */
const ahead = (b, dur = 0) => R.instant(b.date, b.start + dur) > Date.now();

export default function Prenotazioni() {
  const { S, error, load, cancel } = useData(), [ask, setAsk] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [pull, setPull] = useState(false);
  if (!S) return <><Bar title="Le mie prenotazioni" /><Wait error={error} retry={() => load().catch(() => {})} /></>;
  const k = S.cfg, mine = S.b.filter(b => b.mine && R.live(b) && ahead(b, b.dur)), owed = S.b.filter(b => b.mine && b.st === 'tardiva' && R.due(b));
  const refresh = async () => { setPull(true); await load().catch(() => {}); setPull(false); };
  const undo = async () => { setBusy(true); setErr(''); try { await cancel(ask.id); setAsk(null); } catch (e) { setErr(e.message); } setBusy(false); };
  return <View style={{ flex: 1, backgroundColor: C.pan }}><Bar title="Le mie prenotazioni" /><ScrollView refreshControl={<RefreshControl refreshing={pull} onRefresh={refresh} />} contentContainerStyle={[st.page, { gap: 14 }]}><Err>{error}</Err>
    {mine.map(b => <View key={b.id} style={[st.box, { padding: 16, flexDirection: 'row', gap: 16 }]}><Court sp={R.court(k, b.court)?.sp ?? [b.sport]} h={100} /><View style={{ flex: 1, gap: 2 }}><T h s={20} w={700}>{R.courtName(k, b.court)}</T><T s={17}>{sportText(b)}</T><T s={17}>{longDay(b.date)}, {span(b)}</T><T c={C.mut}>{R.due(b) ? `${eur(R.due(b))} da pagare al circolo` : 'Pagata'}</T>
      {b.st === 'ok' && ahead(b) && <><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 }}><Btn small label="Invita" onPress={() => router.push({ pathname: '/invito', params: { id: b.id } })} />{!R.isLate(k, b) && <Btn small kind="danger" label="Disdici" onPress={() => { setErr(''); setAsk(b); }} />}</View>
        {R.isLate(k, b) && <T s={15} c={C.mut} style={{ marginTop: 6 }}>Mancano meno di {k.free} ore: non si può più disdire.</T>}</>}</View></View>)}
    {!mine.length && <View style={{ paddingVertical: 24, alignItems: 'center' }}><T s={18} w={700}>Nessuna prenotazione</T><T c={C.mut}>Scegli un’ora libera per iniziare.</T></View>}
    {owed.map(b => <View key={b.id} style={[st.box, { padding: 16 }]}><T w={700}>Disdetta tardiva</T><T>{longDay(b.date)}, {R.hm(b.start)}</T><T c={C.mut}>Resta da pagare {eur(R.due(b))}</T></View>)}
    <Btn label={mine.length ? 'Prenota un altro campo' : 'Prenota un campo'} onPress={() => router.navigate('/')} /></ScrollView>
    <Modal visible={!!ask} transparent animationType="fade" onRequestClose={() => !busy && setAsk(null)}><View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 24 }}><View accessibilityViewIsModal style={{ backgroundColor: '#fff', borderRadius: 18, padding: 22, gap: 14 }}>
      <T h s={24} w={700}>Disdire la prenotazione?</T>{ask && <T s={17}>{R.courtName(k, ask.court)}, {longDay(ask.date)}, ore {R.hm(ask.start)}. La disdetta è gratuita.</T>}<Err>{err}</Err><Btn label="Disdici" busy={busy} onPress={undo} /><Btn kind="line" label="Tieni la prenotazione" disabled={busy} onPress={() => setAsk(null)} /></View></View></Modal>
  </View>;
}
