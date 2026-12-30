import { Linking, ScrollView, View } from 'react-native';
import { SITE } from '../lib/api';
import { useGet } from '../lib/useget';
import { itDate } from '../lib/text';
import { Bar, Btn, C, st, T, Wait } from '../lib/ui';

/** Per ora si leggono soltanto: le modifiche si fanno sul sito. */
export default function Dati() {
  const { data, error, load } = useGet('/api/play/me');
  if (!data) return <><Bar back="Profilo" /><Wait error={error} retry={load} /></>;
  const p = data.me, town = [p.cap, p.city, p.prov && `(${p.prov})`].filter(Boolean).join(' ');
  return <><Bar back="Profilo" /><ScrollView contentContainerStyle={st.page}><T h s={26} w={700}>I miei dati</T>
    {[['Nome', [p.name, p.surname].filter(Boolean).join(' ')], ['Nascita', [p.birth && itDate(p.birth), p.birth_place].filter(Boolean).join(', ')], ['Codice fiscale', p.cf], ['Telefono', p.phone], ['Email', p.email], ['Indirizzo', [p.address, town].filter(Boolean).join(', ')]].filter(r => r[1]).map(([l, v]) => <View key={l} style={{ borderTopWidth: 1, borderTopColor: C.line, paddingTop: 12 }}><T s={15} c={C.mut}>{l}</T><T s={18} w={500} selectable>{v}</T></View>)}
    <Btn kind="line" label="Modificali sul sito" onPress={() => Linking.openURL(SITE)} /></ScrollView></>;
}
