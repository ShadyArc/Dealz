import { Feather } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stepper } from '../../components/Stepper';
import { Button, Card, Chip, SectionTitle, Segmented, Txt } from '../../components/ui';
import { fetchAlertVolume, fetchDistricts, fetchWatches, type NotificationPrefs, type ShopWatch, unwatchProduct } from '../../lib/api';
import { rs } from '../../lib/format';
import { type DeviceStatus, fetchDeviceStatus, registerPush, sendTestPush, usePushState } from '../../lib/push';
import { DEFAULT_DEAL_TIERS, tiersDesc, useStore } from '../../lib/store';
import { color, font } from '../../theme';

export default function AlertsScreen() {
  const insets = useSafeAreaInsets();
  const { settings, prefs: account, savePrefs } = useStore();
  const tiers = useMemo(() => tiersDesc(settings?.deal_tiers ?? DEFAULT_DEAL_TIERS), [settings]);
  const [prefs, setPrefs] = useState<NotificationPrefs>(account?.notification_prefs ?? {});
  const [districts, setDistricts] = useState<string[]>([]);
  const [allDistricts, setAllDistricts] = useState(false);
  const [volume, setVolume] = useState<number | null>(null);

  useEffect(() => setPrefs(account?.notification_prefs ?? {}), [account]);
  useEffect(() => { fetchDistricts().then(d => setDistricts(d.map(x => x.district))).catch(() => {}); }, []);

  const save = async (patch: NotificationPrefs) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    await savePrefs({ notification_prefs: next }).catch(() => {});
  };

  const minTier = prefs.minTier ?? tiers[tiers.length - 1]?.name;
  const chosen = prefs.districts ?? [];
  // levels at or above the chosen one (tiers are sorted strictest first)
  const alertTiers = useMemo(() => {
    const i = tiers.findIndex(t => t.name === minTier);
    return tiers.slice(0, i < 0 ? tiers.length : i + 1).map(t => t.name);
  }, [tiers, minTier]);
  const chosenKey = chosen.join('|');
  useEffect(() => {
    fetchAlertVolume(alertTiers, chosen, prefs.maxPrice ?? null).then(setVolume).catch(() => setVolume(null));
  }, [alertTiers, chosenKey, prefs.maxPrice]);

  const toggleDistrict = (d: string | null) =>
    save({ districts: d == null ? [] : chosen.includes(d) ? chosen.filter(x => x !== d) : [...chosen, d] });

  const on = prefs.enabled !== false;

  return (
    <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingTop: insets.top + 16 }]}>
      <Txt style={styles.h1} accessibilityRole="header">Alerts</Txt>
      <PhoneStatus />

      <View style={styles.group}>
        <SectionTitle>When</SectionTitle>
        <Card style={{ gap: 12 }}>
          <View style={styles.line}>
            <Txt style={styles.label}>Alerts on</Txt>
            <Switch value={on} onValueChange={v => save({ enabled: v })} accessibilityLabel="New-deal alerts"
              trackColor={{ true: color.accent, false: color.lineStrong }} thumbColor={color.text} />
          </View>
          <Txt style={styles.label}>Send them</Txt>
          <Segmented label="When alerts arrive" value={prefs.timing ?? 'instant'} accent={color.accent} onAccent={color.onAccent}
            items={[{ key: 'instant', label: 'Instantly' }, { key: '15m', label: '15 min' }, { key: '1h', label: 'Hourly' }, { key: 'daily', label: 'Daily' }]}
            onChange={k => save({ timing: k as NotificationPrefs['timing'] })} />
          <Txt style={styles.small}>
            {prefs.timing === '15m' ? 'New deals are bundled and sent at most every 15 minutes.'
              : prefs.timing === '1h' ? 'New deals are bundled and sent at most once an hour.'
              : prefs.timing === 'daily' ? "One roundup a day at 7 PM with that day's deals."
              : 'An alert as soon as a deal is posted (several at once come as one summary).'}
          </Txt>
        </Card>
      </View>

      <View style={styles.group}>
        <SectionTitle>What to alert for</SectionTitle>
        <Card style={{ gap: 12 }}>
          <Txt style={styles.label}>Deal level</Txt>
          <Segmented label="Lowest deal level to alert for" value={String(minTier)} accent={color.accent} onAccent={color.onAccent}
            items={[...tiers].reverse().map((t, i, all) => ({ key: t.name, label: i === all.length - 1 ? `${t.name} only` : `${t.name}+` }))}
            onChange={k => save({ minTier: k })} />
          {volume != null && (
            <Txt style={styles.small}>
              {on ? `About ${volume} alert${volume === 1 ? '' : 's'} a day with these settings (based on the last 24 hours).`
                : 'Alerts are off.'}
            </Txt>
          )}
          <View style={[styles.line, styles.divider]}>
            <View style={{ flex: 1 }}>
              <Txt style={styles.label}>Price drops</Txt>
              <Txt style={styles.small}>When a seller cuts the price and it becomes a deal at your level</Txt>
            </View>
            <Switch value={prefs.priceDrops !== false} onValueChange={v => save({ priceDrops: v })} accessibilityLabel="Price drop alerts"
              trackColor={{ true: color.accent, false: color.lineStrong }} thumbColor={color.text} />
          </View>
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
          <View style={styles.line}>
            <Txt style={styles.label}>Graphics card deals too</Txt>
            <Switch value={!!prefs.includeGpus} onValueChange={v => save({ includeGpus: v })} accessibilityLabel="Also alert for graphics card deals"
              trackColor={{ true: color.accent, false: color.lineStrong }} thumbColor={color.text} />
          </View>
        </Card>
      </View>

      <View style={styles.group}>
        <SectionTitle>Only ads in</SectionTitle>
        <View style={styles.wrap}>
          <Chip label="Anywhere" active={chosen.length === 0} onPress={() => toggleDistrict(null)} />
          {/* districts with the most deals first; picked ones stay visible when the list is folded */}
          {districts.filter((d, i) => allDistricts || i < 8 || chosen.includes(d)).map(d =>
            <Chip key={d} label={d} active={chosen.includes(d)} onPress={() => toggleDistrict(d)} />)}
          {districts.length > 8 && (
            <Chip label={allDistricts ? 'Fewer' : `All ${districts.length} districts`} trailing={allDistricts ? 'chevron-up' : 'chevron-down'}
              onPress={() => setAllDistricts(v => !v)} />
          )}
        </View>
        <Txt style={styles.small}>
          {chosen.length ? `Alerts only for ads in ${chosen.join(', ')}.` : 'Pick districts to only get alerts for ads near you.'}
        </Txt>
      </View>

      <View style={styles.group}>
        <SectionTitle>Price limit</SectionTitle>
        <Card>
          <View style={styles.line}>
            <Txt style={styles.label}>Up to</Txt>
            <Stepper label="Highest price to alert for" value={prefs.maxPrice ?? 0} min={0} max={1000000} step={25000}
              format={v => (v ? rs(v) : 'any price')} onChange={v => save({ maxPrice: v || null })} />
          </View>
        </Card>
      </View>

      <Watches />
    </ScrollView>
  );
}

