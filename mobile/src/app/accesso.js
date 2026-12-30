import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useData } from '../lib/data';
import { Logo } from '../lib/logo';
import { Ball, Btn, C, Err, Field, Lines, LinkText, T } from '../lib/ui';

export default function Accesso() {
  const { enter: signIn } = useData(), [name, setName] = useState(''), [pass, setPass] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const { width, height } = useWindowDimensions(), { bottom } = useSafeAreaInsets(), top = Math.min(300, height * 0.35);
  const enter = async () => {
    if (!name.trim() || !pass) return setErr('Scrivi email e password.');
    setBusy(true); setErr('');
    try { await signIn('/api/login', { login: name.trim(), password: pass }); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: '#fff' }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><ScrollView keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={{ paddingBottom: bottom + 20 }}>
    <View style={{ height: top, backgroundColor: '#000', overflow: 'hidden' }}><Lines size={width} style={{ top: -40 }} /><Ball s={28} style={{ position: 'absolute', left: width * 0.71, top: top * 0.31 }} />
      <View style={{ position: 'absolute', left: 24, bottom: 24, backgroundColor: '#000', paddingTop: 6, paddingRight: 10 }}><Logo w={216} /></View></View>
    <View style={{ padding: 24, gap: 16 }}><T h s={28} w={700}>Accedi</T>
      <Field label="Email o nome utente" value={name} onChangeText={setName} keyboardType="email-address" autoComplete="username" textContentType="username" maxLength={80} returnKeyType="next" />
      <Field label="Password" secret value={pass} onChangeText={setPass} autoComplete="current-password" textContentType="password" maxLength={200} returnKeyType="go" onSubmitEditing={enter} />
      <Err>{err}</Err><Btn label="Entra" busy={busy} onPress={enter} />
      <LinkText onPress={() => router.push({ pathname: '/recupero', params: { email: name.includes('@') ? name.trim() : '' } })}>Hai dimenticato la password?</LinkText>
      <View style={{ borderTopWidth: 1, borderTopColor: C.line, paddingTop: 16, gap: 10 }}><T c={C.mut} style={{ textAlign: 'center' }}>È la prima volta che prenoti qui?</T><Btn kind="line" label="Registrati" onPress={() => router.push('/registrati')} /></View>
    </View></ScrollView></KeyboardAvoidingView>;
}
