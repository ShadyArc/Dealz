import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, Pressable, ScrollView, Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MarketBar } from '../../components/MarketBar';
import { Button, Card, Empty, TierBadge, Txt } from '../../components/ui';
import { type AdDetail, type CatalogItem, fetchAd, fetchNewPrice, fetchSellerContact, type Market, type SellerContact } from '../../lib/api';
import { ago, cleanTitle, humanize, phoneDisplay, phoneIntl, photoUrl, rs, rsGap } from '../../lib/format';
import { DEFAULT_DEAL_TIERS, tiersDesc, useStore } from '../../lib/store';
import { color, font, radius } from '../../theme';

type Loaded = { ad: AdDetail; market: Market | null; history: { seen_at: string; price_lkr: number | null }[] };

// keyword-pass notes; AI notes are shown as written
const SOFT_NOTES: Record<string, string> = { 'parts replaced': 'Some parts were replaced', 'no bill / box': 'No bill or box' };

export default function AdScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { settings } = useStore();
  const tiers = useMemo(() => tiersDesc(settings?.deal_tiers ?? DEFAULT_DEAL_TIERS), [settings]);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState(0);

  const [newPrice, setNewPrice] = useState<CatalogItem | null>(null);
  useEffect(() => {
    fetchAd(id).then(d => {
      setData(d);
      if (d.ad.category_id !== 9021) fetchNewPrice(d.ad.brand, d.ad.model, d.ad.storage_gb).then(setNewPrice).catch(() => {});
    }).catch(e => setError(String(e.message ?? e)));
  }, [id]);

  if (error) return <View style={[styles.fill, { paddingTop: insets.top + 60 }]}><Empty icon="wifi-off" title="Couldn't load this ad" body="Check your connection and try again." /></View>;
  if (!data) return <View style={[styles.fill, styles.center]}><ActivityIndicator color={color.accent} /></View>;

  const { ad, market, history } = data;
  const photos = ad.image_ids.map(pid => photoUrl(ad.image_base, ad.slug, pid, 620, 465)).filter((u): u is string => !!u);
  const place = ad.location_city ? `${ad.location_city}, ${ad.location_district}` : ad.location_district;
  const pct = ad.pct_below_median;
  const checked = !!ad.detail_fetched_at;
  const isGpu = ad.category_id === 9021;
  const noun = isGpu ? 'card' : 'phone';
  // "rtx-3060-ti" -> "RTX 3060 Ti"
  const chip = ad.model?.split('-').map(w => (/^(ti|super)$/.test(w) ? w[0].toUpperCase() + w.slice(1) : w.toUpperCase())).join(' ');
  const specs = [
    ...(isGpu ? [
      ['Chip', chip ? `${humanize(ad.brand)} ${chip}` : 'Not recognised'],
      ['Memory', ad.storage_gb ? `${ad.storage_gb} GB` : 'Not stated'],
      ...(ad.attrs?.Brand && ad.attrs.Brand !== 'Other brand' ? [['Card maker', ad.attrs.Brand] as [string, string]] : []),
    ] as [string, string][] : [
      ['Brand', humanize(ad.brand)],
      ['Model', ad.attrs?.Model ?? humanize(ad.model)],
      ['Storage', ad.storage_gb ? `${ad.storage_gb >= 1024 ? ad.storage_gb / 1024 + ' TB' : ad.storage_gb + ' GB'}` : 'Not stated'],
    ] as [string, string][]),
    ['Condition', ad.condition === 'new' ? 'Listed as Brand New' : ad.condition === 'refurbished' ? 'Refurbished' : 'Used'],
    ...(ad.attrs?.RAM ? [['RAM (seller)', ad.attrs.RAM] as [string, string]] : []),
    ...(ad.view_count != null ? [['Views on ikman', String(ad.view_count)] as [string, string]] : []),
  ].filter(([, v]) => v) as [string, string][];

  const share = () => Share.share({ message: `${ad.title} · ${rs(ad.price_lkr)}${pct != null ? ` (${pct.toFixed(0)}% below market)` : ''}\n${ad.url}` });

  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={{ paddingBottom: 110 + insets.bottom }}>
        <View style={{ height: width * 0.72, backgroundColor: color.photo }}>
          {photos.length ? (
            <FlatList data={photos} horizontal pagingEnabled showsHorizontalScrollIndicator={false} keyExtractor={u => u}
              onMomentumScrollEnd={e => setPhoto(Math.round(e.nativeEvent.contentOffset.x / width))}
              renderItem={({ item }) => <Image source={item} style={{ width, height: width * 0.72 }} contentFit="cover" transition={150} />} />
          ) : (
            <View style={styles.center}><Feather name={isGpu ? 'cpu' : 'smartphone'} size={56} color="#4A5464" /></View>
          )}
          <View style={[styles.topBar, { top: insets.top + 8 }]}>
            <RoundButton icon="chevron-left" label="Back" onPress={() => router.back()} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <RoundButton icon="external-link" label="Open the original ad on ikman" onPress={() => Linking.openURL(ad.url)} />
              <RoundButton icon="share" label="Share" onPress={share} />
            </View>
          </View>
          {photos.length > 1 && <Txt style={styles.counter}>{photo + 1} / {photos.length}</Txt>}
        </View>

        <View style={styles.content}>
          {ad.status === 'removed' && (
            <View style={styles.gone}><Feather name="slash" size={16} color={color.damaged} /><Txt style={{ color: color.damaged, fontFamily: font.semibold }}>No longer on ikman (sold or expired)</Txt></View>
          )}
          <View style={{ gap: 6 }}>
            {ad.feed === 'deals' && ad.tier && pct != null && (
              <TierBadge tier={ad.tier} rank={Math.max(0, tiers.findIndex(t => t.name === ad.tier))} label={`${ad.tier} · ${pct.toFixed(1)}%${rsGap(market?.median, ad.price_lkr) ? ` (${rsGap(market?.median, ad.price_lkr)})` : ''} below market`} />
            )}
            {ad.feed === 'suspicious' && pct != null && (
              <View style={styles.sus}><Txt style={styles.susText}>Suspicious · {pct.toFixed(1)}%{rsGap(market?.median, ad.price_lkr) ? ` (${rsGap(market?.median, ad.price_lkr)})` : ''} below market</Txt></View>
            )}
            <Txt style={styles.title} accessibilityRole="header">{cleanTitle(ad.title)}</Txt>
            <Txt style={styles.price}>{rs(ad.price_lkr)}</Txt>
            <Txt style={styles.meta}>
              {[place, ad.shop_name ? `${ad.shop_name} (shop)` : 'Private seller', ad.posted_at ? `posted ${ago(ad.posted_at)}` : `seen ${ago(ad.first_seen_at)}`].filter(Boolean).join(' · ')}
            </Txt>
          </View>

          {newPrice?.min_price != null && (
            <Pressable onPress={() => router.push({ pathname: '/shop/[key]', params: { key: newPrice.key } })} accessibilityRole="button"
              style={({ pressed }) => [styles.newPrice, pressed && { opacity: 0.8 }]}>
              <Feather name="shopping-bag" size={18} color={color.accent} />
              <View style={{ flex: 1 }}>
                <Txt style={styles.newPriceText}>Brand new in shops: from {rs(newPrice.min_price)}</Txt>
                <Txt style={styles.small}>at {newPrice.cheapest_shop} · {newPrice.shops_in_stock} shop{newPrice.shops_in_stock === 1 ? '' : 's'}
                  {ad.price_lkr && newPrice.min_price > ad.price_lkr ? ` · this one is ${rs(newPrice.min_price - ad.price_lkr)} less` : ''}</Txt>
              </View>
              <Feather name="chevron-right" size={18} color={color.textFaint} />
            </Pressable>
          )}

          {market && ad.price_lkr != null ? (
            <Card style={{ gap: 12 }}>
              <View style={{ gap: 2 }}>
                <Txt style={styles.cardTitle}>Usual price for a used {market.label}</Txt>
                <Txt style={styles.cardValue}>{rs(market.median)}</Txt>
              </View>
              <MarketBar price={ad.price_lkr} median={market.median} p25={market.p25} p75={market.p75} sellers={market.sample_size} />
              {market.low_price != null && (
                <View style={styles.between}>
                  <Txt style={styles.small}>Cheapest working ones go for about</Txt>
                  <Txt style={[styles.small, { fontFamily: font.bold, color: color.textSoft }]}>{rs(market.low_price)}</Txt>
                </View>
              )}
              {market.shop_median != null && (
                <View style={styles.between}>
                  <Txt style={styles.small}>Shops usually ask</Txt>
                  <Txt style={[styles.small, { fontFamily: font.bold, color: color.textSoft }]}>{rs(market.shop_median)}</Txt>
                </View>
              )}
              <Txt style={styles.small}>
                Based on what people are asking for this {noun} right now. Shop prices are counted without their warranty markup.
                {ad.feed === 'damaged' ? " This one has a fault, so it's compared with working ones." : ''}
              </Txt>
            </Card>
          ) : (
            <Card><Txt style={styles.small}>Not enough ads for this exact {noun} yet to tell its usual price.</Txt></Card>
          )}

          <Card style={{ gap: 10 }}>
            <Txt style={styles.cardTitle}>What we checked</Txt>
            {!checked && <Check icon="clock" tint={color.textFaint} text="Only the title has been checked so far. The full description is checked shortly." />}
            {checked && ad.llm_checked_at && <Check icon="cpu" tint={color.accent} text="We read the whole ad for faults" />}
            {ad.defect_reasons.length > 0
              ? ad.defect_reasons.map(r => ad.feed === 'damaged'
                ? <Check key={r} icon="alert-octagon" tint={color.damaged} text={`Seller mentions: ${r}`} />
                : <Check key={r} icon="alert-triangle" tint={color.warn} text={`Seller mentions: ${r} (small issue)`} />)
              : checked && <Check icon="check" tint={color.great}
                  text={ad.llm_checked_at ? 'No faults, locks or fakes mentioned' : 'No faults, locks or fakes mentioned in the title'} />}
            {ad.soft_notes.map(n => <Check key={n} icon="info" tint={color.textMuted} text={SOFT_NOTES[n] ?? n.charAt(0).toUpperCase() + n.slice(1)} />)}
            {ad.condition === 'new' && <Check icon="info" tint={color.textMuted} text={`Listed as Brand New but priced like a used ${noun}. Ask if it's really new.`} />}
            {ad.brand === 'google' && <Check icon="alert-triangle" tint={color.warn} text="Imported Pixels are often carrier-locked. Ask the seller before you go." />}
          </Card>

          <View>
            {specs.map(([k, v], i) => (
              <View key={k} style={[styles.spec, i < specs.length - 1 && styles.specLine]}>
                <Txt style={styles.specK}>{k}</Txt><Txt style={styles.specV}>{v}</Txt>
              </View>
            ))}
          </View>

          {history.length > 1 && (
            <Card style={{ gap: 8 }}>
              <Txt style={styles.cardTitle}>Price changes</Txt>
              {history.map(h => (
                <View key={h.seen_at} style={styles.between}>
                  <Txt style={styles.small}>{new Date(h.seen_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</Txt>
                  <Txt style={styles.cardValue}>{rs(h.price_lkr)}</Txt>
                </View>
              ))}
            </Card>
          )}

          {ad.description ? (
            <View style={{ gap: 8 }}>
              <Txt style={styles.cardTitle}>Description</Txt>
              <Txt style={styles.desc} selectable>{ad.description}</Txt>
            </View>
          ) : null}
        </View>
      </ScrollView>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]}>
        {ad.status === 'removed'
          ? <Txt style={[styles.small, { textAlign: 'center', paddingVertical: 8 }]}>This {noun} is no longer for sale on ikman.</Txt>
          : <ContactBar id={ad.id} />}
      </View>
    </View>
  );
}

