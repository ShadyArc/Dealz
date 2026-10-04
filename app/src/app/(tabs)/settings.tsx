import { Feather } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stepper } from '../../components/Stepper';
import { Button, Card, Chip, SectionTitle, Segmented, TierBadge, Txt } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { usePushState } from '../../lib/push';
import { supabase } from '../../lib/supabase';
import { appVersion, checkForUpdates, type UpdateResult } from '../../lib/updates';
import { type AppSettings, fetchDistricts, fetchHealth, fetchShopStatus, type Health, saveSettings, type ShopStatus, type Tier } from '../../lib/api';
import { ago, rs } from '../../lib/format';
import { DEFAULT_GPU_DEAL_TIERS, tiersDesc, useStore } from '../../lib/store';
import { color, font } from '../../theme';

const INTERVALS = [1, 2, 5, 10, 15, 30];
const DEAL_KEYS = ['deal_tiers', 'gpu_deal_tiers', 'suspicious_cutoff_pct', 'damaged_tiers', 'damaged_min_severity', 'show_locked', 'price_basis'];

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const { settings, reloadSettings, filters, setFilters, prefs, savePrefs } = useStore();
  const { session, isAdmin, signOut } = useAuth();
  const push = usePushState();
  const [s, setS] = useState<AppSettings | null>(settings);
  const [health, setHealth] = useState<Health | null>(null);
  const [shops, setShops] = useState<ShopStatus[] | null>(null);
  const [districts, setDistricts] = useState<string[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateResult | 'checking' | null>(null);

  useEffect(() => setS(settings), [settings]);
  useEffect(() => { fetchDistricts().then(d => setDistricts(d.slice(0, 8).map(x => x.district))).catch(() => {}); }, []);
  useFocusEffect(useCallback(() => {
    fetchHealth().then(setHealth).catch(() => {});
    if (isAdmin) fetchShopStatus().then(setShops).catch(() => {});
    reloadSettings();
  }, [reloadSettings, isAdmin]));

  if (!s) return <View style={[styles.fill, { paddingTop: insets.top + 24 }]}><Txt style={styles.muted}>Loading settings…</Txt></View>;

  // Deal and damaged levels are this account's own; scanning, AI and market are app-wide (admin).
  const save = async (patch: Partial<AppSettings>) => {
    setS({ ...s, ...patch });
    setSaving('Saving…');
    try {
      const mine: Partial<AppSettings> = {};
      const shared: Partial<AppSettings> = {};
      for (const [k, v] of Object.entries(patch)) (DEAL_KEYS.includes(k) ? mine : shared)[k as keyof AppSettings] = v as never;
      if (Object.keys(mine).length) await savePrefs({ deal_settings: { ...prefs?.deal_settings, ...mine } });
      if (Object.keys(shared).length) { await saveSettings(shared); await reloadSettings(); }
      setSaving('Saved.');
    } catch (e) {
      setSaving('Couldn’t save. Check your connection and try again.');
    }
  };
  const gpuTiers = s.gpu_deal_tiers ?? DEFAULT_GPU_DEAL_TIERS;
  const setTier = (key: 'deal_tiers' | 'gpu_deal_tiers' | 'damaged_tiers', name: string, patch: Partial<Tier>) =>
    save({ [key]: (key === 'gpu_deal_tiers' ? gpuTiers : s[key]).map((t: Tier) => (t.name === name ? { ...t, ...patch } : t)) } as Partial<AppSettings>);

  // one card of deal levels (phones or graphics cards), each with its own rupee scale
  const levels = (key: 'deal_tiers' | 'gpu_deal_tiers', tiers: Tier[], what: string, step: number) =>
    tiersDesc(tiers).map((t, i) => (
      <View key={t.name} style={styles.tierBlock}>
        <TierBadge tier={t.name} rank={i} />
        <View style={styles.pair}>
          <View style={styles.cell}>
            <Txt style={styles.cap}>Price cut</Txt>
            <Stepper compact label={`${what} ${t.name}: percent below market`} value={t.minPct} min={5} max={60} format={v => `${v}%+`}
              onChange={v => setTier(key, t.name, { minPct: v })} />
          </View>
          <View style={styles.cell}>
            <Txt style={styles.cap}>Saving</Txt>
            <Stepper compact label={`${what} ${t.name}: rupees below market`} value={t.minRs ?? 0} min={0} max={200000} step={step}
              format={v => (v ? `Rs ${v / 1000}k+` : 'any')} onChange={v => setTier(key, t.name, { minRs: v })} />
          </View>
        </View>
      </View>
    ));
  const defaultDistrict = prefs?.feed_defaults?.districts?.[0] ?? null;
  const leave = async () => {
    if (push.kind === 'ready') await supabase.rpc('device_sign_out', { p_token: push.token });
    await signOut();
  };

  return (
    <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingTop: insets.top + 16 }]}>
      <Txt style={styles.h1} accessibilityRole="header">Settings</Txt>
      {saving && <Txt style={styles.muted}>{saving}</Txt>}

      <View style={styles.group}>
        <SectionTitle>Deal levels</SectionTitle>
        <Card style={{ gap: 4 }}>
          <Kind icon="layers" label="Phones and graphics cards" />
          <Txt style={styles.label}>Compare prices with</Txt>
          <Segmented label="Price deals are compared with" value={s.price_basis ?? 'low'} accent={color.accent} onAccent={color.onAccent}
            items={[{ key: 'low', label: 'Lowest working' }, { key: 'typical', label: 'Typical price' }]}
            onChange={k => save({ price_basis: k as AppSettings['price_basis'] })} />
          <Txt style={[styles.small, { marginBottom: 8 }]}>
            {(s.price_basis ?? 'low') === 'low'
              ? 'Compares each ad with what the cheapest working ones of that model go for. Fewer deals, but every one is a real bargain.'
              : 'Compares each ad with the usual asking price. More deals, some only a little cheaper than normal.'}
          </Txt>
          <View style={[styles.line, styles.tierBlock]}>
            <View style={{ flex: 1, gap: 4 }}>
              <View style={styles.susChip}><Txt style={styles.susText}>Suspicious</Txt></View>
              <Txt style={styles.small}>Too cheap to be true</Txt>
            </View>
            <Stepper label="Suspicious cutoff" value={Number(s.suspicious_cutoff_pct)} min={30} max={80} format={v => `over ${v}%`}
              onChange={v => save({ suspicious_cutoff_pct: v })} />
          </View>
        </Card>
        <Card style={{ gap: 4 }}>
          <Kind icon="smartphone" label="Phones" />
          <Txt style={styles.small}>
            An ad needs both the price cut and the saving to reach a level, so a cheap phone that's only a few
            hundred rupees off doesn't count.
          </Txt>
          {levels('deal_tiers', s.deal_tiers, 'Phones', 1000)}
        </Card>
        <Card style={{ gap: 4 }}>
          <Kind icon="cpu" label="Graphics cards" />
          <Txt style={styles.small}>
            Cards cost less than phones (many used ones are under Rs 15,000), so they have their own, smaller savings.
          </Txt>
          {levels('gpu_deal_tiers', gpuTiers, 'Graphics cards', 500)}
        </Card>
      </View>

      {prefs && Object.keys(prefs.deal_settings ?? {}).length > 0 && (
        <Button label="Reset to the default levels" kind="secondary" onPress={() => savePrefs({ deal_settings: {} })} />
      )}

      <View style={styles.group}>
        <SectionTitle>Damaged levels</SectionTitle>
        <Card style={{ gap: 4 }}>
          <Kind icon="layers" label="Phones and graphics cards" />
          {[...s.damaged_tiers].sort((a, b) => a.minPct - b.minPct).map(t => (
            <View key={t.name} style={styles.line}>
              <Txt style={styles.label}>{t.name}</Txt>
              <Stepper label={`${t.name} level`} value={t.minPct} min={5} max={80} format={v => `from ${v}%`} onChange={v => setTier('damaged_tiers', t.name, { minPct: v })} />
            </View>
          ))}
          <Txt style={[styles.label, { marginTop: 8 }]}>Send to Damaged from</Txt>
          <Segmented label="Lowest fault severity for the Damaged tab" value={s.damaged_min_severity ?? 'major'}
            accent={color.damaged} onAccent={color.onDamaged}
            items={[{ key: 'minor', label: 'Minor' }, { key: 'major', label: 'Major' }, { key: 'critical', label: 'Critical' }]}
            onChange={k => save({ damaged_min_severity: k as AppSettings['damaged_min_severity'] })} />
          <Txt style={styles.small}>
            {s.damaged_min_severity === 'minor' ? 'Any fault, even a weak battery or a noisy fan, moves an ad to Damaged.'
              : s.damaged_min_severity === 'critical' ? 'Only dead, locked or for-parts ones go to Damaged. Other faults stay in Deals, tagged.'
              : 'Minor faults (weak battery, a button, a fan) stay in Deals, tagged. Cracked screens, Face ID, artifacts and similar go to Damaged.'}
          </Txt>
          <View style={styles.tierBlock}><Kind icon="smartphone" label="Phones only" /></View>
          <View style={styles.line}>
            <Txt style={styles.label}>Show locked phones</Txt>
            <Switch value={s.show_locked} onValueChange={v => save({ show_locked: v })} accessibilityLabel="Show locked and blacklisted phones"
              trackColor={{ true: color.accent, false: color.lineStrong }} thumbColor={color.text} />
          </View>
        </Card>
      </View>

      {isAdmin && (
        <>
      <View style={styles.group}>
        <SectionTitle>Scanning</SectionTitle>
        <Card style={{ gap: 12 }}>
          <Txt style={styles.label}>Check ikman for new ads every</Txt>
          <Segmented label="Check interval" value={String(s.poll_interval_minutes)} accent={color.text} onAccent={color.bg}
            items={INTERVALS.map(m => ({ key: String(m), label: `${m}m` }))} onChange={k => save({ poll_interval_minutes: Number(k) })} />
          {s.poll_interval_minutes < 5 && <Txt style={[styles.small, { color: color.warn }]}>Very short intervals make it likelier ikman starts blocking requests.</Txt>}
          <View style={styles.line}>
            <Txt style={styles.label}>Pause scanning</Txt>
            <Switch value={s.scanning_paused} onValueChange={v => save({ scanning_paused: v })} accessibilityLabel="Pause scanning"
              trackColor={{ true: color.accent, false: color.lineStrong }} thumbColor={color.text} />
          </View>
          {health && (
            <View style={styles.status}>
              <View style={[styles.dotStatus, { backgroundColor: health.scanning_paused ? color.warn : health.failed_polls_24h > 0 ? color.damaged : color.great }]} />
              <Txt style={[styles.small, { flex: 1 }]}>
                {health.scanning_paused ? 'Paused' : `Last check ${ago(health.last_poll_ok_at) || 'not yet'}`} · {health.new_ads_24h} new ads today
                {health.failed_polls_24h ? ` · ${health.failed_polls_24h} failed checks` : ''}
                {health.backfill_status === 'running' ? ' · full crawl running' : ''} · {health.ad_pages_queued} ads waiting to be read
              </Txt>
            </View>
          )}
        </Card>
      </View>

      <View style={styles.group}>
        <SectionTitle>Market prices</SectionTitle>
        <Card style={{ gap: 8 }}>
          <View style={styles.line}>
            <Txt style={[styles.label, { flex: 1 }]}>Minimum sellers</Txt>
            <Stepper label="Minimum sellers for a market price" value={s.min_sample_size} min={3} max={20} format={v => `${v} sellers`}
              onChange={v => save({ min_sample_size: v })} />
          </View>
          <Txt style={styles.small}>Fewer sellers means more phones get a price, but rarer ones are less reliable. Used phones only; each shop counts once.</Txt>
        </Card>
      </View>

      <View style={styles.group}>
        <SectionTitle>Shop prices</SectionTitle>
        <Card style={{ gap: 10 }}>
          {(shops ?? []).map(sh => (
            <View key={sh.id} style={styles.status}>
              <View style={[styles.dotStatus, { backgroundColor: sh.last_error ? color.damaged : sh.cursor ? color.warn : sh.last_read_at ? color.great : color.textFaint }]} />
              <Txt style={[styles.small, { flex: 1 }]} numberOfLines={2}>
                <Txt style={[styles.small, { color: color.text, fontFamily: font.bold }]}>{sh.name}</Txt>
                {' · '}{sh.cursor ? 'reading now' : sh.last_read_at ? `read ${ago(sh.last_read_at)}` : 'not read yet'}
                {sh.item_count ? ` · ${sh.item_count} items, ${sh.compared_count} matched` : ''}
                {sh.last_error ? ` · ${sh.last_error}` : ''}
              </Txt>
            </View>
          ))}
          <Txt style={styles.small}>Each shop’s website is read once a day, following its robots.txt rules.</Txt>
          <Button label="Check shop matches" icon="search" kind="secondary" onPress={() => router.push('/shop-review')} />
        </Card>
      </View>
        </>
      )}

      <View style={styles.group}>
        <SectionTitle>Default district</SectionTitle>
        <View style={styles.wrap}>
          {[null, ...districts].map(d => (
            <Chip key={d ?? 'all'} label={d ?? 'All of Sri Lanka'} active={defaultDistrict === d}
              onPress={() => {
                savePrefs({ feed_defaults: { ...prefs?.feed_defaults, districts: d ? [d] : [] } });
                setFilters({ ...filters, district: d });
              }} />
          ))}
        </View>
      </View>
      <View style={styles.group}>
        <SectionTitle>App</SectionTitle>
        <Card style={{ gap: 12 }}>
          <Txt style={styles.label}>Dealz {appVersion}</Txt>
          {update && typeof update === 'object' && update.kind === 'new-version'
            ? <Button label={`Get version ${update.version}`} icon="download" onPress={() => Linking.openURL(update.url)} />
            : <Button label={update === 'checking' ? 'Checking…' : 'Check for updates'} kind="secondary" disabled={update === 'checking'}
                onPress={async () => { setUpdate('checking'); setUpdate(await checkForUpdates()); }} />}
          {update && typeof update === 'object' && (
            <Txt style={styles.small}>
              {update.kind === 'reloading' ? 'Update downloaded. Restarting…'
                : update.kind === 'new-version' ? 'A new version is out. Update it from ArkStore, or tap the button above.'
                : update.kind === 'up-to-date' ? 'You have the latest version.'
                : 'Couldn’t check for updates. Check your connection and try again.'}
            </Txt>
          )}
        </Card>
      </View>

      <View style={styles.group}>
        <SectionTitle>Account</SectionTitle>
        <Card style={{ gap: 12 }}>
          <Txt style={styles.label}>{session?.user.email ?? 'Signed in'}{isAdmin ? ' · admin' : ''}</Txt>
          <Button label="Sign out" kind="secondary" onPress={leave} />
          <Txt style={styles.small}>Signing out stops alerts on this phone.</Txt>
        </Card>
      </View>
    </ScrollView>
  );
}

