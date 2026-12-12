import { type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, space } from '../lib/theme';
import { Icon } from './kit';

// Small building blocks shared by the shop admin screens.
export function Chip({ label, on, onPress, testID, tone }: { label: string; on?: boolean; onPress: () => void; testID?: string; tone?: 'danger' }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ selected: !!on }} onPress={onPress}
      style={[a.chip, on && (tone === 'danger' ? a.chipDanger : a.chipOn)]}>
      <Text style={[a.chipText, on && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}
export function Chips({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <View style={{ gap: space(2) }}>
      {label ? <Text style={a.label}>{label}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>{children}</View>
    </View>
  );
}
export function Check({ on, onPress, label, testID }: { on: boolean; onPress: () => void; label?: string; testID?: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={label ?? 'Select'}
      onPress={onPress} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: space(2) }}>
      <View style={[a.box, on && a.boxOn]}>{on ? <Icon name="checkmark" size={16} color="#fff" /> : null}</View>
      {label ? <Text style={{ fontSize: 14, color: colors.text }}>{label}</Text> : null}
    </Pressable>
  );
}
export function Cols({ children }: { children: ReactNode }) {
  return <View style={a.cols}>{children}</View>;
}
export function Col({ children, grow = 1 }: { children: ReactNode; grow?: number }) {
  return <View style={{ flexGrow: grow, flexBasis: 200 }}>{children}</View>;
}
export function Stat({ label, value, tone, sub }: { label: string; value: string; tone?: 'good' | 'bad'; sub?: string }) {
  return (
    <View style={a.stat}>
      <Text style={a.statLabel}>{label}</Text>
      <Text style={[a.statValue, tone === 'good' && { color: colors.success }, tone === 'bad' && { color: colors.danger }]}>{value}</Text>
      {sub ? <Text style={a.statSub}>{sub}</Text> : null}
    </View>
  );
}
export function Stats({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(3) }}>{children}</View>;
}
export function H2({ children }: { children: ReactNode }) {
  return <Text style={a.h2}>{children}</Text>;
}
export function Muted({ children }: { children: ReactNode }) {
  return <Text style={a.muted}>{children}</Text>;
}
export function TableRow({ cells, head, widths }: { cells: ReactNode[]; head?: boolean; widths?: number[] }) {
  return (
    <View style={[a.tr, head && { borderBottomWidth: 2 }]}>
      {cells.map((c, i) => (
        <View key={i} style={{ flex: widths?.[i] ?? 1, minWidth: 0 }}>
          {typeof c === 'string' || typeof c === 'number'
            ? <Text style={[a.td, head && { fontWeight: '700', color: colors.muted }, i > 0 && { textAlign: 'right' }]}>{c}</Text> : c}
        </View>
      ))}
    </View>
  );
}

export const a = StyleSheet.create({
  chip: { paddingHorizontal: space(3.5), minHeight: 36, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff' },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipDanger: { backgroundColor: colors.danger, borderColor: colors.danger },
  chipText: { fontSize: 13.5, fontWeight: '600', color: colors.primary },
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
  box: { width: 22, height: 22, borderRadius: 5, borderWidth: 2, borderColor: colors.border, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  cols: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  stat: { flexGrow: 1, flexBasis: 160, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4), gap: 4 },
  statLabel: { fontSize: 13, color: colors.muted },
  statValue: { fontSize: 22, fontWeight: '800', color: colors.text },
  statSub: { fontSize: 12.5, color: colors.muted },
  h2: { fontSize: 18, fontWeight: '800', color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  tr: { flexDirection: 'row', gap: space(3), paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  td: { fontSize: 13.5, color: colors.text },
  link: { color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' },
});
