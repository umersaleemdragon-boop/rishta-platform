import { StyleSheet, Text, View } from 'react-native';
import { useTr } from '../lib/i18n';
import { colors, radius, space } from '../lib/theme';

// Bureau registration fee: PKR 5,000, waived (shown struck through) during the first month.
export function BureauFee() {
  const tr = useTr();
  return (
    <View style={styles.box}>
      <Text style={styles.label}>{tr('Bureau registration fee', 'بیورو رجسٹریشن فیس')}</Text>
      <View style={styles.row}>
        <Text style={styles.old}>{tr('PKR 5,000', '5,000 روپے')}</Text>
        <Text style={styles.now}>{tr('PKR 0', '0 روپے')}</Text>
      </View>
      <Text style={styles.note}>{tr('Bureau registration is free for one month.', 'بیورو رجسٹریشن ایک مہینے کے لیے مفت ہے۔')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: '#FBF3DC', borderWidth: 1, borderColor: '#E8D49A', borderRadius: radius.md, padding: space(3), gap: 4 },
  label: { color: colors.muted, fontSize: 14, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: space(3), flexWrap: 'wrap' },
  old: { color: colors.muted, fontSize: 20, textDecorationLine: 'line-through' },
  now: { color: colors.success, fontSize: 28, fontWeight: '800' },
  note: { color: colors.text, fontSize: 15, fontWeight: '600' },
});
