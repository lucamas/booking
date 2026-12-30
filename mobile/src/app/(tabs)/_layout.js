import { View } from 'react-native';
import { Tabs } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, Icon } from '../../lib/ui';

const tab = (title, n) => ({
  title,
  tabBarIcon: ({ focused }) => <View style={{ paddingHorizontal: 18, paddingVertical: 3, borderRadius: 16, backgroundColor: focused ? C.ball : 'transparent' }}><Icon n={n} c={focused ? '#000' : C.mut} /></View>,
});
export default function TabsLayout() {
  const { bottom } = useSafeAreaInsets();
  return <Tabs screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: '#fff' }, tabBarActiveTintColor: '#000', tabBarInactiveTintColor: C.mut, tabBarLabelPosition: 'below-icon', tabBarLabelStyle: { fontFamily: 'Barlow_600SemiBold', fontSize: 13, marginTop: 3 }, tabBarIconStyle: { width: 62, height: 30 }, tabBarItemStyle: { paddingTop: 6 }, tabBarStyle: { backgroundColor: '#fff', borderTopColor: C.line, height: 68 + bottom, paddingBottom: bottom } }}>
    <Tabs.Screen name="index" options={tab('Prenota', 'court')} /><Tabs.Screen name="prenotazioni" options={tab('Prenotazioni', 'cal')} /><Tabs.Screen name="profilo" options={tab('Profilo', 'user')} />
  </Tabs>;
}
