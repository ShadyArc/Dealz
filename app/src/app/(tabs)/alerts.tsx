import { Feather } from '@expo/vector-icons';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, SectionTitle, Segmented, Txt } from '../../components/ui';
import { saveSettings } from '../../lib/api';
import { DEFAULT_DEAL_TIERS, tiersDesc, useStore } from '../../lib/store';
import { color, font } from '../../theme';

/** Alert preferences. They're stored now; push delivery is the next milestone (M5). */
export default function AlertsScreen() {
  const insets = useSafeAreaInsets();
  const { settings, reloadSettings } = useStore();
  const tiers = useMemo(() => tiersDesc(settings?.deal_tiers ?? DEFAULT_DEAL_TIERS), [settings]);
  const prefs = settings?.notification_prefs ?? {};
  const save = async (patch: Record<string, unknown>) => {
    await saveSettings({ notification_prefs: { ...prefs, ...patch } }).catch(() => {});
    reloadSettings();
  };

  return (
    <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingTop: insets.top + 16 }]}>
      <Txt style={styles.h1} accessibilityRole="header">Alerts</Txt>
      <Card style={styles.soon}>
        <Feather name="bell" size={18} color={color.accent} style={{ marginTop: 2 }} />
        <Txt style={styles.soonText}>Push notifications for new deals come in the next update. What you set here is saved and used from then on.</Txt>
      </Card>

      <View style={styles.group}>
        <SectionTitle>New-deal alerts</SectionTitle>
        <Card style={{ gap: 12 }}>
          <View style={styles.line}>
            <Txt style={styles.label}>Alerts on</Txt>
            <Switch value={prefs.enabled !== false} onValueChange={v => save({ enabled: v })} accessibilityLabel="New-deal alerts"
              trackColor={{ true: color.accent, false: color.lineStrong }} thumbColor={color.text} />
          </View>
          <Txt style={styles.label}>Alert me for</Txt>
          <Segmented label="Lowest deal level to alert for" value={String(prefs.minTier ?? tiers[tiers.length - 1]?.name)} accent={color.accent} onAccent={color.onAccent}
            items={[...tiers].reverse().map((t, i, all) => ({ key: t.name, label: i === all.length - 1 ? `${t.name} only` : `${t.name}+` }))}
            onChange={k => save({ minTier: k })} />
          <View style={styles.line}>
            <Txt style={styles.label}>Also suspicious ads</Txt>
            <Switch value={!!prefs.includeSuspicious} onValueChange={v => save({ includeSuspicious: v })} accessibilityLabel="Also alert for suspicious ads"
              trackColor={{ true: color.accent, false: color.lineStrong }} thumbColor={color.text} />
          </View>
          <View style={styles.line}>
            <Txt style={styles.label}>Also damaged phones</Txt>
            <Switch value={!!prefs.includeDamaged} onValueChange={v => save({ includeDamaged: v })} accessibilityLabel="Also alert for damaged phones"
              trackColor={{ true: color.accent, false: color.lineStrong }} thumbColor={color.text} />
          </View>
        </Card>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 20 },
  h1: { fontSize: 30, fontFamily: font.heavy, letterSpacing: -0.6 },
  soon: { flexDirection: 'row', gap: 10 },
  soonText: { flex: 1, fontSize: 14, lineHeight: 20, color: color.textSoft },
  group: { gap: 8 },
  line: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 15, fontFamily: font.semibold },
});
