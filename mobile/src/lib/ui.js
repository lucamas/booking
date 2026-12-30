import { ActivityIndicator, BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';

export const C = { ink: '#151a24', mut: '#555d6b', line: '#d9dbd5', edge: '#c9ccc4', pan: '#f1f2ee', ball: '#e2ee4e', err: '#b3261e', link: '#174a9c' };
export const SPORT = { tennis: '#b4462a', padel: '#1f62c4', calcio: '#2b7539', squash: '#7a3b69' };
const FONT = { 400: 'Barlow_400Regular', 500: 'Barlow_500Medium', 600: 'Barlow_600SemiBold', 700: 'Barlow_700Bold' };

/** Testo: s = dimensione, w = spessore, c = colore. */
export const T = ({ s = 16, w = 400, c = C.ink, style, h, ...p }) =>
  <Text maxFontSizeMultiplier={1.5} accessibilityRole={h ? 'header' : undefined} {...p} style={[{ fontFamily: FONT[w], fontSize: s, color: c, lineHeight: Math.round(s * (s > 22 ? 1.15 : 1.35)) }, style]} />;

const ICONS = {
  back: 'M15 5l-7 7 7 7', go: 'M9 6l6 6-6 6', down: 'M6 9l6 6 6-6', check: 'M4.500 12.500l5 5 10-11',
  cal: 'M6 5h12a2.500 2.500 0 0 1 2.500 2.500V18a2.500 2.500 0 0 1-2.500 2.500H6A2.500 2.500 0 0 1 3.500 18V7.500A2.500 2.500 0 0 1 6 5zM3.500 10h17M8 3v4M16 3v4',
  court: 'M5 3h14v18H5zM3 12h18M5 7.500h14M5 16.500h14M12 7.500v9', user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.500 20.500c.6-4 3.600-6 7.500-6s6.900 2 7.500 6',
  card: 'M5.500 5h13A2.500 2.500 0 0 1 21 7.500v9a2.500 2.500 0 0 1-2.500 2.500h-13A2.500 2.500 0 0 1 3 16.500v-9A2.500 2.500 0 0 1 5.500 5zM7 10h6M7 14h10',
  ball: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.500 5.700c3.400 3.300 3.400 9.300 0 12.600M18.500 5.700c-3.400 3.300-3.400 9.300 0 12.600',
  lock: 'M7 10.500h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 10.500V7.500a4 4 0 0 1 8 0v3', out: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
};
export const Icon = ({ n, s = 24, c = C.ink, w = 1.9 }) =>
  <Svg width={s} height={s} viewBox="0 0 24 24"><Path d={ICONS[n]} fill="none" stroke={c} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" /></Svg>;

const TENNIS = 'M12 8H48V92H12ZM17 8V92M43 8V92M17 30H43M17 70H43M30 30V70M8 50H52';
const COURT = {
  tennis: TENNIS, padel: 'M8 6H52V94H8ZM8 24H52M8 76H52M30 24V76M4 50H56', squash: 'M8 6H52V94H8ZM8 54H52M30 54V94M8 54H20V67H8M52 54H40V67H52',
  calcio: 'M5 5H55V95H5ZM5 50H55M18 5A12 13 0 0 0 42 5M18 95A12 13 0 0 1 42 95M30 40A10 10 0 1 0 30 60A10 10 0 1 0 30 40',
};
/** Campo visto dall'alto; sp = i suoi sport, come sul sito. */
export const Court = ({ sp, h }) => {
  const last = sp.at(-1), two = sp.length > 1;
  return <Svg width={h * 0.6} height={h} viewBox="0 0 60 100"><Rect width="60" height="100" rx="5" fill={SPORT[last]} />
    <Path d={COURT[last]} fill="none" stroke="#fff" strokeWidth="1.8" />{two && <Path d={COURT[sp[0]]} fill="none" stroke={C.ball} strokeWidth="1.8" />}</Svg>;
};
/** Righe di campo in prospettiva, sullo sfondo nero. */
export const Lines = ({ size, style, opacity = 0.55 }) =>
  <View style={[{ position: 'absolute', opacity }, style]} pointerEvents="none"><Svg width={size} height={size} viewBox="0 0 400 400"><G fill="none" stroke="#fff" strokeWidth="3" transform="rotate(-24 200 200)">
    <Path d="M-60 40H460V360H-60ZM-60 84H460M-60 316H460M60 84V316M340 84V316M60 200H340" /><Path d="M200 18V382" strokeWidth="6" /></G></Svg></View>;
export const Ball = ({ s, style }) => <View style={style}><Svg width={s} height={s} viewBox="0 0 30 30"><Circle cx="15" cy="15" r="15" fill={C.ball} /></Svg></View>;

/** Pulsante: kind = 'main' nero, 'ball' giallo, 'line' bordo, 'bare' solo scritta bianca, 'danger' rosso con bordo. */
export function Btn({ kind = 'main', busy, disabled, label, onPress, small, style }) {
  const [bg, fg, edge] = { main: ['#000', '#fff', '#000'], ball: [C.ball, '#000', C.ball], line: ['#fff', C.ink, C.edge], bare: ['transparent', '#fff', 'transparent'], danger: ['#fff', C.err, C.edge] }[kind];
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!(busy || disabled), busy: !!busy }} disabled={busy || disabled} onPress={onPress}
    style={({ pressed }) => [st.btn, { minHeight: small ? 44 : 54, borderRadius: small ? 12 : 14, backgroundColor: bg, borderColor: edge, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 }, small && { alignSelf: 'flex-start', paddingHorizontal: 18 }, style]}>
    {busy ? <ActivityIndicator color={fg} /> : <T s={small ? 16 : 18} w={600} c={fg}>{label}</T>}</Pressable>;
}
export const LinkText = ({ children, onPress, style }) => <Pressable accessibilityRole="link" onPress={onPress} hitSlop={8} style={[{ minHeight: 44, justifyContent: 'center' }, style]}><T w={600} c={C.link} style={{ textDecorationLine: 'underline', textAlign: 'center' }}>{children}</T></Pressable>;

