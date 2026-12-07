import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TopBar } from '../../components/TopBar';
import { Button, Card, H1, Loading, P, Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { useTr } from '../../lib/i18n';
import { JOIN_KEY } from '../../lib/session';
import { colors, radius, space } from '../../lib/theme';

// zaujyn.com/join/CODE — a bureau's one-time "Add member" link.
// The code is kept on this device through sign-up, then the profile form opens
// in "bureau client" mode (the database checks the code again; one link can be used by many clients).
export default function Join() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { session } = useAuth();
  const tr = useTr();
  const clean = String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

  useEffect(() => {
    if (!clean) return;
    AsyncStorage.setItem(JOIN_KEY, clean).catch(() => {}).finally(() => {
      if (session) router.replace(`/profile/new?invite=${clean}` as Href);
    });
  }, [clean, session]);

  if (session) return <Loading />;
  return (
    <Screen>
      <TopBar />
      <H1>{tr('Create your rishta profile', 'اپنا رشتہ پروفائل بنائیں')}</H1>
      <Card>
        <P>{tr('A marriage bureau invited you to create your profile on Zaujyn. You fill in your own details; the bureau manages the profile, sees your number and talks to families for you.',
          'ایک میرج بیورو نے آپ کو زوجین پر پروفائل بنانے کی دعوت دی ہے۔ آپ اپنی معلومات خود بھریں گے؛ بیورو پروفائل سنبھالے گا، آپ کا نمبر دیکھ سکے گا اور آپ کی طرف سے خاندانوں سے بات کرے گا۔')}</P>
        <View style={styles.code}><Text style={styles.codeText}>{clean}</Text></View>
        <P muted>{tr('First create an account (or sign in). The form opens right after.', 'پہلے اکاؤنٹ بنائیں (یا سائن اِن کریں)۔ اس کے فوراً بعد فارم کھل جائے گا۔')}</P>
        <Button title={tr('Create account', 'اکاؤنٹ بنائیں')} onPress={() => router.push('/sign-up')} disabled={!clean} />
        <Button title={tr('I already have an account', 'میرا اکاؤنٹ پہلے سے ہے')} variant="secondary" onPress={() => router.push('/sign-in')} disabled={!clean} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  code: { backgroundColor: '#FBF3DC', borderRadius: radius.md, padding: space(3), alignItems: 'center' },
  codeText: { fontSize: 18, fontWeight: '800', color: colors.primary, letterSpacing: 2 },
});
