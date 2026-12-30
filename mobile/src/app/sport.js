import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import * as R from '../../../public/rules.js';
import { useData } from '../lib/data';
import { Bar, C, Court, Err, Icon, st, T } from '../lib/ui';

/** Si salvano appena toccati. Nessuno scelto vuol dire tutti. */
export default function Sport() {
  const { S, setLikes } = useData(), [err, setErr] = useState(''), [busy, setBusy] = useState(false), likes = S?.likes ?? [];
  const flip = async k => { setBusy(true); setErr(''); try { await setLikes(likes.includes(k) ? likes.filter(x => x !== k) : [...likes, k]); } catch (e) { setErr(e.message); } setBusy(false); };
  return <><Bar back="Profilo" /><ScrollView contentContainerStyle={st.page}><View><T h s={26} w={700}>Sport che mi interessano</T><T s={17} c={C.mut}>Quando prenoti vedi solo questi. Se non ne scegli nessuno li vedi tutti.</T></View><Err>{err}</Err>
    {Object.entries(R.SPORTS).map(([k, s]) => { const on = likes.includes(k); return <Pressable key={k} disabled={busy} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => flip(k)} style={{ flexDirection: 'row', alignItems: 'center', gap: 16, padding: 12, borderRadius: 14, borderWidth: 2, borderColor: on ? '#000' : C.line }}><Court sp={[k]} h={56} /><T s={19} w={600} style={{ flex: 1 }}>{s.n}</T><View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? C.ball : C.pan }}>{on && <Icon n="check" s={20} c="#000" w={2.6} />}</View></Pressable>; })}</ScrollView></>;
}
