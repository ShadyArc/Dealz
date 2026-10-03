import { Feather } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DealCard } from '../components/DealCard';
import { Chip, Empty, Txt } from '../components/ui';
import { type FeedAd, groupReposts, PAGE, searchAds, searchWords, type Sort } from '../lib/api';
import { DEFAULT_DEAL_TIERS, tiersDesc, useStore } from '../lib/store';
import { color, font, radius } from '../theme';

const SORTS: { key: Sort; label: string }[] = [
  { key: 'best', label: 'Best price vs market' },
  { key: 'price', label: 'Cheapest first' },
  { key: 'newest', label: 'Newest first' },
];

/** Search every phone ad by title ("iphone 13 pro 256", "pixel 8"), not just the deals. */
export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const { settings } = useStore();
  const tiers = useMemo(() => tiersDesc(settings?.deal_tiers ?? DEFAULT_DEAL_TIERS), [settings]);
  const { q: initialQ } = useLocalSearchParams<{ q?: string }>();
  const [q, setQ] = useState(initialQ ?? '');
  const [dealsOnly, setDealsOnly] = useState(false);
  const [sort, setSort] = useState<Sort>('best');
  const [ads, setAds] = useState<FeedAd[]>([]);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const req = useRef(0);
  const hasWords = searchWords(q).length > 0;

  const load = async (offset: number) => {
    const id = ++req.current;
    setLoading(true);
    try {
      const page = await searchAds(q, { dealsOnly, sort, offset });
      if (id !== req.current) return;
      setAds(prev => (offset === 0 ? page : [...prev, ...page]));
      setDone(page.length < PAGE);
      setError(null);
    } catch (e) {
      if (id === req.current) setError(String((e as Error).message ?? e));
    } finally {
      if (id === req.current) setLoading(false);
    }
  };

  // search as you type, after a short pause
  useEffect(() => {
    if (!hasWords) { req.current++; setAds([]); setDone(true); setLoading(false); return; }
    const t = setTimeout(() => load(0), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, dealsOnly, sort]);

  const rank = (t: string | null) => Math.max(0, tiers.findIndex(x => x.name === t));
  const sortIdx = SORTS.findIndex(s => s.key === sort);

  return (
    <View style={[styles.fill, { paddingTop: insets.top + 8 }]}>
      <View style={styles.bar}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" style={styles.back} hitSlop={6}>
          <Feather name="chevron-left" size={22} color={color.text} />
        </Pressable>
        <View style={styles.inputWrap}>
          <Feather name="search" size={18} color={color.textFaint} />
          <TextInput value={q} onChangeText={setQ} autoFocus placeholder="Search phones, e.g. iPhone 13 Pro 256"
            placeholderTextColor={color.textFaint} style={styles.input} returnKeyType="search" autoCorrect={false}
            accessibilityLabel="Search phones" />
          {q.length > 0 && (
            <Pressable onPress={() => setQ('')} accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={10}>
              <Feather name="x-circle" size={18} color={color.textFaint} />
            </Pressable>
          )}
        </View>
      </View>
      <View style={styles.chips}>
        <Chip label="All ads" active={!dealsOnly} onPress={() => setDealsOnly(false)} />
        <Chip label="Deals only" active={dealsOnly} onPress={() => setDealsOnly(true)} />
        <Chip icon="arrow-down" label={SORTS[sortIdx].label} onPress={() => setSort(SORTS[(sortIdx + 1) % SORTS.length].key)} />
      </View>

      <FlashList
        data={groupReposts(ads)}
        keyExtractor={c => c.ad.id}
        renderItem={({ item }) => <DealCard card={item} tierRank={rank} basis={settings?.price_basis ?? 'low'} />}
        ItemSeparatorComponent={Gap}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onEndReached={() => { if (!loading && !done && ads.length) load(ads.length); }}
        onEndReachedThreshold={0.6}
        ListEmptyComponent={!hasWords
          ? <Empty icon="search" title="Search all phone ads" body="Type a brand, model or storage. Each result shows how its price compares with the usual price." />
          : loading ? <View style={styles.center}><ActivityIndicator color={color.accent} /></View>
          : error ? <Empty icon="wifi-off" title="Search failed" body="Check your connection and try again." />
          : <Empty icon="search" title="No ads found" body={dealsOnly ? 'Nothing below market right now. Try "All ads".' : 'Try fewer or different words.'} />}
        ListFooterComponent={ads.length && !done ? <View style={styles.center}><ActivityIndicator color={color.textFaint} /></View> : null}
      />
    </View>
  );
}

function Gap() {
  return <View style={{ height: 10 }} />;
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  inputWrap: { flex: 1, height: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: 1, borderColor: color.lineStrong },
  input: { flex: 1, color: color.text, fontSize: 16, fontFamily: font.semibold, paddingVertical: 0 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  center: { paddingVertical: 32, alignItems: 'center' },
});