/** Contact the seller without leaving the app. Numbers are read live from ikman on tap, never stored. */
function ContactBar({ id }: { id: string }) {
  const [state, setState] = useState<SellerContact | 'idle' | 'loading'>('idle');
  const load = async () => { setState('loading'); setState(await fetchSellerContact(id)); };

  if (state === 'idle' || state === 'loading') {
    return <Button label={state === 'loading' ? 'Getting the number…' : 'Show seller’s number'} icon="phone" disabled={state === 'loading'} onPress={load} />;
  }
  if (state.kind !== 'ok' || !state.numbers.length) {
    const text = state.kind === 'gone' ? 'This ad was just taken down on ikman, so the phone may be sold.'
      : state.kind === 'limit' ? 'You’ve looked up a lot of numbers. Try again in a little while.'
      : state.kind === 'ok' ? 'The seller didn’t list a number. Tap ↗ at the top to message them on ikman.'
      : 'Couldn’t get the number. Check your connection.';
    return (
      <View style={{ gap: 10 }}>
        <Txt style={[styles.small, { textAlign: 'center' }]}>{text}</Txt>
        {state.kind === 'error' && <Button label="Try again" kind="secondary" onPress={load} />}
      </View>
    );
  }
  return (
    <View style={{ gap: 10 }}>
      {state.numbers.map(n => (
        <View key={n.number} style={styles.contactRow}>
          <View style={{ flex: 1 }}>
            <Txt style={styles.phone} selectable>{phoneDisplay(n.number)}</Txt>
            <Txt style={styles.small}>{n.verified ? 'Seller · verified by ikman' : 'Seller'}</Txt>
          </View>
          <Pressable onPress={() => Linking.openURL(`https://wa.me/${phoneIntl(n.number)}`)} accessibilityRole="button"
            accessibilityLabel={`WhatsApp ${phoneDisplay(n.number)}`} style={styles.contactBtn}>
            <Feather name="message-circle" size={20} color={color.text} />
          </Pressable>
          <Pressable onPress={() => Linking.openURL(`tel:${n.number}`)} accessibilityRole="button"
            accessibilityLabel={`Call ${phoneDisplay(n.number)}`} style={[styles.contactBtn, styles.callBtn]}>
            <Feather name="phone" size={20} color={color.onAccent} />
          </Pressable>
        </View>
      ))}
    </View>
  );
}

