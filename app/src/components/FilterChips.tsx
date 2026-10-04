import { router } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';
import type { Sort } from '../lib/api';
import { rsShort } from '../lib/format';
import { useStore } from '../lib/store';
import { Chip } from './ui';

const SORTS: { key: Sort; label: string }[] = [
  { key: 'newest', label: 'Newest first' },
  { key: 'best', label: 'Best deal first' },
  { key: 'price', label: 'Cheapest first' },
];

/** District / brand / price chips open the filter sheet; the sort chip cycles in place. */
export function FilterChips() {
  const { filters, setFilters } = useStore();
  const sortIdx = SORTS.findIndex(s => s.key === filters.sort);
  const price = filters.minPrice != null || filters.maxPrice != null
    ? `${filters.minPrice != null ? rsShort(filters.minPrice) : '0'} – ${filters.maxPrice != null ? rsShort(filters.maxPrice) : 'any'}`
    : 'Price';
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} style={styles.scroll}>
      <Chip icon="map-pin" label={filters.district ?? 'All of Sri Lanka'} trailing="chevron-down" active={!!filters.district}
        onPress={() => router.push('/filters')} />
      {filters.category !== 'gpu' && (
        <Chip label={filters.brands.length ? `${filters.brands.length} brand${filters.brands.length > 1 ? 's' : ''}` : 'Brand'}
          active={filters.brands.length > 0} onPress={() => router.push('/filters')} />
      )}
      <Chip label={price} active={price !== 'Price'} onPress={() => router.push('/filters')} />
      <Chip icon="arrow-down" label={SORTS[sortIdx < 0 ? 0 : sortIdx].label}
        onPress={() => setFilters({ ...filters, sort: SORTS[(sortIdx + 1) % SORTS.length].key })} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { marginHorizontal: -16 },
  row: { gap: 8, paddingHorizontal: 16 },
});
