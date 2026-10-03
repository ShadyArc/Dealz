import { Feather } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Empty, Txt } from '../components/ui';
import { type CatalogItem, fetchShopReview } from '../lib/api';
import { rs } from '../lib/format';
import { color, font, radius } from '../theme';

/** Admin: products whose shop prices differ a lot, which usually means two products got mixed. */
export default function ShopReviewScreen() {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<(CatalogItem & { gap_pct: number })[] | null>(null);
  useFocusEffect(useCallback(() => { fetchShopReview().then(setItems).catch(() => setItems([])); }, []));

  return (
    <View style={[styles.fill, { paddingTop: insets.top + 8 }]}>
      <View style={styles.bar}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10}>
          <Feather name="chevron-left" size={24} color={color.text} />
        </Pressable>
        <Txt style={styles.h1}>Check shop matches</Txt>
      </View>
      <Txt style={styles.lead}>
        These products cost much more at some shops than others. Open one: if a shop’s listing is a different product,
        tap its red ⊘. If two products are really the same, use “same product as another one” at the bottom.
      </Txt>
      {items == null ? <ActivityIndicator color={color.accent} style={{ marginTop: 40 }} /> : (
        <FlatList
          data={items}
          keyExtractor={i => i.key}
          contentContainerStyle={{ padding: 16, gap: 8, paddingBottom: insets.bottom + 24 }}
          ListEmptyComponent={<Empty icon="check-circle" title="Nothing to check" body="No product has a suspicious price gap right now." />}
          renderItem={({ item }) => (
            <Pressable onPress={() => router.push({ pathname: '/shop/[key]', params: { key: item.key } })} accessibilityRole="button"
              style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt style={styles.title} numberOfLines={2}>{item.title}</Txt>
                <Txt style={styles.small}>{rs(item.min_price)} – {rs(item.max_price)} · {item.shops_in_stock} shops</Txt>
              </View>
              <Txt style={styles.gap}>+{item.gap_pct}%</Txt>
              <Feather name="chevron-right" size={18} color={color.textFaint} />
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, height: 48 },
  h1: { fontSize: 20, fontFamily: font.heavy },
  lead: { fontSize: 13, lineHeight: 19, color: color.textFaint, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.lg, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  title: { fontSize: 15, fontFamily: font.bold },
  small: { fontSize: 12, color: color.textFaint },
  gap: { fontSize: 15, fontFamily: font.heavy, color: color.warn },
});
