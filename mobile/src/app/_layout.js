import { useEffect } from 'react';
import { View } from 'react-native';
import { SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Barlow_400Regular } from '@expo-google-fonts/barlow/400Regular';
import { Barlow_500Medium } from '@expo-google-fonts/barlow/500Medium';
import { Barlow_600SemiBold } from '@expo-google-fonts/barlow/600SemiBold';
import { Barlow_700Bold } from '@expo-google-fonts/barlow/700Bold';
import { DataProvider, useData } from '../lib/data';
import { Wait } from '../lib/ui';

SplashScreen.preventAutoHideAsync();

export default function Root() {
  const [ready, failed] = useFonts({ Barlow_400Regular, Barlow_500Medium, Barlow_600SemiBold, Barlow_700Bold });
  return <SafeAreaProvider><DataProvider><StatusBar style="light" /><Screens fonts={ready || !!failed} /></DataProvider></SafeAreaProvider>;
}

function Screens({ fonts }) {
  const { user, club, error, start } = useData(), ready = fonts && (user !== undefined || !!error);
  useEffect(() => { if (ready) SplashScreen.hideAsync(); }, [ready]);
  if (!ready) return null;
  if (user === undefined) return <View style={{ flex: 1, backgroundColor: '#fff' }}><Wait error={error} retry={start} /></View>;
  const inside = !!user && !user.must_change;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#fff' } }}>
    <Stack.Protected guard={!user}><Stack.Screen name="accesso" /><Stack.Screen name="recupero" /><Stack.Screen name="registrati" /></Stack.Protected>
    <Stack.Protected guard={!!user && !!user.must_change}><Stack.Screen name="nuova-password" /></Stack.Protected>
    <Stack.Protected guard={inside && club}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="conferma" />
      <Stack.Screen name="fatto" options={{ gestureEnabled: false, animation: 'fade' }} />
      <Stack.Screen name="invito" /><Stack.Screen name="movimenti" /><Stack.Screen name="sport" /><Stack.Screen name="dati" /><Stack.Screen name="password" />
    </Stack.Protected>
    <Stack.Protected guard={inside}><Stack.Screen name="circoli" /></Stack.Protected>
  </Stack>;
}
