import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useData } from '../lib/data';
import { SportPicks } from '../lib/sports';
import { Bar, C, Err, st, T } from '../lib/ui';

/** Si salvano appena toccati. Nessuno scelto vuol dire tutti. */
export default function Sport() {
  const { S, setLikes } = useData(), [err, setErr] = useState(''), [busy, setBusy] = useState(false), likes = S?.likes ?? [];
  const flip = async k => { setBusy(true); setErr(''); try { await setLikes(likes.includes(k) ? likes.filter(x => x !== k) : [...likes, k]); } catch (e) { setErr(e.message); } setBusy(false); };
  return <><Bar back="Profilo" /><ScrollView contentContainerStyle={st.page}><View><T h s={26} w={700}>Sport che mi interessano</T><T s={17} c={C.mut}>Quando prenoti vedi solo questi. Se non ne scegli nessuno li vedi tutti.</T></View><Err>{err}</Err>
    <SportPicks value={likes} disabled={busy} onFlip={flip} /></ScrollView></>;
}
