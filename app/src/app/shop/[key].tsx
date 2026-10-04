import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Empty, Segmented, Txt } from '../../components/ui';
import { adminMergeProducts, adminSplitOffer, type CatalogItem, fetchCatalog, fetchShopProduct, fetchUsedFor, fetchWatches, type ShopOffer, unwatchProduct, watchProduct } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { ago, phoneDisplay, rs } from '../../lib/format';
import { color, font, radius } from '../../theme';

/** One product's price at every shop, cheapest first, with the shop's contacts. */
export default function ShopProductScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<{ item: CatalogItem | null; offers: ShopOffer[] } | null>(null);
  const [error, setError] = useState(false);
  const { isAdmin } = useAuth();
  const load = useCallback(() => { fetchShopProduct(key).then(setData).catch(() => setError(true)); }, [key]);

  useEffect(load, [load]);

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

        {inStock.map((o, i) => <OfferRow key={o.shop_id} offer={o} cheapest={i === 0 && inStock.length > 1} primary={i === 0} diff={cheapest ? o.price_lkr - cheapest : 0} admin={isAdmin} onChanged={load} />)}
        {out.length > 0 && <Txt style={styles.section}>Out of stock</Txt>}
        {out.map(o => <OfferRow key={o.shop_id} offer={o} cheapest={false} primary={false} diff={0} admin={isAdmin} onChanged={load} />)}

        {key.startsWith('phone:') && <UsedCard productKey={key} newPrice={cheapest} />}
        <WatchCard productKey={key} cheapest={cheapest} />
        {isAdmin && <MergeCard productKey={key} category={item?.category ?? null} />}

        <Txt style={styles.small}>
          Prices are read from each shop’s website once a day and can change. Check with the shop before you go.
        </Txt>
      </View>
    </ScrollView>
  );
}

/** Phones: what a used one goes for on ikman, with a way to see them. */
function UsedCard({ productKey, newPrice }: { productKey: string; newPrice: number | null }) {
  const [used, setUsed] = useState<Awaited<ReturnType<typeof fetchUsedFor>> | undefined>(undefined);
  useEffect(() => { fetchUsedFor(productKey).then(setUsed).catch(() => setUsed(null)); }, [productKey]);
  if (!used || (!used.median && !used.ads)) return null;
  const saving = used.median && newPrice ? newPrice - used.median : 0;
  return (
    <Pressable onPress={() => router.push({ pathname: '/search', params: { q: used.label } })} accessibilityRole="button"
      style={({ pressed }) => [styles.used, pressed && { opacity: 0.85 }]}>
      <Feather name="repeat" size={18} color={color.great} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt style={styles.watchText}>{used.median ? `Used on ikman: usually ${rs(used.median)}` : 'Used ones on ikman'}</Txt>
        <Txt style={styles.small}>
          {[used.low ? `cheapest working about ${rs(used.low)}` : null, `${used.ads} for sale now`,
            saving > 0 ? `${rs(saving)} less than new` : null].filter(Boolean).join(' · ')}
        </Txt>
      </View>
      <Feather name="chevron-right" size={18} color={color.textFaint} />
    </Pressable>
  );
}

const DROPS = [{ key: '0', label: 'Any drop' }, { key: '5', label: '5% less' }, { key: '10', label: '10% less' }];

/** "Tell me when it gets cheaper": a push alert on a new lowest price (or back in stock). */
function WatchCard({ productKey, cheapest }: { productKey: string; cheapest: number | null }) {
  const [watch, setWatch] = useState<{ target: number | null } | null | undefined>(undefined);
  const [drop, setDrop] = useState('0');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);

  useEffect(() => {
    fetchWatches().then(ws => {
      const w = ws.find(x => x.key === productKey);
      setWatch(w ? { target: w.target_price } : null);
    }).catch(() => setWatch(null));
  }, [productKey]);

  if (watch === undefined) return null;
  const target = cheapest && drop !== '0' ? Math.floor((cheapest * (100 - Number(drop))) / 100 / 100) * 100 : null;
  const act = async (fn: () => Promise<void>, next: { target: number | null } | null) => {
    setBusy(true); setErr(false);
    try { await fn(); setWatch(next); } catch { setErr(true); } finally { setBusy(false); }
  };

  if (watch) {
    return (
      <View style={styles.watch}>
        <View style={styles.watchRow}>
          <Feather name="bell" size={18} color={color.accent} />
          <Txt style={[styles.watchText, { flex: 1 }]}>
            {watch.target ? `Watching: alert when it’s ${rs(watch.target)} or less` : 'Watching: alert when it gets cheaper'}
          </Txt>
        </View>
        <Button label={busy ? 'Saving…' : 'Stop watching'} kind="secondary" disabled={busy} onPress={() => act(() => unwatchProduct(productKey), null)} />
        {err && <Txt style={styles.small}>Couldn’t save. Check your connection.</Txt>}
      </View>
    );
  }
  return (
    <View style={styles.watch}>
      <View style={styles.watchRow}>
        <Feather name="bell" size={18} color={color.textMuted} />
        <Txt style={[styles.watchText, { flex: 1 }]}>{cheapest ? 'Tell me when it gets cheaper' : 'Tell me when it’s back in stock'}</Txt>
      </View>
      {cheapest != null && (
        <Segmented label="How much cheaper" value={drop} items={DROPS} onChange={setDrop} accent={color.accent} onAccent={color.onAccent} />
      )}
      <Button kind="secondary" label={busy ? 'Saving…' : target ? `Watch: alert at ${rs(target)} or less` : 'Watch price'} icon="bell" disabled={busy}
        onPress={() => act(() => watchProduct(productKey, target), { target })} />
      {err && <Txt style={styles.small}>Couldn’t save. Check your connection.</Txt>}
    </View>
  );
}

