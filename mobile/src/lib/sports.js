import { Pressable, View } from 'react-native';
import * as R from '../../../public/rules.js';
import { C, Court, Icon, T } from './ui';

export const SportPicks = ({ value, disabled, onFlip }) => Object.entries(R.SPORTS).map(([k, s]) => {
  const on = value.includes(k);
  return <Pressable key={k} disabled={disabled} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => onFlip(k)} style={{ flexDirection: 'row', alignItems: 'center', gap: 16, padding: 12, borderRadius: 14, borderWidth: 2, borderColor: on ? '#000' : C.line }}>
    <Court sp={[k]} h={56} /><T s={19} w={600} style={{ flex: 1 }}>{s.n}</T><View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? C.ball : C.pan }}>{on && <Icon n="check" s={20} c="#000" w={2.6} />}</View></Pressable>;
});
