import { FlashList } from '@shopify/flash-list';
import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, StyleSheet, View } from 'react-native';
import { type Feed, type FeedAd, type FeedCard, type FeedFilters, fetchFeed, groupReposts, PAGE } from '../lib/api';
import { useStore } from '../lib/store';
import { color } from '../theme';
import { DealCard } from './DealCard';
import { Empty, Txt } from './ui';

interface Props {
  feed: Feed;
  filters: FeedFilters;
  tier: string | null;
  showLocked?: boolean;
  tierRank: (tier: string | null) => number;
  header: ReactElement;
  emptyTitle: string;
  emptyBody?: string;
  /** called after a pull-to-refresh so the header can refresh its counts too */
  onRefresh?: () => void;
}

/** Infinite, pull-to-refresh list of one feed; reposts by the same shop collapse into one card. */
export function FeedList({ feed, filters, tier, showLocked, tierRank, header, emptyTitle, emptyBody, onRefresh }: Props) {
  const [ads, setAds] = useState<FeedAd[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const req = useRef(0);
  const { settings, prefs } = useStore();
  // reload when this account changes its levels or comparison price
  const levelsKey = JSON.stringify(prefs?.deal_settings ?? {});

  const load = useCallback(async (offset: number) => {
    const id = ++req.current;
    try {
      const page = await fetchFeed(feed, filters, { tier, showLocked, offset });
      if (id !== req.current) return; // a newer filter change won
      setAds(prev => (offset === 0 ? page : [...prev, ...page]));
      setDone(page.length < PAGE);
      setError(null);
    } catch (e) {
      if (id === req.current) setError(String((e as Error).message ?? e));
    } finally {
      if (id === req.current) { setLoading(false); setRefreshing(false); }
    }
  }, [feed, filters, tier, showLocked, levelsKey]);

  useEffect(() => {
    setLoading(true);
    setDone(false);
    load(0);
  }, [load]);

  const cards: FeedCard[] = groupReposts(ads);

  return (
    <FlashList
      data={cards}
      keyExtractor={c => c.ad.id}
      renderItem={({ item }) => <DealCard card={item} tierRank={tierRank} basis={settings?.price_basis ?? 'low'} />}
      ItemSeparatorComponent={Gap}
      contentContainerStyle={styles.content}
      ListHeaderComponent={header}
      onEndReached={() => { if (!loading && !done && ads.length) load(ads.length); }}
      onEndReachedThreshold={0.6}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={color.accent} colors={[color.accent]} progressBackgroundColor={color.surface}
        onRefresh={() => { setRefreshing(true); load(0); onRefresh?.(); }} />}
      ListEmptyComponent={loading
        ? <View style={styles.center}><ActivityIndicator color={color.accent} /></View>
        : error
          ? <Empty icon="wifi-off" title="Couldn't load ads" body="Check your connection and pull down to try again." />
          : <Empty icon="search" title={emptyTitle} body={emptyBody} />}
      ListFooterComponent={ads.length && !done ? <View style={styles.center}><ActivityIndicator color={color.textFaint} /></View>
        : ads.length ? <Txt style={styles.end}>That's all for now</Txt> : null}
    />
  );
}

function Gap() {
  return <View style={{ height: 10 }} />;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  center: { paddingVertical: 32, alignItems: 'center' },
  end: { textAlign: 'center', color: color.textFaint, fontSize: 12, paddingVertical: 20 },
});
