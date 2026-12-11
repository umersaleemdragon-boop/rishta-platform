import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BureauList } from '../../../components/BureauList';
import { BureauShareButton } from '../../../components/BureauShare';
import { Icon } from '../../../components/kit';
import { TopBar } from '../../../components/TopBar';
import { Banner, Button, Screen } from '../../../components/ui';
import { useTr } from '../../../lib/i18n';
import { useSession } from '../../../lib/session';
import { colors, radius, space } from '../../../lib/theme';

export default function BureauMine() {
  const tr = useTr();
  const { bureau, staffRole, refresh } = useSession();
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  if (!bureau) return null;
  return (
    <Screen>
      <TopBar />
      <View style={styles.head}>
        <Text style={styles.kicker}>{bureau.code}</Text>
        <Text style={styles.title}>{bureau.name}</Text>
        <Text style={styles.sub}>
          {tr(`${bureau.profiles_total} profiles · ${bureau.profiles_active} live`, `${bureau.profiles_total} پروفائل · ${bureau.profiles_active} فعال`)}
        </Text>
        <BureauShareButton />
      </View>
      {bureau.status === 'pending' && (
        <Banner>{tr('Thank you for registering. Zaujyn will check your bureau (usually within 1–2 working days) and may call your office. Meanwhile you can add your clients and send them links. Other bureaus\' profiles and contact with members open after approval.',
          'رجسٹریشن کا شکریہ۔ زوجین آپ کے بیورو کی جانچ کرے گا (عموماً 1–2 کاروباری دن) اور آپ کے دفتر فون کر سکتا ہے۔ تب تک آپ اپنے کلائنٹس شامل کر سکتے ہیں اور انہیں لنک بھیج سکتے ہیں۔ دوسرے بیوروز کے پروفائل اور ممبرز سے رابطہ منظوری کے بعد کھلیں گے۔')}</Banner>
      )}
      {staffRole && (
        <Pressable accessibilityRole="button" testID="staff-panel" onPress={() => router.push('/admin')} style={styles.staff}>
          <Icon name="shield-checkmark" color="#E9C766" size={22} />
          <View style={{ flex: 1 }}>
            <Text style={styles.staffText}>{tr('Staff panel', 'اسٹاف پینل')}</Text>
            <Text style={styles.staffSub}>{tr('Approvals, CNIC, photo and phone checks', 'منظوری، شناختی کارڈ، تصویر اور فون کی جانچ')}</Text>
          </View>
          <Icon name="chevron-forward" color="#fff" />
        </Pressable>
      )}
      <Button title={tr('+ Add profile', '+ پروفائل شامل کریں')} onPress={() => router.push('/bureau-add')} />
      <BureauList scope="mine" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { backgroundColor: colors.primary, borderRadius: radius.lg, padding: space(4), gap: 4 },
  kicker: { color: '#E9C766', fontSize: 12, fontWeight: '800', letterSpacing: 0.8 },
  title: { color: '#fff', fontSize: 22, fontWeight: '800' },
  sub: { color: '#C9D3E0', fontSize: 14 },
  staff: { flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: '#13263F', borderRadius: radius.lg, padding: space(4) },
  staffText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  staffSub: { color: '#C9D3E0', fontSize: 13 },
});
