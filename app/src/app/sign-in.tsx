import { Image } from 'expo-image';
import { Redirect } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Txt } from '../components/ui';
import { useAuth } from '../lib/auth';
import { color, font } from '../theme';

export default function SignInScreen() {
  const insets = useSafeAreaInsets();
  const { session, ready, signInWithGoogle } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (ready && session) return <Redirect href="/" />;

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.fill, { paddingTop: insets.top + 80, paddingBottom: insets.bottom + 32 }]}>
      <View style={styles.top}>
        <Image source={require('../../assets/icon.png')} style={styles.icon} />
        <Txt style={styles.h1} accessibilityRole="header">Dealz</Txt>
        <Txt style={styles.lead}>Used phones on ikman priced under the market, checked for faults, with alerts the moment one is posted.</Txt>
      </View>
      <View style={{ gap: 12 }}>
        {busy ? <ActivityIndicator color={color.accent} /> : <Button label="Continue with Google" onPress={go} />}
        {error && <Txt style={styles.error}>{error}</Txt>}
        <Txt style={styles.small}>Your account keeps your alert settings. Dealz isn't affiliated with ikman.lk.</Txt>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg, paddingHorizontal: 24, justifyContent: 'space-between' },
  top: { alignItems: 'center', gap: 14 },
  icon: { width: 96, height: 96, borderRadius: 24 },
  h1: { fontSize: 34, fontFamily: font.heavy, letterSpacing: -0.6 },
  lead: { fontSize: 16, lineHeight: 23, color: color.textSoft, textAlign: 'center' },
  small: { fontSize: 12, lineHeight: 18, color: color.textFaint, textAlign: 'center' },
  error: { fontSize: 13, color: color.damaged, textAlign: 'center' },
});
