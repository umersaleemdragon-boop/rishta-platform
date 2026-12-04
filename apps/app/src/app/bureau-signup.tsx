import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BureauFee } from '../components/BureauFee';
import { Icon, type IconName } from '../components/kit';
import { TopBar } from '../components/TopBar';
import { Button, Card, H1, Loading, P, Screen } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useTr } from '../lib/i18n';
import { BUREAU_SIGNUP_KEY } from '../lib/session';
import { colors, space } from '../lib/theme';

// zaujyn.com/bureau-signup — public start of a bureau registration.
// After sign-up / sign-in the bureau form opens (the flag survives the login).
export default function BureauSignup() {
  const { session } = useAuth();
  const tr = useTr();

  useEffect(() => {
    AsyncStorage.setItem(BUREAU_SIGNUP_KEY, '1').catch(() => {}).finally(() => {
      if (session) router.replace('/bureau-register');
    });
  }, [session]);

  if (session) return <Loading />;
  const points: [IconName, string, string][] = [
    ['folder-open-outline', 'Keep all your clients’ profiles in one place, with photos and numbers.', 'اپنے تمام کلائنٹس کے پروفائل، تصاویر اور نمبر ایک جگہ رکھیں۔'],
    ['link-outline', 'Send a one-time link: clients fill in their own details, under your bureau.', 'ایک بار چلنے والا لنک بھیجیں: کلائنٹ اپنی معلومات خود بھریں، آپ کے بیورو کے تحت۔'],
    ['business-outline', 'See other bureaus’ profiles and send rishtas bureau-to-bureau.', 'دوسرے بیوروز کے پروفائل دیکھیں اور بیورو سے بیورو رشتے بھیجیں۔'],
    ['people-outline', 'Zaujyn members can find your profiles and contact your bureau.', 'زوجین کے ممبر آپ کے پروفائل دیکھ کر آپ کے بیورو سے رابطہ کر سکتے ہیں۔'],
    ['lock-closed-outline', 'Your clients’ numbers stay with you unless you choose to share them.', 'آپ کے کلائنٹس کے نمبر آپ کے پاس رہتے ہیں، جب تک آپ خود شیئر نہ کریں۔'],
  ];
  return (
    <Screen>
      <TopBar />
      <H1>{tr('Register your marriage bureau', 'اپنا میرج بیورو رجسٹر کریں')}</H1>
      <P muted>{tr('Zaujyn checks every bureau before it goes live.', 'زوجین ہر بیورو کو فعال کرنے سے پہلے جانچتا ہے۔')}</P>
      <BureauFee />
      <Card>
        {points.map(([icon, en, ur]) => (
          <View key={icon} style={styles.point}>
            <Icon name={icon} size={20} color={colors.primary} />
            <Text style={styles.pointText}>{tr(en, ur)}</Text>
          </View>
        ))}
      </Card>
      <Card>
        <P>{tr('Step 1: create a login for your bureau (use the office email, not one you use for your own rishta profile). Step 2: fill in your bureau details.',
          'مرحلہ 1: بیورو کے لیے لاگ اِن بنائیں (دفتر کی ای میل استعمال کریں، اپنے ذاتی رشتہ پروفائل والی نہیں)۔ مرحلہ 2: بیورو کی تفصیل درج کریں۔')}</P>
        <Button title={tr('Create bureau login', 'بیورو لاگ اِن بنائیں')} onPress={() => router.push('/sign-up')} />
        <Button title={tr('I already have a login', 'میرا لاگ اِن پہلے سے ہے')} variant="secondary" onPress={() => router.push('/sign-in')} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  point: { flexDirection: 'row', gap: space(3), alignItems: 'flex-start' },
  pointText: { flex: 1, fontSize: 15, lineHeight: 22, color: colors.text },
});
