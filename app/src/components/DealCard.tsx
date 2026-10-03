import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { FeedCard } from '../lib/api';
import { ago, pctAndRs, photoUrl, rs, rsGap, screenReplaced } from '../lib/format';
import { color, font, radius } from '../theme';
import { TierBadge, Txt } from './ui';

const SEVERITY: Record<string, { label: string; bg: string; fg: string; border?: string }> = {
  minor: { label: 'Minor', bg: 'transparent', fg: color.textMuted, border: '#667085' },
  major: { label: 'Major', bg: color.damaged, fg: color.onDamaged },
  critical: { label: 'Critical', bg: color.critical, fg: color.onCritical },
};

/** tierRank: 0 = strictest tier (orange), 1 = next (green), 2+ = outlined. */
export const DealCard = memo(function DealCard({ card, tierRank, basis = 'low' }: {
  card: FeedCard; tierRank: (tier: string | null) => number; basis?: 'low' | 'typical';
}) {
  const basisLabel = basis === 'low' ? 'working from' : 'market';
  const { ad, more } = card;
  const img = photoUrl(ad.image_base, ad.slug, ad.image_ids[0]);
  const place = ad.location_city ? `${ad.location_city}, ${ad.location_district}` : ad.location_district;
  const seller = ad.shop_name ?? 'Private';
  const pct = ad.pct_below_median;

  return (
    <Pressable onPress={() => router.push(`/ad/${ad.id}`)} accessibilityRole="button"
      accessibilityLabel={`${ad.title}, ${rs(ad.price_lkr)}${pct != null ? `, ${pct.toFixed(0)} percent below market` : ''}`}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
      <View style={styles.row}>
        <View style={styles.photo}>
          {img
            ? <Image source={img} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} recyclingKey={ad.id} />
            : <Feather name="smartphone" size={28} color="#5B6575" />}
          {ad.image_ids.length > 1 && <Txt style={styles.photoCount}>{ad.image_ids.length}</Txt>}
        </View>
        <View style={styles.body}>
          <View style={styles.badges}>
            {ad.feed === 'deals' && ad.tier && (
              <TierBadge tier={ad.tier} rank={tierRank(ad.tier)} label={`${ad.tier} · ${pctAndRs(pct, ad.median, ad.price_lkr)}`} />
            )}
            {ad.feed === 'suspicious' && pct != null && (
              <View style={styles.susBadge}><Txt style={styles.susText}>{pctAndRs(pct, ad.median, ad.price_lkr)}</Txt></View>
            )}
            {ad.feed === 'damaged' && ad.defect_severity && (
              <View style={[styles.sev, { backgroundColor: SEVERITY[ad.defect_severity].bg, borderColor: SEVERITY[ad.defect_severity].border ?? 'transparent' }]}>
                <Txt style={[styles.sevText, { color: SEVERITY[ad.defect_severity].fg }]}>{SEVERITY[ad.defect_severity].label}</Txt>
              </View>
            )}
            {ad.feed === 'none' && pct != null && (
              <View style={styles.plain}>
                <Txt style={styles.plainText}>
                  {pct === 0 ? 'at market' : `${Math.abs(pct).toFixed(0)}%${rsGap(ad.median, ad.price_lkr) ? ` (${rsGap(ad.median, ad.price_lkr)})` : ''} ${pct > 0 ? 'below' : 'above'} market`}
                </Txt>
              </View>
            )}
            {ad.condition === 'new' && (
              <View style={styles.newTag}><Txt style={styles.newText}>Listed as Brand New</Txt></View>
            )}
            {screenReplaced(ad.soft_notes) && (
              <View style={styles.newTag}><Txt style={styles.newText}>Screen replaced</Txt></View>
            )}
          </View>
          <Txt style={styles.title} numberOfLines={2}>{ad.title}</Txt>
          <View style={styles.priceRow}>
            <Txt style={styles.price}>{rs(ad.price_lkr)}</Txt>
            {ad.feed === 'damaged' && pct != null
              ? <Txt style={[styles.market, { color: color.damaged, fontFamily: font.bold }]}>{pctAndRs(pct, ad.median, ad.price_lkr)}</Txt>
              : ad.median != null && <Txt style={styles.market}>{basisLabel} {rs(ad.median)}</Txt>}
          </View>
        </View>
      </View>
      {ad.feed !== 'damaged' && ad.defect_reasons.length > 0 && (
        <View style={styles.reasons}>
          {ad.defect_reasons.slice(0, 2).map(r => (
            <View key={r} style={styles.faultTag}>
              <Feather name="alert-circle" size={12} color={color.warn} />
              <Txt style={styles.faultText}>{r}</Txt>
            </View>
          ))}
        </View>
      )}
      {ad.feed === 'damaged' && ad.defect_reasons.length > 0 && (
        <View style={styles.reasons}>
          {ad.defect_reasons.slice(0, 3).map(r => (
            <View key={r} style={styles.reason}><Txt style={styles.reasonText}>{r}</Txt></View>
          ))}
          {ad.median != null && <Txt style={styles.meta}>working ones {rs(ad.median)}</Txt>}
        </View>
      )}
      <View style={styles.footer}>
        <Txt style={styles.meta} numberOfLines={1}>{[place, seller, ago(ad.first_seen_at)].filter(Boolean).join(' · ')}</Txt>
        {more > 0 && <Txt style={styles.more}>+{more} more</Txt>}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: { padding: 12, gap: 10, borderRadius: radius.xl, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  row: { flexDirection: 'row', gap: 12 },
  photo: { width: 88, height: 88, borderRadius: radius.md, backgroundColor: color.photo, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  photoCount: { position: 'absolute', left: 6, bottom: 6, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, overflow: 'hidden', backgroundColor: 'rgba(11,13,16,0.75)', fontSize: 10, fontFamily: font.bold, color: color.textMuted },
  body: { flex: 1, minWidth: 0, gap: 4 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  susBadge: { height: 22, paddingHorizontal: 8, borderRadius: radius.sm, borderWidth: 1, borderColor: color.warn, justifyContent: 'center' },
  susText: { fontSize: 12, fontFamily: font.heavy, color: color.warn },
  sev: { height: 22, paddingHorizontal: 8, borderRadius: radius.sm, borderWidth: 1, justifyContent: 'center' },
  sevText: { fontSize: 12, fontFamily: font.heavy },
  plain: { height: 22, paddingHorizontal: 7, borderRadius: 6, backgroundColor: color.surface2, justifyContent: 'center' },
  plainText: { fontSize: 11, fontFamily: font.bold, color: color.textMuted },
  newTag: { height: 22, paddingHorizontal: 7, borderRadius: 6, borderWidth: 1, borderColor: '#3B4452', justifyContent: 'center' },
  newText: { fontSize: 11, fontFamily: font.bold, color: color.textMuted },
  title: { fontSize: 14, fontFamily: font.semibold, lineHeight: 18, color: color.textSoft },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' },
  price: { fontSize: 22, fontFamily: font.heavy, letterSpacing: -0.4 },
  market: { fontSize: 12, color: color.textFaint },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  reason: { height: 24, paddingHorizontal: 8, borderRadius: radius.sm, backgroundColor: color.photo, justifyContent: 'center' },
  reasonText: { fontSize: 12, fontFamily: font.semibold, color: color.textMuted },
  faultTag: { height: 24, paddingHorizontal: 8, borderRadius: radius.sm, borderWidth: 1, borderColor: color.warnLine, backgroundColor: color.warnBg, flexDirection: 'row', alignItems: 'center', gap: 5 },
  faultText: { fontSize: 12, fontFamily: font.semibold, color: color.warn },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  meta: { flexShrink: 1, fontSize: 12, color: color.textFaint },
  more: { marginLeft: 'auto', fontSize: 12, fontFamily: font.semibold, color: color.textMuted },
});
