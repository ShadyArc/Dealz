// Small building blocks shared by the screens.
import { Feather } from '@expo/vector-icons';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { color, font, radius, touch } from '../theme';

export type IconName = ComponentProps<typeof Feather>['name'];

export function Txt({ style, ...p }: ComponentProps<typeof Text>) {
  return <Text {...p} style={[{ color: color.text, fontFamily: font.regular }, style]} />;
}

/** Deal tier badge: AAA solid orange, the next tier solid green, lower tiers outlined. */
export function TierBadge({ tier, rank, pct, label }: { tier: string; rank: number; pct?: number | null; label?: string }) {
  const text = label ?? (pct != null ? `${tier}  −${pct.toFixed(1)}%` : tier);
  const s = rank === 0 ? styles.badgeTop : rank === 1 ? styles.badgeMid : styles.badgeLow;
  const t = rank === 0 ? { color: color.onAccent } : rank === 1 ? { color: color.onGreat } : { color: color.deal };
  return (
    <View style={[styles.badge, s]}>
      <Txt style={[styles.badgeText, t]}>{text}</Txt>
    </View>
  );
}

export function Chip({ label, icon, onPress, active, trailing }: {
  label: string; icon?: IconName; onPress?: () => void; active?: boolean; trailing?: IconName;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: !!active }}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && { opacity: 0.7 }]}>
      {icon && <Feather name={icon} size={15} color={active ? color.onAccent : color.text} />}
      <Txt style={[styles.chipText, active && { color: color.onAccent }]} numberOfLines={1}>{label}</Txt>
      {trailing && <Feather name={trailing} size={14} color={active ? color.onAccent : color.textMuted} />}
    </Pressable>
  );
}

export interface SegItem { key: string; label: string; sub?: string | number }
export function Segmented({ items, value, onChange, accent = color.text, onAccent = color.bg, label }: {
  items: SegItem[]; value: string; onChange: (k: string) => void; accent?: string; onAccent?: string; label: string;
}) {
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={styles.seg}>
      {items.map(it => {
        const on = it.key === value;
        return (
          <Pressable key={it.key} onPress={() => onChange(it.key)} accessibilityRole="tab" accessibilityState={{ selected: on }}
            style={[styles.segItem, on && { backgroundColor: accent }]}>
            <Txt style={[styles.segLabel, { color: on ? onAccent : color.textMuted }]} numberOfLines={1}>{it.label}</Txt>
            {it.sub != null && <Txt style={[styles.segSub, { color: on ? onAccent : color.textMuted }]}>{it.sub}</Txt>}
          </Pressable>
        );
      })}
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Txt style={styles.section}>{children}</Txt>;
}

export function Button({ label, onPress, icon, kind = 'primary', disabled }: {
  label: string; onPress: () => void; icon?: IconName; kind?: 'primary' | 'secondary'; disabled?: boolean;
}) {
  const primary = kind === 'primary';
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
      style={({ pressed }) => [styles.btn, primary ? styles.btnPrimary : styles.btnSecondary, (pressed || disabled) && { opacity: 0.7 }]}>
      <Txt style={[styles.btnText, { color: primary ? color.onAccent : color.text }]}>{label}</Txt>
      {icon && <Feather name={icon} size={17} color={primary ? color.onAccent : color.text} />}
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.7 }]}>
      <Feather name={icon} size={20} color={color.text} />
    </Pressable>
  );
}

export function Empty({ icon, title, body }: { icon: IconName; title: string; body?: string }) {
  return (
    <View style={styles.empty}>
      <Feather name={icon} size={30} color={color.textFaint} />
      <Txt style={styles.emptyTitle}>{title}</Txt>
      {body ? <Txt style={styles.emptyBody}>{body}</Txt> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { height: 22, paddingHorizontal: 8, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  badgeTop: { backgroundColor: color.accent },
  badgeMid: { backgroundColor: color.great },
  badgeLow: { borderWidth: 1, borderColor: color.great, height: 22 },
  badgeText: { fontSize: 12, fontFamily: font.heavy },
  chip: { height: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line, flexDirection: 'row', alignItems: 'center', gap: 6 },
  chipActive: { backgroundColor: color.accent, borderColor: color.accent },
  chipText: { fontSize: 13, fontFamily: font.semibold, color: color.textSoft, maxWidth: 170 },
  seg: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  segItem: { flex: 1, minHeight: touch, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 },
  segLabel: { fontSize: 13, fontFamily: font.heavy },
  segSub: { fontSize: 11, fontFamily: font.semibold, opacity: 0.8 },
  card: { padding: 14, borderRadius: radius.lg, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  section: { fontSize: 13, fontFamily: font.bold, color: color.textFaint, letterSpacing: 0.4, textTransform: 'uppercase' },
  btn: { height: 52, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
  btnPrimary: { backgroundColor: color.accent },
  btnSecondary: { borderWidth: 1, borderColor: color.lineStrong, backgroundColor: color.surface },
  btnText: { fontSize: 16, fontFamily: font.heavy },
  iconBtn: { width: touch, height: touch, borderRadius: touch / 2, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line, alignItems: 'center', justifyContent: 'center' },
  empty: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24, gap: 10 },
  emptyTitle: { fontSize: 16, fontFamily: font.bold, textAlign: 'center' },
  emptyBody: { fontSize: 14, color: color.textFaint, textAlign: 'center', lineHeight: 20 },
});
