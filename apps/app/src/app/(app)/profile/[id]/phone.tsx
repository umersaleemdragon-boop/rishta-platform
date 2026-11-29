import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';
import { Icon } from '../../../../components/kit';
import { TopBar } from '../../../../components/TopBar';
import { Banner, Button, Card, H1, P, Screen } from '../../../../components/ui';
import { useI18n } from '../../../../lib/i18n';
import { prettyPhone } from '../../../../lib/phone';
import { friendlyError } from '../../../../lib/profile';
import { supabase } from '../../../../lib/supabase';
import { colors, radius, space } from '../../../../lib/theme';

type Start = { status: 'verified' | 'pending'; code?: string; whatsapp?: string; phone: string; public_code?: string };

// Free mobile number check: the member sends a code to the bureau's WhatsApp
// from their own number; staff confirm it in Admin → Phone checks.
export default function PhoneCheck() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useI18n();
  const [info, setInfo] = useState<Start | null>(null);
  const [rejected, setRejected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    const { data: last } = await supabase.from('phone_verifications').select('status')
      .eq('profile_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle();
    setRejected(last?.status === 'rejected');
    const { data, error: err } = await supabase.rpc('start_phone_verification', { p_profile: id });
    setLoading(false);
    if (err) { setInfo(null); setError(friendlyError(err, lang)); return; }
    setInfo(data as Start);
  }, [id, lang]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  function openWhatsApp() {
    if (!info?.code || !info.whatsapp) return;
    const text = t('phMessage', { code: info.code, pcode: info.public_code ?? '' });
    Linking.openURL(`https://wa.me/${info.whatsapp}?text=${encodeURIComponent(text)}`);
  }

  return (
    <Screen>
      <TopBar />
      <H1>{t('phTitle')}</H1>
      {loading && !info ? <ActivityIndicator color={colors.primary} /> : null}
      {error && <Banner kind="error">{error}</Banner>}
      {error && <Button title={t('phEditProfile')} variant="secondary" onPress={() => router.push(`/profile/${id}/edit`)} />}

      {info?.status === 'verified' && (
        <Card>
          <View style={styles.doneRow}>
            <Icon name="checkmark-circle" size={28} color={colors.success} />
            <Text style={styles.doneText}>{t('phDone')}</Text>
          </View>
          <P muted>{prettyPhone(info.phone)}</P>
        </Card>
      )}

      {info?.status === 'pending' && (
        <>
          {rejected && <Banner kind="error">{t('phRejected')}</Banner>}
          <P>{t('phHelp')}</P>
          <Card>
            <Text style={styles.label}>{t('phNumber')}</Text>
            <Text style={styles.phone}>{prettyPhone(info.phone)}</Text>
            <Text style={styles.label}>{t('phCode')}</Text>
            <Text style={styles.code} testID="phone-code">{info.code}</Text>
          </Card>
          <Button title={t('phOpen')} onPress={openWhatsApp} testID="open-whatsapp" />
          <Banner>{t('phAfter')}</Banner>
          <View style={styles.pending}>
            <Icon name="time-outline" size={18} color={colors.muted} />
            <Text style={styles.pendingText}>{t('phPending')}</Text>
          </View>
          <Button title={t('phRefresh')} variant="secondary" onPress={load} loading={loading} />
          <P muted>{t('phWrong')}</P>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 13, color: colors.muted, fontWeight: '600' },
  phone: { fontSize: 18, fontWeight: '700', color: colors.text, writingDirection: 'ltr' },
  code: { fontSize: 34, fontWeight: '800', letterSpacing: 6, color: colors.primary, writingDirection: 'ltr',
    backgroundColor: colors.chip, borderRadius: radius.md, paddingVertical: space(2), textAlign: 'center' },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  doneText: { fontSize: 17, fontWeight: '700', color: colors.success, flex: 1 },
  pending: { flexDirection: 'row', alignItems: 'center', gap: space(2), justifyContent: 'center' },
  pendingText: { fontSize: 14, color: colors.muted },
});
