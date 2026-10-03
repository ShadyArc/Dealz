import { Feather } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, font, touch } from '../theme';
import { Txt } from './ui';

/** − value + control (no native slider module needed). */
export function Stepper({ value, onChange, min, max, step = 1, format, sub, label, compact }: {
  value: number; onChange: (v: number) => void; min: number; max: number; step?: number;
  format: (v: number) => string; sub?: (v: number) => string; label: string; compact?: boolean;
}) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, v)));
  return (
    <View style={styles.row} accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ text: sub ? `${format(value)}, ${sub(value)}` : format(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={e => set(value + (e.nativeEvent.actionName === 'increment' ? step : -step))}>
      <Pressable onPress={() => set(value - step)} disabled={value <= min} accessibilityLabel={`Less, ${label}`} style={[styles.btn, compact && styles.btnSm, value <= min && styles.off]}>
        <Feather name="minus" size={compact ? 16 : 18} color={color.text} />
      </Pressable>
      <View style={[styles.valueBox, compact && styles.valueBoxSm]}>
        <Txt style={styles.value}>{format(value)}</Txt>
        {sub && <Txt style={styles.sub}>{sub(value)}</Txt>}
      </View>
      <Pressable onPress={() => set(value + step)} disabled={value >= max} accessibilityLabel={`More, ${label}`} style={[styles.btn, compact && styles.btnSm, value >= max && styles.off]}>
        <Feather name="plus" size={compact ? 16 : 18} color={color.text} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  btn: { width: touch, height: touch, borderRadius: 12, backgroundColor: color.bg, borderWidth: 1, borderColor: color.lineStrong, alignItems: 'center', justifyContent: 'center' },
  btnSm: { width: 38, height: 38, borderRadius: 10 },
  off: { opacity: 0.35 },
  valueBox: { minWidth: 104, alignItems: 'center' },
  valueBoxSm: { minWidth: 0, flex: 1 },
  value: { textAlign: 'center', fontSize: 14, fontFamily: font.bold },
  sub: { textAlign: 'center', fontSize: 11, color: color.textFaint, marginTop: 1 },
});