function RoundButton({ icon, label, onPress }: { icon: 'chevron-left' | 'share' | 'external-link'; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.round} hitSlop={6}>
      <Feather name={icon} size={20} color={color.text} />
    </Pressable>
  );
}

function Check({ icon, tint, text }: { icon: 'check' | 'cpu' | 'clock' | 'alert-octagon' | 'alert-triangle' | 'info'; tint: string; text: string }) {
  return (
    <View style={styles.check}>
      <Feather name={icon} size={17} color={tint} style={{ marginTop: 1 }} />
      <Txt style={[styles.checkText, tint === color.warn && { color: color.warn }]}>{text}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  topBar: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', justifyContent: 'space-between' },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(11,13,16,0.7)', alignItems: 'center', justifyContent: 'center' },
  counter: { position: 'absolute', right: 12, bottom: 12, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden', backgroundColor: 'rgba(11,13,16,0.75)', fontSize: 12, fontFamily: font.bold, color: color.textSoft },
  content: { padding: 16, gap: 14 },
  gone: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: radius.md, backgroundColor: color.damagedSoft },
  sus: { alignSelf: 'flex-start', height: 26, paddingHorizontal: 10, borderRadius: radius.sm, borderWidth: 1, borderColor: color.warn, justifyContent: 'center' },
  susText: { color: color.warn, fontFamily: font.heavy, fontSize: 13 },
  title: { fontSize: 19, fontFamily: font.bold, lineHeight: 25 },
  price: { fontSize: 32, fontFamily: font.heavy, letterSpacing: -0.8 },
  meta: { fontSize: 13, color: color.textFaint },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  cardTitle: { fontSize: 13, fontFamily: font.bold, color: color.textMuted, flexShrink: 1 },
  cardValue: { fontSize: 24, fontFamily: font.heavy, letterSpacing: -0.4 },
  small: { fontSize: 12, color: color.textFaint, lineHeight: 18 },
  newPrice: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.lg, backgroundColor: color.surface, borderWidth: 1, borderColor: color.accentLine },
  newPriceText: { fontSize: 14, fontFamily: font.bold },
  contactRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  phone: { fontSize: 20, fontFamily: font.heavy, letterSpacing: 0.3 },
  contactBtn: { width: 50, height: 50, borderRadius: 25, borderWidth: 1, borderColor: color.lineStrong, alignItems: 'center', justifyContent: 'center' },
  callBtn: { backgroundColor: color.accent, borderColor: color.accent },
  check: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  checkText: { flex: 1, fontSize: 14, lineHeight: 20 },
  spec: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, gap: 12 },
  specLine: { borderBottomWidth: 1, borderBottomColor: '#1E232B' },
  specK: { fontSize: 14, color: color.textFaint },
  specV: { fontSize: 14, flexShrink: 1, textAlign: 'right' },
  desc: { fontSize: 14, lineHeight: 21, color: color.textSoft },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 12, backgroundColor: color.bg, borderTopWidth: 1, borderTopColor: '#1E232B' },
});
