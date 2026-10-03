import { StyleSheet, View } from 'react-native';
import { rs, rsShort } from '../lib/format';
import { color, font } from '../theme';
import { Txt } from './ui';

/** Where this ad's price sits against the market: middle half (p25–p75), median tick, the ad's dot. */
export function MarketBar({ price, median, p25, p75, sellers }: { price: number; median: number; p25: number; p75: number; sellers: number }) {
  const lo = Math.min(price, p25) * 0.92;
  const hi = Math.max(price, p75) * 1.05;
  const pos = (v: number) => `${((v - lo) / (hi - lo)) * 100}%` as const;
  return (
    <View style={{ gap: 12 }}>
      <View style={styles.track} accessibilityLabel={`This ad ${rs(price)}, market median ${rs(median)}, middle half ${rs(p25)} to ${rs(p75)}`}>
        <View style={styles.rail} />
        <View style={[styles.band, { left: pos(p25), width: `${((p75 - p25) / (hi - lo)) * 100}%` }]} />
        <View style={[styles.median, { left: pos(median) }]} />
        <View style={[styles.dot, { left: pos(price) }]} />
      </View>
      <View style={styles.legend}>
        <View><Txt style={styles.k}>This ad</Txt><Txt style={[styles.v, { color: color.accent }]}>{rs(price)}</Txt></View>
        <View style={{ alignItems: 'center' }}><Txt style={styles.k}>Most ads</Txt><Txt style={styles.v}>{rsShort(p25)} – {rsShort(p75)}</Txt></View>
        <View style={{ alignItems: 'flex-end' }}><Txt style={styles.k}>Ads compared</Txt><Txt style={styles.v}>{sellers}</Txt></View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 34, justifyContent: 'center' },
  rail: { position: 'absolute', left: 0, right: 0, height: 6, borderRadius: 3, backgroundColor: '#262B33' },
  band: { position: 'absolute', height: 6, borderRadius: 3, backgroundColor: '#475467' },
  median: { position: 'absolute', width: 2, height: 16, marginLeft: -1, backgroundColor: color.textMuted },
  dot: { position: 'absolute', width: 22, height: 22, marginLeft: -11, borderRadius: 11, backgroundColor: color.accent, borderWidth: 3, borderColor: color.surface },
  legend: { flexDirection: 'row', justifyContent: 'space-between' },
  k: { fontSize: 12, color: color.textFaint },
  v: { fontSize: 13, fontFamily: font.bold, color: color.textSoft },
});
