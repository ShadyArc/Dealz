import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chip, Empty, Txt } from '../../components/ui';
import { type CatalogItem, fetchCatalog, fetchCategoryCounts, type ShopCategory } from '../../lib/api';
import { rs } from '../../lib/format';
import { color, font, radius } from '../../theme';

// Brand-new prices from Sri Lankan shop websites, compared across shops.

const CATEGORIES: { key: ShopCategory; label: string; icon: 'smartphone' | 'headphones' | 'watch' | 'camera' | 'tablet' | 'monitor' | 'play' }[] = [
  { key: 'phone', label: 'Phones', icon: 'smartphone' },
  { key: 'audio', label: 'Audio', icon: 'headphones' },
  { key: 'watch', label: 'Watches', icon: 'watch' },
  { key: 'camera', label: 'Cameras', icon: 'camera' },
  { key: 'tablet', label: 'Tablets', icon: 'tablet' },
  { key: 'laptop', label: 'Laptops', icon: 'monitor' },
  { key: 'gaming', label: 'Gaming', icon: 'play' },
];
/** A category shows once this many products can be compared across shops. */
const MIN_COMPARED = 5;

const SORTS = [
  { key: 'cheapest', label: 'Cheapest' },
  { key: 'gap', label: 'Biggest price gap' },
  { key: 'shops', label: 'Most shops' },
] as const;
type SortKey = (typeof SORTS)[number]['key'];

export default function ShopsScreen() {
  const insets = useSafeAreaInsets();
  const [counts, setCounts] = useState<Partial<Record<ShopCategory, number>> | null>(null);
  const [cat, setCat] = useState<ShopCategory>('phone');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('cheapest');
  const [multiOnly, setMultiOnly] = useState(true);
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setError(false);
    try {
      // a search looks in every category; browsing shows the chosen one
      const [c, list] = await Promise.all([fetchCategoryCounts(), fetchCatalog(q.trim() ? null : cat, q, multiOnly, sort)]);
      setCounts(c);
      setItems(list);
    } catch {
      setError(true);
    }
  }, [cat, q, multiOnly, sort]);

  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const shown = CATEGORIES.filter(c => (counts?.[c.key] ?? 0) >= MIN_COMPARED || c.key === cat);
  const sortLabel = SORTS.find(s => s.key === sort)!.label;
  const nextSort = () => setSort(SORTS[(SORTS.findIndex(s => s.key === sort) + 1) % SORTS.length].key);

  const header = (
    <View style={{ gap: 12, paddingBottom: 4 }}>
      <View style={{ paddingHorizontal: 16, gap: 2 }}>
        <Txt style={styles.h1} accessibilityRole="header">Shops</Txt>
        <Txt style={styles.sub}>Brand-new prices from shop websites, cheapest first</Txt>
      </View>
      <View style={[styles.inputWrap, { marginHorizontal: 16 }]}>
        <Feather name="search" size={18} color={color.textFaint} />
        <TextInput value={q} onChangeText={setQ} placeholder="Search, e.g. iPhone 17 or Buds 3" placeholderTextColor={color.textFaint}
          style={styles.input} returnKeyType="search" autoCorrect={false} accessibilityLabel="Search shop products" />
        {q.length > 0 && (
          <Pressable onPress={() => setQ('')} accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={10}>
            <Feather name="x-circle" size={18} color={color.textFaint} />
          </Pressable>
        )}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {shown.map(c => (
          <Chip key={c.key} icon={c.icon} label={counts?.[c.key] ? `${c.label} ${counts[c.key]}` : c.label}
            active={!q.trim() && cat === c.key} onPress={() => { setQ(''); setCat(c.key); }} />
        ))}
      </ScrollView>
      <View style={styles.tools}>
        <Pressable onPress={nextSort} accessibilityRole="button" accessibilityLabel={`Sort: ${sortLabel}. Tap to change`} style={styles.tool} hitSlop={6}>
          <Feather name="arrow-down" size={14} color={color.textMuted} />
          <Txt style={styles.toolText}>{sortLabel}</Txt>
        </Pressable>
        <Pressable onPress={() => setMultiOnly(v => !v)} accessibilityRole="switch" accessibilityState={{ checked: !multiOnly }}
          style={styles.tool} hitSlop={6}>
          <Feather name={multiOnly ? 'square' : 'check-square'} size={14} color={color.textMuted} />
          <Txt style={styles.toolText}>Include one-shop items</Txt>
        </Pressable>
      </View>
    </View>
  );

  return (
    <View style={[styles.fill, { paddingTop: insets.top + 16 }]}>
      <FlatList
        data={items ?? []}
        keyExtractor={i => i.key}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: 40, gap: 10 }}
        renderItem={({ item }) => <ProductCard item={item} />}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={color.accent}
          onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        ListEmptyComponent={
          items == null && !error ? <ActivityIndicator color={color.accent} style={{ marginTop: 40 }} />
            : error ? <Empty icon="wifi-off" title="Couldn’t load shop prices" body="Check your connection and pull down to try again." />
            : q ? <Empty icon="search" title="Nothing found" body="Try fewer words, or include one-shop items." />
            : <Empty icon="shopping-bag" title="Prices are being collected" body="Shop prices are read once a day. Check back in a little while." />
        }
      />
    </View>
  );
}

function ProductCard({ item }: { item: CatalogItem }) {
  const spread = item.min_price && item.max_price && item.max_price > item.min_price ? item.max_price - item.min_price : 0;
  return (
    <Pressable onPress={() => router.push({ pathname: '/shop/[key]', params: { key: item.key } })} accessibilityRole="button"
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
      <View style={styles.thumb}>
        {item.image ? <Image source={item.image} style={styles.thumbImg} contentFit="contain" transition={120} />
          : <Feather name="box" size={28} color="#9AA3AF" />}
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Txt style={styles.title} numberOfLines={2}>{item.title}</Txt>
        <Txt style={styles.price}>{item.min_price ? `from ${rs(item.min_price)}` : 'Out of stock'}</Txt>
        {item.cheapest_shop && <Txt style={styles.meta} numberOfLines={1}>at {item.cheapest_shop} · {item.shops_in_stock} shop{item.shops_in_stock === 1 ? '' : 's'}</Txt>}
        {spread > 0 && <Txt style={styles.spread} numberOfLines={1}>Save up to {rs(spread)} vs the priciest</Txt>}
      </View>
      <Feather name="chevron-right" size={18} color={color.textFaint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  h1: { fontSize: 30, fontFamily: font.heavy, letterSpacing: -0.6 },
  sub: { fontSize: 13, color: color.textFaint },
  inputWrap: { height: 46, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: 1, borderColor: color.lineStrong },
  input: { flex: 1, color: color.text, fontSize: 15, fontFamily: font.semibold, paddingVertical: 0 },
  chips: { gap: 8, paddingHorizontal: 16 },
  tools: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16 },
  tool: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
  toolText: { fontSize: 13, fontFamily: font.semibold, color: color.textMuted },
  card: { marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.lg, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  thumb: { width: 76, height: 76, borderRadius: radius.md, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  thumbImg: { width: 68, height: 68 },
  title: { fontSize: 15, fontFamily: font.bold, lineHeight: 20 },
  price: { fontSize: 18, fontFamily: font.heavy, letterSpacing: -0.3 },
  meta: { fontSize: 12, color: color.textFaint },
  spread: { fontSize: 12, fontFamily: font.bold, color: color.great },
});
