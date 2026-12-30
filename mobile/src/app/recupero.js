import { useCallback, useState } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useData } from '../lib/data';
import { post } from '../lib/api';
import { Again, CodeField, isMail, need, useSend } from '../lib/code';
import { Bar, C, Field, FormPage, T } from '../lib/ui';

/** Password dimenticata: un codice all'email, poi la password nuova. */
export default function Recupero() {
  const { enter } = useData(), [email, setEmail] = useState(useLocalSearchParams().email ?? ''), [sent, setSent] = useState(false), [code, setCode] = useState(''), [next, setNext] = useState(''), { busy, err, info, run, again, clear } = useSend();
  const back = useCallback(() => setSent(false), []), to = email.trim();
  if (!sent) return <><Bar back="Accedi" /><FormPage title="Password dimenticata" err={err} busy={busy} label="Invia il codice" onSend={() => run(async () => { if (!isMail(to)) throw new Error('Scrivi la tua email.'); await post('/api/recover/code', { email: to }); setCode(''); setSent(true); })}>
    <T s={17} c={C.mut}>Scrivi l’email con cui entri: ti mandiamo un codice per scegliere una nuova password.</T><Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" maxLength={80} /></FormPage></>;
  return <><Stack.Screen options={{ gestureEnabled: false }} /><Bar back="Cambia email" onBack={() => { clear(); back(); }} />
    <FormPage title="Scegli una nuova password" err={err} info={info} busy={busy} label="Salva ed entra" onSend={() => run(async () => { need(code, next); await enter('/api/recover', { email: to, code, password: next }); })} foot={<Again busy={busy} onPress={() => again('/api/recover/code', { email: to })} />}>
      <T s={17} c={C.mut}>Se <T s={17} w={700}>{to}</T> ha un accesso, riceve ora un codice di 6 cifre. Se non arriva, guarda nella posta indesiderata e controlla di aver scritto l’indirizzo giusto.</T>
      <CodeField value={code} onChangeText={setCode} /><Field label="Nuova password, almeno 10 caratteri" secret value={next} onChangeText={setNext} autoComplete="new-password" textContentType="newPassword" maxLength={200} /></FormPage></>;
}
