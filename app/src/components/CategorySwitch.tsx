import { Feather } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Category } from '../lib/api';
import { useStore } from '../lib/store';
import { color, font } from '../theme';
import { Txt } from './ui';

const ITEMS: { key: Category; label: string; icon: 'smartphone' | 'cpu' }[] = [
  { key: 'phone', label: 'Phones', icon: 'smartphone' },
  { key: 'gpu', label: 'Graphics cards', icon: 'cpu' },
];

/** Phones or graphics cards: shared by Deals and Damaged (it's part of the feed filters). */
export function CategorySwitch() {
  const { filters, setFilters } = useStore();
  const current = filters.category ?? 'phone';
  return (
    <View style={styles.row} accessibilityRole="tablist" accessibilityLabel="What to show">
      {ITEMS.map(it => {
        const on = it.key === current;
        return (
          <Pressable key={it.key} accessibilityRole="tab" accessibilityState={{ selected: on }}
            onPress={() => !on && setFilters({ ...filters, category: it.key, brands: [] })}
            style={[styles.pill, on && styles.pillOn]}>
            <Feather name={it.icon} size={14} color={on ? color.bg : color.textMuted} />
            <Txt style={[styles.label, { color: on ? color.bg : color.textMuted }]}>{it.label}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: color.line },
  pillOn: { backgroundColor: color.text, borderColor: color.text },
  label: { fontSize: 13, fontFamily: font.bold },
});