/** Marks what a block of settings applies to: phones, graphics cards or both. */
function Kind({ icon, label }: { icon: 'smartphone' | 'cpu' | 'layers'; label: string }) {
  return (
    <View style={styles.kind} accessibilityRole="header">
      <Feather name={icon} size={14} color={color.textMuted} />
      <Txt style={styles.kindText}>{label}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  kind: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  kindText: { fontSize: 12, fontFamily: font.bold, color: color.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 },
  fill: { flex: 1, backgroundColor: color.bg },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 20 },
  h1: { fontSize: 30, fontFamily: font.heavy, letterSpacing: -0.6 },
  group: { gap: 8 },
  line: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 15, fontFamily: font.semibold },
  tierBlock: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#1E232B', gap: 10 },
  pair: { flexDirection: 'row', gap: 12 },
  cell: { flex: 1, gap: 6 },
  cap: { fontSize: 12, color: color.textFaint },
  k: { fontSize: 14, color: color.textMuted },
  muted: { color: color.textFaint, fontSize: 13 },
  small: { fontSize: 12, color: color.textFaint, lineHeight: 18 },
  susChip: { alignSelf: 'flex-start', height: 22, paddingHorizontal: 8, borderRadius: 7, borderWidth: 1, borderColor: color.warn, justifyContent: 'center' },
  susText: { fontSize: 12, fontFamily: font.heavy, color: color.warn },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dotStatus: { width: 8, height: 8, borderRadius: 4 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