/** Shop products this account watches for a lower price (set on a Shops product page). */
function Watches() {
  const [watches, setWatches] = useState<ShopWatch[] | null>(null);
  useFocusEffect(useCallback(() => { fetchWatches().then(setWatches).catch(() => {}); }, []));
  const remove = async (key: string) => {
    setWatches(ws => ws?.filter(w => w.key !== key) ?? null);
    await unwatchProduct(key).catch(() => fetchWatches().then(setWatches).catch(() => {}));
  };
  return (
    <View style={styles.group}>
      <SectionTitle>Watched shop prices</SectionTitle>
      {!watches?.length ? (
        <Txt style={styles.small}>Open a product in the Shops tab and tap Watch price to get an alert when it gets cheaper.</Txt>
      ) : (
        <Card style={{ gap: 4, paddingVertical: 6 }}>
          {watches.map((w, i) => (
            <View key={w.key} style={[styles.watchRow, i > 0 && styles.divider]}>
              <Pressable style={{ flex: 1, gap: 2 }} accessibilityRole="button"
                onPress={() => router.push({ pathname: '/shop/[key]', params: { key: w.key } })}>
                <Txt style={styles.label} numberOfLines={1}>{w.item?.title ?? 'Product'}</Txt>
                <Txt style={styles.small} numberOfLines={1}>
                  {w.item?.min_price ? `Now ${rs(w.item.min_price)} at ${w.item.cheapest_shop}` : 'Out of stock everywhere'}
                  {w.target_price ? ` · alert at ${rs(w.target_price)} or less` : ' · alert on any drop'}
                </Txt>
              </Pressable>
              <Pressable onPress={() => remove(w.key)} accessibilityRole="button" accessibilityLabel={`Stop watching ${w.item?.title ?? 'product'}`} hitSlop={10}>
                <Feather name="x" size={18} color={color.textFaint} />
              </Pressable>
            </View>
          ))}
        </Card>
      )}
    </View>
  );
}

