import AsyncStorage from '@react-native-async-storage/async-storage';
import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { BureauFee } from '../../components/BureauFee';
import { TopBar } from '../../components/TopBar';
import { Banner, Button, Card, Field, H1, H2, Loading, P, Row, Screen } from '../../components/ui';
import { useI18n, useTr } from '../../lib/i18n';
import { friendlyError } from '../../lib/profile';
import { BUREAU_SIGNUP_KEY, useSession } from '../../lib/session';
import { supabase } from '../../lib/supabase';

// The bureau registration form (signed in). Creates a pending bureau that Zaujyn approves.
export default function BureauRegister() {
  const { lang } = useI18n();
  const tr = useTr();
  const { loading, bureau, profiles, guarded, staffRole, refresh } = useSession();
  const [f, setF] = useState({ name: '', city: '', phone: '', whatsapp: '', address: '', owner: '', cnic: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (loading) return <Loading />;
  if (bureau) return <Redirect href="/bureau" />;

  const blocked = profiles.length > 0 || guarded.length > 0 || !!staffRole;
  const digits = (v: string) => v.replace(/\D/g, '');
  const ok = f.name.trim().length >= 2 && f.city.trim().length >= 2 && digits(f.phone).length >= 10
    && f.owner.trim().length >= 2 && digits(f.cnic).length === 13;
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  async function submit() {
    setBusy(true); setError(null);
    const { error: err } = await supabase.rpc('bureau_register', {
      p_name: f.name, p_city: f.city, p_phone: f.phone, p_whatsapp: f.whatsapp || null, p_address: f.address || null,
      p_owner_name: f.owner, p_owner_cnic: f.cnic,
    });
    if (err) { setBusy(false); setError(friendlyError(err, lang)); return; }
    await AsyncStorage.removeItem(BUREAU_SIGNUP_KEY).catch(() => {});
    await refresh();
    setBusy(false);
    router.replace('/bureau');
  }

  async function cancel() {
    await AsyncStorage.removeItem(BUREAU_SIGNUP_KEY).catch(() => {});
    router.replace('/matches');
  }

  return (
    <Screen>
      <TopBar />
      <H1>{tr('Your bureau details', 'آپ کے بیورو کی تفصیل')}</H1>
      {blocked ? (
        <>
          <Banner kind="error">{tr('This login already has a member profile (or is a Zaujyn staff login). Please sign out and register the bureau with a different email.',
            'اس لاگ اِن پر پہلے سے ممبر پروفائل ہے (یا یہ زوجین اسٹاف کا لاگ اِن ہے)۔ براہِ کرم سائن آؤٹ کر کے کسی اور ای میل سے بیورو رجسٹر کریں۔')}</Banner>
          <Button title={tr('Sign out', 'سائن آؤٹ')} onPress={() => supabase.auth.signOut()} />
          <Button title={tr('Not now', 'ابھی نہیں')} variant="ghost" onPress={cancel} />
        </>
      ) : (
        <>
          <P muted>{tr('Zaujyn checks every bureau before other bureaus and members can see it. We may call your office.',
            'دوسرے بیورو اور ممبرز کو دکھانے سے پہلے زوجین ہر بیورو کی جانچ کرتا ہے۔ ہم آپ کے دفتر فون کر سکتے ہیں۔')}</P>
          <BureauFee />
          {error && <Banner kind="error">{error}</Banner>}
          <Card>
            <H2>{tr('Bureau', 'بیورو')}</H2>
            <Field label={tr('Bureau name', 'بیورو کا نام')} required value={f.name} onChangeText={set('name')} maxLength={120} autoCapitalize="words" />
            <Field label={tr('City', 'شہر')} required value={f.city} onChangeText={set('city')} maxLength={60} autoCapitalize="words" />
            <Row>
              <View style={{ flexGrow: 1, flexBasis: 160 }}><Field label={tr('Office phone', 'دفتر کا فون')} required value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" maxLength={20} placeholder="03XX XXXXXXX" /></View>
              <View style={{ flexGrow: 1, flexBasis: 160 }}><Field label={tr('Office WhatsApp', 'دفتر کا واٹس ایپ')} value={f.whatsapp} onChangeText={set('whatsapp')} keyboardType="phone-pad" maxLength={20} placeholder="03XX XXXXXXX" /></View>
            </Row>
            <Field label={tr('Office address', 'دفتر کا پتہ')} value={f.address} onChangeText={set('address')} maxLength={300} />
          </Card>
          <Card>
            <H2>{tr('Owner', 'مالک')}</H2>
            <Field label={tr('Owner’s full name', 'مالک کا پورا نام')} required value={f.owner} onChangeText={set('owner')} maxLength={120} autoCapitalize="words" />
            <Field label={tr('Owner’s CNIC number', 'مالک کا شناختی کارڈ نمبر')} required value={f.cnic} onChangeText={set('cnic')}
              keyboardType="number-pad" maxLength={15} placeholder="35202-1234567-1"
              help={tr('Only Zaujyn sees this. It is never shown to other bureaus or members.', 'یہ صرف زوجین دیکھتا ہے۔ دوسرے بیورو یا ممبرز کو کبھی نہیں دکھایا جاتا۔')} />
          </Card>
          <P muted>{tr('By registering you confirm you list clients only with their (or their family’s) permission, and you follow Zaujyn’s terms.',
            'رجسٹر کر کے آپ تصدیق کرتے ہیں کہ آپ کلائنٹس کو صرف ان کی (یا ان کے گھر والوں کی) اجازت سے شامل کریں گے اور زوجین کی شرائط پر عمل کریں گے۔')}</P>
          <Button title={tr('Register bureau', 'بیورو رجسٹر کریں')} onPress={submit} loading={busy} disabled={!ok} />
          <Button title={tr('Not now', 'ابھی نہیں')} variant="ghost" onPress={cancel} />
        </>
      )}
    </Screen>
  );
}
