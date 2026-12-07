import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CategorySwitch } from '../../components/CategorySwitch';
import { FeedList } from '../../components/FeedList';
import { FilterChips } from '../../components/FilterChips';
import { Segmented, Txt } from '../../components/ui';
import { fetchFeedCounts } from '../../lib/api';
import { DEFAULT_DAMAGED_TIERS, useStore } from '../../lib/store';
import { color, font } from '../../theme';

/** Defective phones only, by how far below the clean (working) market price they are. */
export default function DamagedScreen() {
  const insets = useSafeAreaInsets();
  const { filters, settings } = useStore();
  const tiers = useMemo(() => [...(settings?.damaged_tiers ?? DEFAULT_DAMAGED_TIERS)].sort((a, b) => a.minPct - b.minPct), [settings]);
  const showLocked = settings?.show_locked ?? false;
  const [level, setLevel] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const current = level ?? tiers[0]?.name ?? 'Slightly low';
  const isGpu = filters.category === 'gpu';
  const things = isGpu ? 'Graphics cards' : 'Phones';

  const refreshCounts = useCallback(() => {
    fetchFeedCounts(filters, showLocked).then(c => {
      const damaged = c.damaged ?? {};
      setCounts(Object.fromEntries([['all', damaged.all ?? 0], ...tiers.map(t => [t.name, damaged[t.name] ?? 0])]));
    }).catch(() => {});
  }, [filters, tiers, showLocked]);
  useEffect(refreshCounts, [refreshCounts]);

  const range = (i: number) => {
    const next = tiers[i + 1];
    return next ? `${tiers[i].minPct}–${next.minPct}%` : `${tiers[i].minPct}%+`;
  };

  const header = (
    <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
      <View>
        <Txt style={styles.h1} accessibilityRole="header">Damaged</Txt>
        <Txt style={styles.sub}>
          {settings?.damaged_min_severity === 'minor' ? `${things} with any fault` : settings?.damaged_min_severity === 'critical' ? `Dead${isGpu ? '' : ', locked'} or for-parts ${things.toLowerCase()}` : `${things} with a real fault`}, priced against working ones
        </Txt>
      </View>
      <CategorySwitch />
      <FilterChips />
      <Segmented label="How far below market" value={current} onChange={setLevel} accent={color.damaged} onAccent={color.onDamaged}
        items={tiers.map((t, i) => ({ key: t.name, label: t.name, sub: counts[t.name] != null ? `${range(i)} · ${counts[t.name]}` : range(i) }))} />
      {!isGpu && (
        <View style={styles.lockRow}>
          <Txt style={styles.sub}>{showLocked ? 'Locked and blacklisted phones shown' : 'Locked and blacklisted phones hidden'}</Txt>
          <Pressable onPress={() => router.navigate('/settings')} accessibilityRole="link" hitSlop={10}>
            <Txt style={styles.link}>Change</Txt>
          </Pressable>
        </View>
      )}
    </View>
  );

  return (
    <FeedList feed="damaged" filters={filters} tier={current} showLocked={showLocked} tierRank={() => 2} header={header}
      onRefresh={refreshCounts}
      emptyTitle="Nothing here yet"
      emptyBody="Faults are found by reading each ad's description, so this fills up as ad pages are checked." />
  );
}

const styles = StyleSheet.create({
  header: { gap: 14, paddingBottom: 12 },
  h1: { fontSize: 30, fontFamily: font.heavy, letterSpacing: -0.6 },
  sub: { fontSize: 13, color: color.textFaint },
  lockRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  link: { color: color.accent, fontFamily: font.bold, fontSize: 13 },
});
