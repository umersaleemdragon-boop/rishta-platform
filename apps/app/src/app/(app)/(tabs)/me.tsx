import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar, Icon, Tag } from '../../../components/kit';
import { RemovedByBureauNotice } from '../../../components/RemovedByBureauNotice';
import { StaffMessages } from '../../../components/StaffMessages';
import { TopBar } from '../../../components/TopBar';
import { VerificationCard } from '../../../components/VerificationCard';
import { Banner, Button, Card, Field, H1, H2, P, Row, Screen, YesNo } from '../../../components/ui';
import { useAuth } from '../../../lib/auth';
import { useI18n, useTr, type TKey } from '../../../lib/i18n';
import { friendlyError } from '../../../lib/profile';
import { isBureauClient, useSession } from '../../../lib/session';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

export default function Me() {
  const { t, lang, enumLabel } = useI18n();
  const tr = useTr();
  const { session } = useAuth();
  const { fullName, profiles, active, setActiveId, entitlements, staffRole, refresh } = useSession();
  const [nameInput, setNameInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));

  async function saveName() {
    const name = nameInput.trim();
    if (name.length < 2 || !session) return;
    const { error: err } = await supabase.from('app_users').update({ full_name: name }).eq('id', session.user.id);
    if (err) setError(friendlyError(err, lang)); else refresh();
  }

  const tier = entitlements?.tier ?? 'free';
  const tierLabel = tier === 'free' ? t('planFree') : tier === 'basic' ? (lang === 'ur' ? 'بیسک' : 'Basic') : tier === 'standard' ? (lang === 'ur' ? 'اسٹینڈرڈ' : 'Standard') : (lang === 'ur' ? 'پریمیم' : 'Premium');

  // A client added through a bureau link: the bureau manages the profile; this login only edits details.
  const client = profiles.some(isBureauClient);

  async function setShowNumber(v: boolean) {
    if (!active) return;
    const { error: err } = await supabase.from('profiles').update({ show_number_to_premium: v }).eq('id', active.id);
    if (err) setError(friendlyError(err, lang)); else refresh();
  }

  return (
    <Screen>
      <TopBar />
      <H1>{t('welcome')}{fullName ? `, ${fullName.split(' ')[0]}` : ''}</H1>
      {error && <Banner kind="error">{error}</Banner>}

      {!fullName && (
        <Card>
          <H2>{t('yourNameTitle')}</H2>
          <Field label={t('fullName')} required value={nameInput} onChangeText={setNameInput} help={t('yourNameHelp')} autoComplete="name" maxLength={120} />
          <Button title={t('save')} onPress={saveName} disabled={nameInput.trim().length < 2} />
        </Card>
      )}

      {staffRole && (
        <Pressable accessibilityRole="button" onPress={() => router.push('/admin')} style={styles.staff}>
          <Icon name="shield-checkmark" color="#E9C766" size={22} />
          <Text style={styles.staffText}>{t('staffPanel')}</Text>
          <Icon name="chevron-forward" color="#fff" />
        </Pressable>
      )}

      {client && (
        <View style={styles.client}>
          <Icon name="business" color="#E9C766" size={22} />
          <Text style={styles.staffText}>{tr('Your profile is managed by your marriage bureau', 'آپ کا پروفائل آپ کا میرج بیورو سنبھالتا ہے')}</Text>
          <Text style={styles.clientHelp}>{tr('The bureau finds rishtas and talks to families for you. Here you can keep your details and photos up to date. To use Zaujyn yourself, create a separate account with another email.',
            'بیورو آپ کے لیے رشتے ڈھونڈتا اور خاندانوں سے بات کرتا ہے۔ یہاں آپ اپنی معلومات اور تصاویر اپ ڈیٹ رکھ سکتے ہیں۔ خود زوجین استعمال کرنے کے لیے کسی اور ای میل سے الگ اکاؤنٹ بنائیں۔')}</Text>
          <Text style={styles.clientHelp}>{tr('To get your profile verified (CNIC or interview), ask your bureau — they can apply for you.',
            'پروفائل کی تصدیق (شناختی کارڈ یا انٹرویو) کے لیے اپنے بیورو سے کہیں — وہ آپ کی طرف سے درخواست دے سکتا ہے۔')}</Text>
        </View>
      )}

      {active && !client && (
        <Card>
          <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <View>
              <Text style={styles.label}>{t('myPlan')} · {active.first_name}</Text>
              <Text style={styles.plan}>{tierLabel}</Text>
              {entitlements?.plan_ends_at && <P muted>→ {new Date(entitlements.plan_ends_at).toLocaleDateString()}</P>}
              {entitlements?.has_bureau_service && <Tag label={t('bureauServiceActive')} tone="gold" icon="ribbon-outline" />}
            </View>
            {tier !== 'premium' && <Button title={t('upgrade')} onPress={() => router.push('/upgrade')} />}
          </Row>
          <View style={styles.codeBox}>
            <Text style={styles.label}>{t('memberCode')}</Text>
            <Text selectable style={styles.codeBig}>{active.public_code}</Text>
            <Text style={styles.codeHelp}>{t('memberCodeHelp')}</Text>
          </View>
        </Card>
      )}

      {active && !client && <VerificationCard profileId={active.id} />}

      {active && !client && (
        <Card>
          <YesNo label={t('showNumberPremium')} value={active.show_number_to_premium} onChange={setShowNumber} />
          <P muted>{t('showNumberPremiumHelp')}</P>
        </Card>
      )}

      <H2>{t('myProfiles')}</H2>
      {profiles.length === 0 && <RemovedByBureauNotice />}
      <StaffMessages />
      {profiles.length === 0 && <P muted>{t('noProfiles')}</P>}
      {profiles.map((p) => (
        <Card key={p.id} style={active?.id === p.id && profiles.length > 1 ? { borderColor: colors.primary, borderWidth: 2 } : undefined}>
          <Row style={{ alignItems: 'center' }}>
            <Avatar name={p.first_name} size={48} />
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{p.first_name}</Text>
              <Text style={styles.code}>{p.public_code}{isBureauClient(p) ? '' : ` · ${p.manager_relation ? enumLabel('manager_relation', p.manager_relation) : enumLabel('managed_by', p.managed_by)}`}</Text>
            </View>
            <Tag label={t(`status_${p.status}` as TKey)}
              tone={p.status === 'active' || p.status === 'matched' ? 'green' : p.status === 'suspended' ? 'red' : p.status === 'pending_review' ? 'gold' : 'grey'} />
          </Row>
          <View style={styles.track}><View style={[styles.fill, { width: `${p.completeness}%` }]} /></View>
          <P muted>{t('completeness', { n: p.completeness })}</P>
          {p.status === 'draft' && p.review_note ? <Banner kind="error">{t('reviewNote', { note: p.review_note })}</Banner> : null}
          <Row>
            <View style={{ flexGrow: 1 }}><Button title={p.status === 'draft' ? t('continueProfile') : t('edit')} onPress={() => router.push(`/profile/${p.id}/edit`)} /></View>
            {!client && <View style={{ flexGrow: 1 }}><Button title={t('manageGuardians')} variant="secondary" onPress={() => router.push(`/profile/${p.id}/guardians`)} /></View>}
          </Row>
          <Button title={t('myPhotos')} variant="secondary" onPress={() => router.push(`/profile/${p.id}/photos`)} />
          {profiles.length > 1 && active?.id !== p.id && (
            <Button title={`${t('activeProfile')}: ${p.first_name}`} variant="ghost" onPress={() => setActiveId(p.id)} />
          )}
        </Card>
      ))}
      {!client && <Button title={`+ ${t('createProfile')}`} variant={profiles.length ? 'secondary' : 'primary'}
        onPress={() => router.push('/profile/new')} disabled={profiles.length >= 5} />}
      <Button title={t('setPassword')} variant="ghost" onPress={() => router.push('/account/password')} />
      {!client && <Button title={t('joinAsGuardian')} variant="ghost" onPress={() => router.push('/guardian')} />}
      <Button title={t('signOut')} variant="ghost" onPress={() => supabase.auth.signOut()} />
      <Button title={t('delBtn')} variant="ghost" onPress={() => router.push('/account/delete')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  codeBox: { backgroundColor: '#FBF3DC', borderRadius: radius.md, padding: space(3), gap: 2, marginTop: space(2) },
  codeBig: { fontSize: 24, fontWeight: '800', color: colors.primary, letterSpacing: 1 },
  codeHelp: { fontSize: 12.5, color: '#5E470B' },
  client: { backgroundColor: colors.primary, borderRadius: radius.lg, padding: space(4), gap: space(2) },
  clientHelp: { color: '#C9D3E0', fontSize: 14, lineHeight: 20 },
  staff: { flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: colors.primary, borderRadius: radius.lg, padding: space(4) },
  staffText: { flex: 1, color: '#fff', fontSize: 16, fontWeight: '700' },
  label: { fontSize: 13, color: colors.muted, fontWeight: '600' },
  plan: { fontSize: 22, fontWeight: '800', color: colors.primary },
  name: { fontSize: 18, fontWeight: '700', color: colors.text },
  code: { fontSize: 13, color: colors.muted, marginTop: 2 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.chip, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: colors.accent },
});