export function Field({ label, secret, ...p }) {
  const [show, setShow] = useState(false), [on, setOn] = useState(false);
  return <View style={{ gap: 6 }}><T s={15} w={600}>{label}</T><View>
    <TextInput accessibilityLabel={label} secureTextEntry={secret && !show} autoCapitalize="none" autoCorrect={false} maxFontSizeMultiplier={1.4} onFocus={() => setOn(true)} onBlur={() => setOn(false)} {...p}
      style={[st.input, on && { borderColor: '#000', borderWidth: 2, paddingLeft: 13 }, secret && { paddingRight: 84 }]} />
    {secret && <Pressable accessibilityRole="button" accessibilityLabel={show ? 'Nascondi la password' : 'Mostra la password'} onPress={() => setShow(!show)} style={st.eye}><T s={15} w={600} c={C.link}>{show ? 'Nascondi' : 'Mostra'}</T></Pressable>}
  </View></View>;
}
export const Err = ({ children, c = C.err }) => children ? <T w={600} c={c} accessibilityRole="alert" accessibilityLiveRegion="polite">{children}</T> : null;
export const Note = ({ children }) => <View style={{ backgroundColor: C.pan, borderRadius: 14, padding: 14 }}><T>{children}</T></View>;

/** Barra nera in alto; dà lo spazio per l'orologio e la fotocamera del telefono. */
export function Bar({ title, back, onBack, children }) {
  const { top } = useSafeAreaInsets();
  // onBack = tornare a un passo della stessa pagina: vale anche per il tasto Indietro di Android.
  useEffect(() => { if (!onBack) return; const s = BackHandler.addEventListener('hardwareBackPress', () => { onBack(); return true; }); return () => s.remove(); }, [onBack]);
  return <View style={[st.bar, { paddingTop: top + 10 }]}>
    {back != null && <Pressable accessibilityRole="button" accessibilityLabel={'Torna a ' + back} hitSlop={8} onPress={() => onBack ? onBack() : router.canGoBack() ? router.back() : router.replace('/')} style={st.back}><Icon n="back" c="#fff" /><T s={18} w={600} c="#fff">{back}</T></Pressable>}
    {title && <T h s={24} w={700} c="#fff" style={{ lineHeight: 44 }}>{title}</T>}{children}</View>;
}
/** Scelta tra poche voci: [[valore, scritta]...]. */
export const Choice = ({ label, items, value, onPick }) => <View style={{ gap: 8 }}><T h s={18} w={700}>{label}</T><View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{items.map(([v, l]) => {
  const on = v === value;
  return <Pressable key={v} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => onPick(v)} style={[st.pill, on && { backgroundColor: '#000', borderColor: '#000' }]}><T w={600} c={on ? '#fff' : C.ink}>{l}</T></Pressable>;
})}</View></View>;
export const Row = ({ icon, label, value, onPress, last, c = C.ink }) => <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [st.row, !last && { borderBottomWidth: 1, borderBottomColor: '#e4e6e0' }, pressed && { opacity: 0.6 }]}><Icon n={icon} c={c} /><T s={17} w={500} c={c} style={{ flex: 1 }}>{label}</T>{value ? <T c={C.mut}>{value}</T> : null}<Icon n="go" s={20} c={c} /></Pressable>;
export const Box = ({ children }) => <View style={st.box}>{children}</View>;
/** Pagina con un modulo: le caselle scorrono, errore e pulsante restano in vista sopra la tastiera. */
export function FormPage({ title, children, err, info, busy, label, onSend, foot }) {
  const { bottom } = useSafeAreaInsets();
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={st.page}><T h s={26} w={700}>{title}</T>{children}</ScrollView>
    <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: bottom + 12, gap: 10, borderTopWidth: 1, borderTopColor: C.line }}><Err>{err}</Err>{!!info && <T c={C.mut} accessibilityLiveRegion="polite">{info}</T>}<Btn label={label} busy={busy} onPress={onSend} />{foot}</View></KeyboardAvoidingView>;
}
/** Primo caricamento, o motivo per cui non è riuscito. */
export const Wait = ({ error, retry }) => <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 }}>{error ? <><T style={{ textAlign: 'center' }}>{error}</T><Btn small kind="line" label="Riprova" onPress={retry} style={{ alignSelf: 'center' }} /></> : <ActivityIndicator size="large" color="#000" accessibilityLabel="Caricamento" />}</View>;

export const st = StyleSheet.create({
  btn: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, paddingHorizontal: 16, paddingVertical: 8 },
  input: { minHeight: 52, borderWidth: 1, borderColor: C.edge, borderRadius: 12, paddingHorizontal: 14, fontSize: 17, fontFamily: FONT[400], color: C.ink, backgroundColor: '#fff', outlineStyle: 'none' },
  eye: { position: 'absolute', right: 4, top: 4, height: 44, paddingHorizontal: 10, justifyContent: 'center' },
  bar: { backgroundColor: '#000', minHeight: 66, paddingHorizontal: 20, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, marginLeft: -8, paddingRight: 12 },
  pill: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: C.edge, backgroundColor: '#fff' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 54 },
  box: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 16, paddingHorizontal: 16 },
  page: { padding: 20, gap: 16 },
});
