import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { useData } from './data';
import { Btn, C, Err, Field, st, T } from './ui';

export function PasswordForm({ text, done }) {
  const { password } = useData(), [old, setOld] = useState(''), [next, setNext] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const save = async () => {
    if (next.length < 10) return setErr('La nuova password deve avere almeno 10 caratteri.');
    setBusy(true); setErr('');
    try { await password(old, next); done?.(); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={st.page}>
    {text && <T c={C.mut} s={17}>{text}</T>}
    <Field label="Password attuale" secret value={old} onChangeText={setOld} autoComplete="current-password" textContentType="password" maxLength={200} />
    <Field label="Nuova password, almeno 10 caratteri" secret value={next} onChangeText={setNext} autoComplete="new-password" textContentType="newPassword" maxLength={200} />
    <Err>{err}</Err><Btn label="Salva" busy={busy} onPress={save} /></ScrollView></KeyboardAvoidingView>;
}
