// Placeholder screen for the first EAS build (pipeline check only).
// Real screens come after the design previews are approved (plan 10c).
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, useColorScheme, View } from 'react-native';

export default function App() {
  const dark = useColorScheme() === 'dark';
  return (
    <View style={[styles.container, { backgroundColor: dark ? '#0B0D10' : '#F7F8FA' }]}>
      <Text style={[styles.title, { color: dark ? '#F2F4F7' : '#101418' }]}>Dealz</Text>
      <Text style={[styles.sub, { color: dark ? '#98A2B3' : '#475467' }]}>ikman phone deals, below market price</Text>
      <Text style={[styles.note, { color: dark ? '#667085' : '#98A2B3' }]}>Build pipeline check. App screens coming next.</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  title: { fontSize: 40, fontWeight: '800', letterSpacing: -1 },
  sub: { fontSize: 16, marginTop: 8 },
  note: { fontSize: 13, marginTop: 32 },
});
