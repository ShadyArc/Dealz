import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FeedList } from '../components/FeedList';
import { IconButton, Txt } from '../components/ui';
import { useStore } from '../lib/store';
import { color, font } from '../theme';

/** Ads priced so far below market that they're more likely scams, replicas or locked phones. */
export default function SuspiciousScreen() {
  const insets = useSafeAreaInsets();
  const { filters, settings } = useStore();
  const header = (
    <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
      <IconButton icon="chevron-left" label="Back" onPress={() => router.back()} />
      <Txt style={styles.h1} accessibilityRole="header">Suspicious</Txt>
      <View style={styles.note}>
        <Feather name="alert-triangle" size={16} color={color.warn} style={{ marginTop: 2 }} />
        <Txt style={styles.noteText}>
          More than {settings?.suspicious_cutoff_pct ?? 45}% below market. Often a scam, a replica, a locked phone or a typo in the price.
          Never pay before you've seen the phone.
        </Txt>
      </View>
    </View>
  );
  return <FeedList feed="suspicious" filters={filters} tier={null} tierRank={() => 2} header={header} emptyTitle="No suspicious ads" />;
}

const styles = StyleSheet.create({
  header: { gap: 12, paddingBottom: 12 },
  h1: { fontSize: 28, fontFamily: font.heavy, letterSpacing: -0.6 },
  note: { flexDirection: 'row', gap: 10, padding: 12, borderRadius: 12, backgroundColor: color.warnBg, borderWidth: 1, borderColor: color.warnLine },
  noteText: { flex: 1, color: color.warn, fontSize: 13, lineHeight: 19 },
});