/** Whether this phone can get alerts, and the fix when it can't. */
function PhoneStatus() {
  const push = usePushState();
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const token = push.kind === 'ready' ? push.token : null;

  useFocusEffect(useCallback(() => {
    if (token) fetchDeviceStatus(token).then(setStatus).catch(() => {});
  }, [token]));

  const test = async () => {
    if (!token) return;
    try {
      const r = await sendTestPush(token);
      setNote(r === 'sent' ? 'Test alert sent. It should arrive in a few seconds.'
        : r === 'wait a minute' ? 'One test a minute. Try again shortly.' : 'Alerts aren’t set up on this phone yet. Tap Try again.');
    } catch (e) {
      setNote('Couldn’t send the test. Check your connection and try again.');
    }
  };

  let icon: 'bell' | 'bell-off' | 'alert-triangle' = 'bell';
  let tint: string = color.accent;
  let text: string;
  let action: { label: string; onPress: () => void } | null = null;
  switch (push.kind) {
    case 'checking':
      text = 'Checking notifications on this phone…';
      break;
    case 'unsupported':
      text = 'This device can’t get notifications.';
      icon = 'bell-off'; tint = color.textFaint;
      break;
    case 'denied':
      text = 'Notifications are blocked for Dealz, so alerts can’t reach this phone.';
      icon = 'bell-off'; tint = color.warn;
      action = push.canAsk
        ? { label: 'Allow notifications', onPress: () => registerPush(true) }
        : { label: 'Open phone settings', onPress: () => Linking.openSettings() };
      break;
    case 'error':
      text = /firebase/i.test(push.message)
        ? 'Alerts aren’t available in this version of the app. Update the app to get them.'
        : 'Couldn’t turn on alerts. Check your connection and try again.';
      icon = 'alert-triangle'; tint = color.warn;
      action = { label: 'Try again', onPress: () => registerPush(true) };
      break;
    case 'ready':
      if (status?.disabled || status?.last_error) {
        text = 'Alerts couldn’t reach this phone recently. Tap below to set them up again.';
        icon = 'alert-triangle'; tint = color.warn;
        action = { label: 'Set up alerts again', onPress: () => registerPush(true).then(() => setStatus(null)) };
      } else {
        text = `Alerts reach this phone.${status ? ` ${status.alerts_24h} in the last 24 hours.` : ''}`;
        action = { label: 'Send a test alert', onPress: test };
      }
      break;
  }

  return (
    <Card style={{ gap: 12 }}>
      <View style={styles.statusRow}>
        <Feather name={icon} size={18} color={tint} style={{ marginTop: 2 }} />
        <Txt style={styles.statusText}>{text}</Txt>
      </View>
      {action && <Button label={action.label} kind="secondary" onPress={action.onPress} />}
      {note && <Txt style={styles.small}>{note}</Txt>}
    </Card>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 20 },
  h1: { fontSize: 30, fontFamily: font.heavy, letterSpacing: -0.6 },
  statusRow: { flexDirection: 'row', gap: 10 },
  statusText: { flex: 1, fontSize: 14, lineHeight: 20, color: color.textSoft },
  group: { gap: 8 },
  line: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  divider: { borderTopWidth: 1, borderTopColor: '#1E232B', paddingTop: 12 },
  label: { fontSize: 15, fontFamily: font.semibold },
  small: { fontSize: 12, color: color.textFaint, lineHeight: 18 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  watchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
});
