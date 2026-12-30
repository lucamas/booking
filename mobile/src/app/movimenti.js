import { ScrollView, View } from 'react-native';
import * as R from '../../../public/rules.js';
import { useData } from '../lib/data';
import { useGet } from '../lib/useget';
import { eur, itDate } from '../lib/text';
import { Bar, C, st, T, Wait } from '../lib/ui';

const TITLE = { ricarica: 'Ricarica', rettifica: 'Rettifica', uso: 'Pagamento' };
const about = (k, m) => m.kind === 'ricarica' ? `${eur(m.paid)} pagati${m.bonus ? ` + ${eur(m.bonus)} di sconto` : ''}` : m.kind === 'rettifica' ? 'Fatta dal circolo'
  : m.enrol ? 'Iscrizione: ' + m.activity : m.rate ? 'Corso: ' + m.course : m.sale ? 'Proshop' : m.date ? `${R.courtName(k, m.court)}, ${itDate(m.date)} ore ${R.hm(m.start)}` : '';
const when = at => { const { date, min } = R.clock(new Date(at).getTime()); return `${itDate(date)}, ${R.hm(min)}`; };

export default function Movimenti() {
  const { S } = useData(), { data, error, load } = useGet('/api/play/credit');
  if (!data || !S) return <><Bar back="Indietro" /><Wait error={error} retry={load} /></>;
  return <><Bar back="Indietro" /><ScrollView contentContainerStyle={st.page}><View><T h s={26} w={700}>Movimenti</T><T s={17}>Credito <T s={17} w={700}>{eur(S.purse ?? 0)}</T></T></View>
    {data.moves.map(m => <View key={m.id} style={{ flexDirection: 'row', gap: 12, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 14 }}><View style={{ flex: 1 }}><T s={17} w={600}>{TITLE[m.kind] ?? 'Restituzione'}</T><T c={C.mut}>{about(S.cfg, m)}</T><T s={14} c={C.mut}>{when(m.at)}</T></View><View style={{ alignItems: 'flex-end' }}><T s={18} w={700} c={m.amount > 0 ? '#2b7539' : C.ink}>{m.amount > 0 ? '+' : '−'} {eur(Math.abs(m.amount))}</T><T s={14} c={C.mut}>saldo {eur(m.balance)}</T></View></View>)}
    {!data.moves.length && <T c={C.mut}>Nessun movimento.</T>}</ScrollView></>;
}
