import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState, useRef } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { DisplayPhoto } from '../../../components/DisplayPhoto';
import { BureauTag, EmptyState, GenderCard, Tag, VerificationTags } from '../../../components/kit';
import { TopBar } from '../../../components/TopBar';
import { Banner, Button, H1, P, Row, Screen } from '../../../components/ui';
import { heightText, joinDot, useLabels } from '../../../lib/format';
import { useI18n, useTr } from '../../../lib/i18n';
import { friendlyError } from '../../../lib/profile';
import { canBrowse, useSession } from '../../../lib/session';
import { supabase } from '../../../lib/supabase';
import { colors, oppositeGender, radius, space, themeFor } from '../../../lib/theme';

type Card = {
  profile_id: string; public_code: string; first_name: string | null; age: number; height_cm: number | null; city: string | null;
  education_level: string | null; degree_title: string | null; profession: string | null; sect: string | null; caste: string | null;
  verification_level: string; match_score: number; has_display_photo: boolean; interest_status: string | null;
  bureau_id: string; bureau_name: string; bureau_city: string | null; is_platform: boolean;
};
const PAGE = 20;

// Profiles added by marriage bureaus (including Zaujyn's own office clients).
// They never appear in Matches; contact goes to the bureau that manages them.
export default function BureauRishtas() {
  const { t, lang, enumLabel } = useI18n();
  const tr = useTr();
  const { lbl } = useLabels();
  const { active, loading: sessionLoading, entitlements } = useSession();
  const [items, setItems] = useState<Card[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);

  const load = useCallback(async (offset = 0) => {
    if (!active || !canBrowse(active)) { setLoading(false); return; }
    setLoading(offset === 0); setError(null);
    const { data, error: err } = await supabase.rpc('search_bureau_profiles', { p_viewer: active.id, p_filters: {}, p_limit: PAGE, p_offset: offset });
    if (err) setError(friendlyError(err, lang));
    const rows = (data ?? []) as Card[];
    setItems((prev) => (offset === 0 ? rows : [...prev, ...rows]));
    setMore(rows.length === PAGE);
    setLoading(false);
  }, [active, lang]);
  // reload on filter / profile change or after 5+ minutes away, not on every tab switch
  const lastLoad = useRef<{ key: unknown; at: number }>({ key: null, at: 0 });
  useFocusEffect(useCallback(() => {
    if (lastLoad.current.key === load && Date.now() - lastLoad.current.at < 5 * 60 * 1000) return;
    lastLoad.current = { key: load, at: Date.now() };
    load(0);
  }, [load]));

  async function sendInterest(c: Card) {
    if (!active) return;
    setSending(c.profile_id); setError(null);
    const { error: err } = await supabase.rpc('send_interest', { p_from: active.id, p_to: c.profile_id, p_message: null });
    setSending(null);
    if (err) { if (err.message === 'upgrade_required') { router.push('/upgrade'); return; } setError(friendlyError(err, lang)); return; }
    setItems((prev) => prev.map((x) => (x.profile_id === c.profile_id ? { ...x, interest_status: 'pending' } : x)));
  }

  const free = entitlements?.tier === 'free';
  const seesPhotos = !!entitlements?.can_see_display_photos;

  if (sessionLoading) return <Screen><ActivityIndicator color={colors.primary} /></Screen>;
  if (!active || !canBrowse(active)) {
    return (
      <Screen>
        <TopBar />
        <H1>{tr('Bureau rishtas', 'بیورو کے رشتے')}</H1>
        <EmptyState icon="person-add-outline" text={t('needProfile')} action={
          <Button title={active ? t('continueProfile') : t('createProfile')}
            onPress={() => router.push(active ? `/profile/${active.id}/edit` : '/profile/new')} />} />
      </Screen>
    );
  }

  return (
    <Screen>
      <TopBar />
      <View>
        <H1>{tr('Bureau rishtas', 'بیورو کے رشتے')}</H1>
        <P muted>{tr('Profiles added by marriage bureaus. Your interest and chat go to the bureau that manages the profile.',
          'یہ پروفائل میرج بیوروز نے شامل کیے ہیں۔ آپ کی دلچسپی اور بات چیت اس بیورو سے ہو گی جو پروفائل سنبھالتا ہے۔')}</P>
      </View>
      {free && (
        <View style={styles.upsell}>
          <Text style={styles.upsellText}>{tr('Contacting a bureau needs the Standard plan.', 'بیورو سے رابطے کے لیے اسٹینڈرڈ پلان ضروری ہے۔')}</Text>
          <Button title={t('seePlans')} onPress={() => router.push('/upgrade')} />
        </View>
      )}
      {error && <Banner kind="error">{error}</Banner>}
      {loading && <ActivityIndicator color={colors.primary} style={{ marginTop: space(6) }} />}
      {!loading && items.length === 0 && !error && (
        <EmptyState icon="business-outline" text={tr('No bureau profiles match your preferences yet.', 'ابھی آپ کی پسند کے مطابق بیورو کا کوئی پروفائل نہیں۔')} />
      )}

      {items.map((c) => {
        const title = c.first_name ? `${c.first_name}, ${c.age}` : `${c.public_code} · ${c.age}`;
        const work = joinDot(c.degree_title || enumLabel('education_level', c.education_level), c.profession);
        const g = oppositeGender(active.gender);
        const th = themeFor(g);
        return (
          <GenderCard key={c.profile_id} gender={g}>
            <Row style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
              <DisplayPhoto owner={c.profile_id} viewer={active.id} name={c.first_name ?? c.public_code.slice(-1)} size={60} gender={g}
                show={seesPhotos && c.has_display_photo} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Row style={{ justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'nowrap' }}>
                  <Text style={styles.name} numberOfLines={1}>{title}</Text>
                  <Tag label={t('matchPct', { n: c.match_score })} tone="green" />
                </Row>
                {!!work && <Text style={styles.line}>{work}</Text>}
                <Text style={styles.sub}>{joinDot(lbl('city', c.city), lbl('sect', c.sect), lbl('caste', c.caste), heightText(c.height_cm))}</Text>
              </View>
            </Row>
            <Row style={{ gap: 6 }}>
              <BureauTag name={c.bureau_name} />
              <VerificationTags level={c.verification_level} />
            </Row>
            <Row>
              <View style={{ flex: 1 }}>
                <Button title={t('viewProfile2')} variant="secondary" color={th?.accent} onPress={() => router.push(`/member/${c.profile_id}`)} />
              </View>
              <View style={{ flex: 1 }}>
                {c.interest_status
                  ? <View style={styles.sentBox}><Text style={styles.sentText}>{t(`status_i_${c.interest_status}` as never)}</Text></View>
                  : <Button title={t('sendInterest')} loading={sending === c.profile_id} color={th?.button}
                      onPress={() => (free ? router.push('/upgrade') : sendInterest(c))} />}
              </View>
            </Row>
          </GenderCard>
        );
      })}
      {more && <Button title="…" variant="ghost" onPress={() => load(items.length)} />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  upsell: { backgroundColor: '#FBF3DC', borderColor: '#EBD9A6', borderWidth: 1, borderRadius: radius.lg, padding: space(4), gap: space(3) },
  upsellText: { color: '#5E470B', fontSize: 14, lineHeight: 20 },
  name: { flexShrink: 1, fontSize: 18, fontWeight: '700', color: colors.text },
  line: { fontSize: 14, color: '#3C4148', marginTop: 3 },
  sub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  sentBox: { minHeight: 48, borderRadius: radius.md, backgroundColor: colors.successBg, alignItems: 'center', justifyContent: 'center' },
  sentText: { color: colors.success, fontWeight: '700', fontSize: 15 },
});