/** Admin: this product is the same as another one (e.g. two names for the same earbuds). */
function MergeCard({ productKey, category }: { productKey: string; category: CatalogItem['category'] | null }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<CatalogItem[]>([]);
  const searching = q.trim().length >= 2;
  useEffect(() => {
    if (!searching) return;
    const t = setTimeout(() => {
      fetchCatalog(category, q, false, 'shops').then(r => setFound(r.filter(c => c.key !== productKey).slice(0, 6))).catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [q, searching, category, productKey]);
  const merge = (c: CatalogItem) => Alert.alert('Same product?', `Show these shops under “${c.title}” from now on.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Merge', onPress: () => adminMergeProducts(productKey, c.key)
      .then(() => router.replace({ pathname: '/shop/[key]', params: { key: c.key } }))
      .catch(e => Alert.alert('Couldn’t merge', String(e.message ?? e))) },
  ]);
  return (
    <View style={styles.admin}>
      <Txt style={styles.adminTitle}>Admin · same product as another one?</Txt>
      <TextInput value={q} onChangeText={setQ} placeholder="Search the other product" placeholderTextColor={color.textFaint}
        style={styles.adminInput} autoCorrect={false} />
      {(searching ? found : []).map(c => (
        <Pressable key={c.key} onPress={() => merge(c)} style={styles.adminRow} accessibilityRole="button">
          <Txt style={{ flex: 1 }} numberOfLines={1}>{c.title}</Txt>
          <Txt style={styles.small}>{c.shops_in_stock} shop{c.shops_in_stock === 1 ? '' : 's'}</Txt>
        </Pressable>
      ))}
    </View>
  );
}

function OfferRow({ offer: o, cheapest, primary, diff, admin, onChanged }: {
  offer: ShopOffer; cheapest: boolean; primary: boolean; diff: number; admin: boolean; onChanged: () => void;
}) {
  const split = () => Alert.alert('Not this product?', `${o.shop_name}’s listing will no longer be compared here.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => adminSplitOffer(o.shop_id, o.ext_id).then(onChanged)
      .catch(e => Alert.alert('Couldn’t remove', String(e.message ?? e))) },
  ]);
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
          {diff > 0 && <Txt style={styles.diff}>{rs(diff)} more than cheapest</Txt>}
        </View>
      </View>
      <View style={styles.actions}>
        {o.phone && (
          <Pressable onPress={call!} accessibilityRole="button" accessibilityLabel={`Call ${o.shop_name}`} style={[styles.action, primary && styles.callBtn]}>
            <Feather name="phone" size={16} color={primary ? color.onAccent : color.text} />
            <Txt style={[styles.actionText, primary && { color: color.onAccent }]}>{phoneDisplay(o.phone)}</Txt>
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
        {admin && (
          <Pressable onPress={split} accessibilityRole="button" accessibilityLabel={`Admin: ${o.shop_name}'s listing is not this product`}
            style={[styles.iconBtn, { marginLeft: 0 }]} hitSlop={4}>
            <Feather name="slash" size={16} color={color.damaged} />
          </Pressable>
        )}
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
  admin: { gap: 8, padding: 14, borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: color.lineStrong },
  adminTitle: { fontSize: 13, fontFamily: font.bold, color: color.textMuted },
  adminInput: { height: 42, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: color.surface, color: color.text, fontFamily: font.semibold },
  adminRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  watch: { gap: 12, padding: 14, borderRadius: radius.lg, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  watchRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  used: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.lg, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  watchText: { fontSize: 15, fontFamily: font.bold },
});
