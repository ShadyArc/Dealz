import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Chip, IconButton, SectionTitle, Txt } from '../components/ui';
import { fetchBrands, fetchDistricts } from '../lib/api';
import { EMPTY_FILTERS, useStore } from '../lib/store';
import { color, font, radius } from '../theme';

const ALL = 'All of Sri Lanka';
const SHOWN = 7;

/** District (the main filter), brand and price. Applies to Deals, Damaged and Suspicious. */
export default function FiltersScreen() {
  const insets = useSafeAreaInsets();
  const { filters, setFilters } = useStore();
  const [draft, setDraft] = useState(filters);
  const [districts, setDistricts] = useState<{ district: string; deals: number }[]>([]);
  const [brands, setBrands] = useState<{ brand: string; brand_label: string | null; deals: number }[]>([]);
  const [allDistricts, setAllDistricts] = useState(false);
  const [minText, setMinText] = useState(filters.minPrice?.toString() ?? '');
  const [maxText, setMaxText] = useState(filters.maxPrice?.toString() ?? '');

  useEffect(() => {
    fetchDistricts().then(setDistricts).catch(() => {});
    fetchBrands().then(setBrands).catch(() => {});
  }, []);

  const total = districts.reduce((n, d) => n + d.deals, 0);
  const list = [{ district: ALL, deals: total }, ...districts];
  const visible = allDistricts ? list : list.slice(0, SHOWN);
  const toNum = (s: string) => (s.replace(/[^0-9]/g, '') ? Number(s.replace(/[^0-9]/g, '')) : null);
  const apply = () => {
    setFilters({ ...draft, minPrice: toNum(minText), maxPrice: toNum(maxText) });
    router.back();
  };

  return (
    <View style={[styles.sheet, { paddingTop: insets.top + 8 }]}>
      <View style={styles.top}>
        <Txt style={styles.h2} accessibilityRole="header">Filters</Txt>
        <IconButton icon="x" label="Close" onPress={() => router.back()} />
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel="District">
          <SectionTitle>District</SectionTitle>
          {visible.map(d => {
            const value = d.district === ALL ? null : d.district;
            const on = draft.district === value;
            return (
              <Pressable key={d.district} onPress={() => setDraft({ ...draft, district: value })}
                accessibilityRole="radio" accessibilityState={{ checked: on }} style={[styles.row, on && styles.rowOn]}>
                <Feather name={on ? 'check-circle' : 'circle'} size={20} color={on ? color.accent : color.textFaint} />
                <Txt style={styles.rowName}>{d.district}</Txt>
                <Txt style={styles.rowCount}>{d.deals} deals</Txt>
              </Pressable>
            );
          })}
          {!allDistricts && list.length > SHOWN && (
            <Pressable onPress={() => setAllDistricts(true)} accessibilityRole="button" style={styles.more}>
              <Txt style={styles.moreText}>Show all {districts.length} districts</Txt>
            </Pressable>
          )}
        </View>

        <View style={styles.group}>
          <SectionTitle>Brand</SectionTitle>
          <View style={styles.wrap}>
            {brands.map(b => {
              const on = draft.brands.includes(b.brand);
              return (
                <Chip key={b.brand} label={`${b.brand_label ?? b.brand} ${b.deals}`} active={on}
                  onPress={() => setDraft({ ...draft, brands: on ? draft.brands.filter(x => x !== b.brand) : [...draft.brands, b.brand] })} />
              );
            })}
          </View>
        </View>

        <View style={styles.group}>
          <SectionTitle>Price (Rs)</SectionTitle>
          <View style={styles.prices}>
            <View style={styles.priceBox}>
              <Txt style={styles.label} nativeID="min">Min</Txt>
              <TextInput accessibilityLabelledBy="min" value={minText} onChangeText={setMinText} keyboardType="number-pad"
                placeholder="Any" placeholderTextColor={color.textFaint} style={styles.input} />
            </View>
            <View style={styles.priceBox}>
              <Txt style={styles.label} nativeID="max">Max</Txt>
              <TextInput accessibilityLabelledBy="max" value={maxText} onChangeText={setMaxText} keyboardType="number-pad"
                placeholder="Any" placeholderTextColor={color.textFaint} style={styles.input} />
            </View>
          </View>
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
        <View style={{ flex: 1 }}>
          <Button kind="secondary" label="Reset" onPress={() => { setDraft({ ...EMPTY_FILTERS, sort: draft.sort }); setMinText(''); setMaxText(''); }} />
        </View>
        <View style={{ flex: 2 }}>
          <Button label="Show deals" onPress={apply} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: color.surface },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 8 },
  h2: { fontSize: 22, fontFamily: font.heavy },
  body: { paddingHorizontal: 16, paddingBottom: 24, gap: 24 },
  group: { gap: 6 },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: 'transparent' },
  rowOn: { backgroundColor: '#2A1A0C', borderColor: color.accentLine },
  rowName: { flex: 1, fontSize: 15, fontFamily: font.semibold },
  rowCount: { fontSize: 13, color: color.textFaint },
  more: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  moreText: { color: color.accent, fontFamily: font.bold, fontSize: 14 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  prices: { flexDirection: 'row', gap: 10, marginTop: 4 },
  priceBox: { flex: 1, gap: 4 },
  label: { fontSize: 12, color: color.textFaint },
  input: { height: 48, borderRadius: radius.md, borderWidth: 1, borderColor: color.lineStrong, backgroundColor: color.bg, color: color.text, paddingHorizontal: 12, fontSize: 15, fontFamily: font.semibold },
  footer: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line },
});
