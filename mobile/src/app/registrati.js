import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useData } from '../lib/data';
import { post } from '../lib/api';
import { Address, usePerson } from '../lib/person';
import { SportPicks } from '../lib/sports';
import { Again, CodeField, isMail, need, useSend } from '../lib/code';
import { Bar, C, Field, FormPage, T } from '../lib/ui';

const EMPTY = { surname: '', name: '', sex: '', birth: '', place: null, address: '', cap: '', city: '', prov: '', phone: '' };
const Part = ({ title }) => <View style={{ borderTopWidth: 1, borderTopColor: C.line, paddingTop: 16 }}><T h s={20} w={700}>{title}</T></View>;

/** Due passi: i dati, poi il codice arrivato per email. Tornando indietro i dati restano scritti. */
export default function Registrati() {
  const { enter } = useData(), { p, set, who, read } = usePerson(EMPTY), [sports, setSports] = useState([]), [email, setEmail] = useState(''), [pass, setPass] = useState(''), [sent, setSent] = useState(null), [code, setCode] = useState(''), { busy, err, info, run, again, clear } = useSend();
  const send = () => run(async () => {
    const d = await read();
    if (!isMail(email.trim())) throw new Error('Scrivi la tua email: sarà il tuo nome utente.');
    need(null, pass);
    const data = { ...d, email: email.trim(), password: pass, sports };
    await post('/api/register/code', data); setCode(''); setSent(data);
  });
  if (sent) return <><Stack.Screen options={{ gestureEnabled: false }} /><Bar back="Correggi i dati" onBack={() => { clear(); setSent(null); }} />
    <FormPage title="Conferma la tua email" err={err} info={info} busy={busy} label="Conferma e registrati" onSend={() => run(async () => { need(code, null); await enter('/api/register', { ...sent, code }); })} foot={<Again busy={busy} onPress={() => again('/api/register/code', sent)} />}>
      <T s={17} c={C.mut}>Abbiamo inviato un codice di 6 cifre a <T s={17} w={700}>{sent.email}</T>. Se non lo trovi, guarda anche nella posta indesiderata.</T><CodeField value={code} onChangeText={setCode} /></FormPage></>;
  return <><Bar back="Accedi" /><FormPage title="Registrati" err={err} busy={busy} label="Continua" onSend={send}>
    <T c={C.mut}>Tutti i dati sono obbligatori, tranne gli sport. Li conserva TheClub: un circolo li riceve quando prenoti lì per la prima volta.</T>
    <Part title="Chi sei" />{who}<Part title="Dove abiti e telefono" /><Address p={p} set={set} />
    <Part title="Il tuo accesso" />
    <Field label="Email, sarà il tuo nome utente" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" maxLength={80} />
    <Field label="Password, almeno 10 caratteri" secret value={pass} onChangeText={setPass} autoComplete="new-password" textContentType="newPassword" maxLength={200} />
    <Part title="Sport che ti interessano" /><T c={C.mut}>Quando prenoti vedi solo questi. Se non scegli nulla li vedi tutti; puoi cambiare idea dal Profilo.</T>
    <SportPicks value={sports} onFlip={k => setSports(o => o.includes(k) ? o.filter(x => x !== k) : [...o, k])} /></FormPage></>;
}
