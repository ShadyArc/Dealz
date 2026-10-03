import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Empty, Txt } from '../../components/ui';
import { type CatalogItem, fetchShopProduct, type ShopOffer } from '../../lib/api';
import { ago, phoneDisplay, rs } from '../../lib/format';
import { color, font, radius } from '../../theme';

/** One product's price at every shop, cheapest first, with the shop's contacts. */
export default function ShopProductScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<{ item: CatalogItem | null; offers: ShopOffer[] } | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => { fetchShopProduct(key).then(setData).catch(() => setError(true)); }, [key]);

  if (error) return <View style={[styles.fill, { paddingTop: insets.top + 60 }]}><Empty icon="wifi-off" title="Couldn’t load prices" body="Check your connection and try again." /></View>;
  if (!data) return <View style={[styles.fill, styles.center]}><ActivityIndicator color={color.accent} /></View>;

  const { item, offers } = data;
  const inStock = offers.filter(o => o.in_stock);
  const out = offers.filter(o => !o.in_stock);
  const cheapest = inStock[0]?.price_lkr ?? null;
  const title = item?.title ?? offers[0]?.title ?? 'Product';
  const image = item?.image ?? offers.find(o => o.image)?.image ?? null;
  const share = () => Share.share({
    message: `${title}: ${inStock.map(o => `${o.shop_name} ${rs(o.price_lkr)}`).join(', ')}${cheapest ? `\nCheapest at ${inStock[0].shop_name}` : ''}`,
  });

  return (
    <ScrollView style={styles.fill} contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
      <View style={styles.hero}>
        {image ? <Image source={image} style={styles.heroImg} contentFit="contain" transition={150} /> : <Feather name="box" size={56} color="#9AA3AF" />}
        <View style={[styles.topBar, { top: insets.top + 8 }]}>
          <Round icon="chevron-left" label="Back" onPress={() => router.back()} />
          <Round icon="share" label="Share prices" onPress={share} />
        </View>
      </View>

      <View style={styles.content}>
        <View style={{ gap: 4 }}>
          <Txt style={styles.title} accessibilityRole="header">{title}</Txt>
          <Txt style={styles.price}>{cheapest ? `from ${rs(cheapest)}` : 'Out of stock everywhere'}</Txt>
          <Txt style={styles.meta}>
            Brand new · {inStock.length} shop{inStock.length === 1 ? '' : 's'} in stock{out.length ? ` · ${out.length} out of stock` : ''}
          </Txt>
        </View>

        {inStock.map((o, i) => <OfferRow key={o.shop_id} offer={o} cheapest={i === 0 && inStock.length > 1} diff={cheapest ? o.price_lkr - cheapest : 0} />)}
        {out.length > 0 && <Txt style={styles.section}>Out of stock</Txt>}
        {out.map(o => <OfferRow key={o.shop_id} offer={o} cheapest={false} diff={0} />)}

        <Txt style={styles.small}>
          Prices are read from each shop’s website once a day and can change. Check with the shop before you go.
        </Txt>
      </View>
    </ScrollView>
  );
}

function OfferRow({ offer: o, cheapest, diff }: { offer: ShopOffer; cheapest: boolean; diff: number }) {
  const call = o.phone ? () => Linking.openURL(`tel:${o.phone}`) : null;
  const wa = o.whatsapp ? () => Linking.openURL(`https://wa.me/${o.whatsapp}?text=${encodeURIComponent(`Hi, is the ${o.title ?? 'item'} available? (${rs(o.price_lkr)} on your website)`)}`) : null;
  return (
    <View style={[styles.offer, cheapest && styles.offerBest, !o.in_stock && { opacity: 0.6 }]}>
      <View style={styles.offerTop}>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Txt style={styles.shop}>{o.shop_name}</Txt>
            {cheapest && <View style={styles.best}><Txt style={styles.bestText}>Cheapest</Txt></View>}
          </View>
          {o.note && <Txt style={styles.small} numberOfLines={2}>{o.note}</Txt>}
          <Txt style={styles.small}>{o.in_stock ? 'In stock' : 'Out of stock'} · checked {ago(o.seen_at)}</Txt>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Txt style={styles.offerPrice}>{rs(o.price_lkr)}</Txt>
          {diff > 0 && <Txt style={styles.diff}>+{rs(diff)}</Txt>}
        </View>
      </View>
      <View style={styles.actions}>
        {o.phone && (
          <Pressable onPress={call!} accessibilityRole="button" accessibilityLabel={`Call ${o.shop_name}`} style={[styles.action, styles.callBtn]}>
            <Feather name="phone" size={16} color={color.onAccent} />
            <Txt style={[styles.actionText, { color: color.onAccent }]}>{phoneDisplay(o.phone)}</Txt>
          </Pressable>
        )}
        {wa && (
          <Pressable onPress={wa} accessibilityRole="button" accessibilityLabel={`WhatsApp ${o.shop_name}`} style={styles.action}>
            <Feather name="message-circle" size={16} color={color.text} />
            <Txt style={styles.actionText}>WhatsApp</Txt>
          </Pressable>
        )}
        <Pressable onPress={() => Linking.openURL(o.url)} accessibilityRole="button" accessibilityLabel={`Open on ${o.shop_name}'s website`}
          style={styles.iconBtn} hitSlop={4}>
          <Feather name="external-link" size={16} color={color.textMuted} />
        </Pressable>
      </View>
    </View>
  );
}

function Round({ icon, label, onPress }: { icon: 'chevron-left' | 'share'; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.round} hitSlop={6}>
      <Feather name={icon} size={20} color={color.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  center: { alignItems: 'center', justifyContent: 'center' },
  hero: { height: 280, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  heroImg: { width: '80%', height: 230 },
  topBar: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', justifyContent: 'space-between' },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(11,13,16,0.7)', alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, gap: 12 },
  title: { fontSize: 20, fontFamily: font.bold, lineHeight: 26 },
  price: { fontSize: 30, fontFamily: font.heavy, letterSpacing: -0.8 },
  meta: { fontSize: 13, color: color.textFaint },
  section: { fontSize: 12, fontFamily: font.bold, color: color.textFaint, letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 8 },
  offer: { padding: 14, gap: 12, borderRadius: radius.lg, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  offerBest: { borderColor: color.great },
  offerTop: { flexDirection: 'row', gap: 12 },
  shop: { fontSize: 16, fontFamily: font.bold },
  best: { paddingHorizontal: 8, height: 20, borderRadius: radius.sm, backgroundColor: color.great, justifyContent: 'center' },
  bestText: { fontSize: 11, fontFamily: font.heavy, color: color.onGreat },
  offerPrice: { fontSize: 19, fontFamily: font.heavy, letterSpacing: -0.3 },
  diff: { fontSize: 12, fontFamily: font.semibold, color: color.textFaint },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  action: { height: 40, paddingHorizontal: 14, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: color.lineStrong },
  callBtn: { backgroundColor: color.accent, borderColor: color.accent },
  actionText: { fontSize: 14, fontFamily: font.bold, color: color.text },
  iconBtn: { marginLeft: 'auto', width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: color.lineStrong },
  small: { fontSize: 12, color: color.textFaint, lineHeight: 17 },
});
