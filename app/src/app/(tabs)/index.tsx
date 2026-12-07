import { Feather } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CategorySwitch } from '../../components/CategorySwitch';
import { FeedList } from '../../components/FeedList';
import { FilterChips } from '../../components/FilterChips';
import { IconButton, Segmented, Txt } from '../../components/ui';
import { fetchFeedCounts, fetchLastCheck } from '../../lib/api';
import { ago } from '../../lib/format';
import { DEFAULT_DEAL_TIERS, tiersDesc, useStore } from '../../lib/store';
import { color, font } from '../../theme';

export default function DealsScreen() {
  const insets = useSafeAreaInsets();
  const { filters, settings } = useStore();
  const tiers = useMemo(() => tiersDesc(settings?.deal_tiers ?? DEFAULT_DEAL_TIERS), [settings]);
  const [tier, setTier] = useState('all');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [suspicious, setSuspicious] = useState(0);
  const [lastCheck, setLastCheck] = useState<string | null>(null);

  // One request for every count (deal levels and suspicious), and "updated x ago" on its own on
  // focus: the database is small and slows right down when the app sends many requests at once.
  const refreshCounts = useCallback(() => {
    fetchFeedCounts(filters).then(c => {
      const deals = c.deals ?? {};
      setCounts(Object.fromEntries([['all', deals.all ?? 0], ...tiers.map(t => [t.name, deals[t.name] ?? 0])]));
      setSuspicious(c.suspicious?.all ?? 0);
    }).catch(() => {});
  }, [filters, tiers]);
  useEffect(refreshCounts, [refreshCounts]);
  const refreshLastCheck = useCallback(() => { fetchLastCheck().then(setLastCheck).catch(() => {}); }, []);
  useFocusEffect(refreshLastCheck);
  const refreshHeader = useCallback(() => { refreshCounts(); refreshLastCheck(); }, [refreshCounts, refreshLastCheck]);

  const rank = useCallback((t: string | null) => Math.max(0, tiers.findIndex(x => x.name === t)), [tiers]);

  const header = (
    <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
      <View style={styles.titleRow}>
        <View style={{ flex: 1 }}>
          <Txt style={styles.h1} accessibilityRole="header">Deals</Txt>
          <Txt style={styles.sub}>
            {counts.all != null ? `${counts.all} deal${counts.all === 1 ? '' : 's'}` : 'Loading…'}
            {lastCheck ? ` · updated ${ago(lastCheck)}` : ''}
          </Txt>
        </View>
        <IconButton icon="search" label="Search ads" onPress={() => router.push('/search')} />
      </View>
      <CategorySwitch />
      <FilterChips />
      <Segmented label="Deal level" value={tier} onChange={setTier} accent={color.text} onAccent={color.bg}
        items={[{ key: 'all', label: 'All', sub: counts.all }, ...tiers.map(t => ({ key: t.name, label: t.name, sub: counts[t.name] }))]} />
      {suspicious > 0 && (
        <Pressable onPress={() => router.push('/suspicious')} accessibilityRole="button" style={styles.warn}>
          <Feather name="alert-triangle" size={16} color={color.warn} />
          <Txt style={styles.warnText}>{suspicious} suspicious ads, over {settings?.suspicious_cutoff_pct ?? 45}% below market</Txt>
          <Feather name="chevron-right" size={16} color={color.warn} />
        </Pressable>
      )}
    </View>
  );

  return (
    <FeedList feed="deals" filters={filters} tier={tier === 'all' ? null : tier} tierRank={rank} header={header}
      onRefresh={refreshHeader}
      emptyTitle="No deals match"
      emptyBody={filters.district || filters.brands.length || filters.maxPrice != null ? 'Try another district, brand or price.'
        : filters.category === 'gpu' ? 'Graphics card deals show up here once enough ads of a card are in to know its usual price.'
        : 'New deals show up here as ikman ads come in.'} />
  );
}

const styles = StyleSheet.create({
  header: { gap: 14, paddingBottom: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  h1: { fontSize: 30, fontFamily: font.heavy, letterSpacing: -0.6 },
  sub: { fontSize: 13, color: color.textFaint, marginTop: 2 },
  warn: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, backgroundColor: color.warnBg, borderWidth: 1, borderColor: color.warnLine },
  warnText: { flex: 1, color: color.warn, fontSize: 13, fontFamily: font.semibold },
});
