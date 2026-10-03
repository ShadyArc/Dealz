import {
  Manrope_400Regular, Manrope_500Medium, Manrope_600SemiBold, Manrope_700Bold, Manrope_800ExtraBold, useFonts,
} from '@expo-google-fonts/manrope';
import { DarkTheme, SplashScreen, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AuthProvider, useAuth } from '../lib/auth';
import { StoreProvider } from '../lib/store';
import { color } from '../theme';

SplashScreen.preventAutoHideAsync();

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: color.bg, card: color.bg, text: color.text, border: color.line, primary: color.accent },
};

export default function RootLayout() {
  const [loaded, failed] = useFonts({ Manrope_400Regular, Manrope_500Medium, Manrope_600SemiBold, Manrope_700Bold, Manrope_800ExtraBold });

  if (!loaded && !failed) return null;

  return (
    <ThemeProvider value={theme}>
      <AuthProvider>
      <SplashUntilReady />
      <StoreProvider>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bg } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="sign-in" options={{ animation: 'fade' }} />
          <Stack.Screen name="auth-callback" />
          <Stack.Screen name="ad/[id]" />
          <Stack.Screen name="shop/[key]" />
          <Stack.Screen name="shop-review" />
          <Stack.Screen name="suspicious" />
          <Stack.Screen name="search" options={{ animation: 'fade' }} />
          <Stack.Screen name="filters" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
        </Stack>
      </StoreProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

/** Keeps the splash screen up until the stored session has been read (no sign-in flash). */
function SplashUntilReady() {
  const { ready } = useAuth();
  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);
  return null;
}
