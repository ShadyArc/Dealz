import { ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Empty, Txt } from '../../components/ui';
import { color, font } from '../../theme';

// Brand-new prices from Sri Lankan shop websites, cheapest first. Placeholder until the shop
// price reader is built.
export default function ShopsScreen() {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingTop: insets.top + 16 }]}>
      <Txt style={styles.h1} accessibilityRole="header">Shops</Txt>
      <Txt style={styles.sub}>Brand-new prices from shop websites, cheapest first</Txt>
      <Empty icon="shopping-bag" title="Coming soon"
        body="Compare brand-new phone prices across Sri Lankan shops and see where each one is cheapest." />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 4 },
  h1: { fontSize: 30, fontFamily: font.heavy, letterSpacing: -0.6 },
  sub: { fontSize: 13, color: color.textFaint, marginBottom: 40 },
});
