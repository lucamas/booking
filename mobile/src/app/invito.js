import { useRef, useState } from 'react';
import { PixelRatio, ScrollView, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import * as R from '../../../public/rules.js';
import { useData } from '../lib/data';
import { useGet } from '../lib/useget';
import { longDay, span } from '../lib/text';
import { Logo } from '../lib/logo';
import { Ball, Bar, Btn, C, Err, Lines, SPORT, st, T, Wait } from '../lib/ui';

/** Invito alla partita: un'immagine da mandare con WhatsApp o altro. Di chi invita c'è solo il nome. */
export default function Invito() {
  const { id } = useLocalSearchParams(), { S, user, error, load } = useData(), { data, error: noMe } = useGet('/api/play/me');
  const { width } = useWindowDimensions(), { bottom } = useSafeAreaInsets(), pic = useRef(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  if (!S || !data && !noMe) return <><Bar back="Indietro" /><Wait error={error} retry={() => load().catch(() => {})} /></>;
  const b = S.b.find(x => x.mine && String(x.id) === id);
  if (!b) return <><Bar back="Indietro" /><View style={st.page}><T h s={26} w={700}>Prenotazione non trovata</T><T s={17}>Potrebbe essere stata disdetta.</T></View></>;
  const share = async () => {
    setBusy(true); setErr('');
    try {
      if (!await Sharing.isAvailableAsync()) throw new Error('no');
      const px = PixelRatio.get(), uri = await captureRef(pic, { format: 'png', result: 'tmpfile', width: 1080 / px, height: 1350 / px });
      await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Invita alla partita' });
    } catch { setErr('Non riesco a condividere l’immagine. Riprova.'); }
    setBusy(false);
  };
  return <><Bar back="Indietro" /><ScrollView contentContainerStyle={st.page}><View><T h s={26} w={700}>Invita alla partita</T><T s={17} c={C.mut}>Manda questa immagine a chi vuoi far giocare.</T></View>
    <View style={{ alignItems: 'center' }}><View ref={pic} collapsable={false}><Card b={b} cfg={S.cfg} who={data?.me.name.trim() || user.name.split(' ')[0]} w={Math.min(width - 40, 360)} /></View></View></ScrollView>
    <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: bottom + 12, gap: 10, borderTopWidth: 1, borderTopColor: C.line }}><Err>{err}</Err><Btn label="Condividi" busy={busy} onPress={share} /></View></>;
}

const X = ({ u, s, ...p }) => <T allowFontScaling={false} c="#fff" {...p} s={s * u} />;
/** Proporzioni 4:5; tutte le misure seguono la larghezza (u), così l'immagine è uguale su ogni telefono. */
function Card({ b, cfg, who, w }) {
  const u = w / 360, where = [cfg.addr, cfg.city].filter(Boolean).join(', ');
  return <View accessible accessibilityRole="image" accessibilityLabel={`Invito: ${R.SPORTS[b.sport].n}, ${longDay(b.date)} alle ${R.hm(b.start)}, ${cfg.name}`} style={{ width: w, height: w * 1.25, backgroundColor: '#000', overflow: 'hidden' }}>
    <Lines size={500 * u} opacity={0.38} style={{ left: -40 * u, top: -187 * u }} />
    <Svg width={w} height={160 * u} style={{ position: 'absolute', left: 0, top: 90 * u }}><Defs><LinearGradient id="g" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#000" stopOpacity="0" /><Stop offset="0.4" stopColor="#000" stopOpacity="1" /></LinearGradient></Defs><Rect width="100%" height="100%" fill="url(#g)" /></Svg>
    <View style={{ position: 'absolute', left: 0, right: 0, top: 249 * u, bottom: 0, backgroundColor: '#000' }} />
    <Ball s={32 * u} style={{ position: 'absolute', right: 40 * u, top: 60 * u }} />
    <View style={{ position: 'absolute', left: 21 * u, top: 20 * u, padding: 6 * u, backgroundColor: '#000' }}><Logo w={113 * u} /></View>
    <View style={{ position: 'absolute', left: 27 * u, right: 27 * u, bottom: 24 * u }}>
      <View style={{ alignSelf: 'flex-start', backgroundColor: SPORT[b.sport], borderRadius: 7 * u, paddingHorizontal: 11 * u, paddingVertical: 3 * u }}><X u={u} s={16} w={700}>{R.SPORTS[b.sport].n}</X></View>
      <X u={u} s={43} w={700} numberOfLines={1} style={{ marginTop: 10 * u }}>Giochi con {b.pl?.length > 2 ? 'noi' : 'me'}?</X>
      <X u={u} s={26} w={700} c={C.ball} style={{ marginTop: 14 * u }}>{longDay(b.date)}</X><X u={u} s={26} w={700} c={C.ball}>{span(b)}</X>
      <X u={u} s={20} w={700} numberOfLines={2} style={{ marginTop: 12 * u }}>{cfg.name}<X u={u} s={20} w={500}>, {R.courtName(cfg, b.court)}</X></X>{!!where && <X u={u} s={16} w={500} c="#d5d8d0" numberOfLines={2}>{where}</X>}
      <View style={{ borderTopWidth: u, borderTopColor: '#555', marginTop: 14 * u, paddingTop: 12 * u }}><X u={u} s={18} w={600} numberOfLines={1}>Ti invita {who}</X></View></View></View>;
}
