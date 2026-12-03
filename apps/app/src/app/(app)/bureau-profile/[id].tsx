import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';
import { Avatar, BureauTag, Tag, VerificationTags } from '../../../components/kit';
import { TopBar } from '../../../components/TopBar';
import { Banner, Button, Card, ChipSelect, Field, H2, P, Row, Screen } from '../../../components/ui';
import { heightText, joinDot, useLabels } from '../../../lib/format';
import { useI18n, useTr, type TKey } from '../../../lib/i18n';
import { friendlyError } from '../../../lib/profile';
import { supabase } from '../../../lib/supabase';
import { colors, space } from '../../../lib/theme';

type Detail = Record<string, unknown> & {
  id: string; public_code: string; first_name: string; gender: 'male' | 'female'; age: number; status: string; review_note: string | null;
  verification_level: string; is_mine: boolean; client_has_login: boolean; income_band: string | null;
  bureau: { id: string; name: string; city: string | null; code: string; phone: string | null; whatsapp: string | null };
  contact: { phone: string | null; whatsapp: string | null; last_name: string | null; address: string | null } | null;
  looking_for: { age_min: number | null; age_max: number | null; cities: string[]; sects: string[]; notes: string | null } | null;
};
type Mine = { profile_id: string; first_name: string; public_code: string; status: string };

const waLink = (n: string) => `https://wa.me/${n.replace(/\D/g, '').replace(/^0/, '92')}`;

// A bureau profile as a bureau login sees it: own client (manage) or another bureau's (send interest).
export default function BureauProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang, enumLabel } = useI18n();
  const tr = useTr();
  const { lbl } = useLabels();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mine, setMine] = useState<Mine[]>([]);
  const [from, setFrom] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useFocusEffect(useCallback(() => {
    supabase.rpc('bureau_profile_detail', { p_target: id }).then(async ({ data, error: err }) => {
      if (err) { setError(friendlyError(err, lang)); return; }
      const det = data as Detail;
      setD(det);
      if (!det.is_mine) {
        const { data: m } = await supabase.rpc('bureau_browse', { p_scope: 'mine', p_bureau: null,
          p_filters: { gender: det.gender === 'male' ? 'female' : 'male' }, p_limit: 100, p_offset: 0 });
        const live = ((m ?? []) as Mine[]).filter((x) => x.status === 'active');
        setMine(live);
        if (live.length === 1) setFrom(live[0].profile_id);
      }
    });
  }, [id, lang]));

  async function sendInterest() {
    if (!from) return;
    setBusy(true); setError(null);
    const { error: err } = await supabase.rpc('send_interest', { p_from: from, p_to: id, p_message: note.trim() || null });
    setBusy(false);
    if (err) { setError(friendlyError(err, lang)); return; }
    setSent(true);
  }

  if (!d) return <Screen><TopBar back />{error ? <Banner kind="error">{error}</Banner> : <ActivityIndicator color={colors.primary} />}</Screen>;

  const s = (k: string) => (d[k] == null ? null : String(d[k]));
  const rows = ([
    [t('maritalStatus'), enumLabel('marital_status', s('marital_status'))],
    [t('educationLevel'), joinDot(enumLabel('education_level', s('education_level')), s('degree_title'), s('institution'))],
    [t('profession'), s('profession')],
    [t('income'), s('income_band')],
    [t('sect'), joinDot(lbl('sect', s('sect')), lbl('caste', s('caste')), lbl('mother_tongue', s('mother_tongue')))],
    [t('city'), joinDot(lbl('city', s('city')), lbl('country', s('country')))],
    [t('fatherOccupation'), s('father_occupation')],
    [t('motherOccupation'), s('mother_occupation')],
    [`${t('brothers')} / ${t('sisters')}`, `${d.brothers_count ?? 0} / ${d.sisters_count ?? 0}`],
    [t('familyType'), joinDot(enumLabel('family_type', s('family_type')), enumLabel('house_ownership', s('house_ownership')), s('house_size'))],
    [t('familyStatus'), enumLabel('socioeconomic_class', s('socioeconomic_class'))],
  ] as [string, string | null][]).filter(([, v]) => !!v && v !== '0 / 0');
  const lf = d.looking_for;

  return (
    <Screen>
      <TopBar back />
      {error && <Banner kind="error">{error}</Banner>}
      <Card style={{ alignItems: 'center' }}>
        <Avatar name={d.first_name} size={80} />
        <Text style={styles.name}>{d.first_name}{d.contact?.last_name ? ` ${d.contact.last_name}` : ''}, {d.age}</Text>
        <P muted style={{ textAlign: 'center' }}>{joinDot(d.public_code, enumLabel('gender', d.gender), heightText(d.height_cm as number | null))}</P>
        <Row style={{ justifyContent: 'center' }}>
          {d.is_mine
            ? <Tag label={t(`status_${d.status}` as TKey)} tone={d.status === 'active' ? 'green' : d.status === 'pending_review' ? 'gold' : 'grey'} />
            : <BureauTag name={d.bureau.name} />}
          {d.is_mine && d.client_has_login && <Tag label={tr('Filled by client', 'کلائنٹ نے بھرا')} icon="link-outline" />}
        </Row>
        <VerificationTags level={d.verification_level} />
      </Card>

      {d.is_mine && d.status === 'draft' && d.review_note ? <Banner kind="error">{t('reviewNote', { note: d.review_note })}</Banner> : null}
      {d.is_mine && d.status === 'draft' && (
        <Banner>{tr('Draft: complete the details and press Submit on the last step. Zaujyn checks it before it goes live.',
          'مسودہ: معلومات مکمل کریں اور آخری مرحلے پر جمع کریں۔ زوجین ٹیم چیک کرنے کے بعد اسے فعال کرے گی۔')}</Banner>
      )}

      {d.is_mine && (
        <Row>
          <View style={{ flex: 1 }}><Button title={t('edit')} onPress={() => router.push(`/profile/${d.id}/edit`)} /></View>
          <View style={{ flex: 1 }}><Button title={t('myPhotos')} variant="secondary" onPress={() => router.push(`/profile/${d.id}/photos`)} /></View>
        </Row>
      )}

      <Card>
        <H2>{tr('Contact', 'رابطہ')}</H2>
        {d.contact?.phone || d.contact?.whatsapp ? (
          <>
            {d.contact.phone && <Text selectable style={styles.num}>{d.contact.phone}</Text>}
            {d.contact.whatsapp && d.contact.whatsapp !== d.contact.phone && <Text selectable style={styles.sub}>WhatsApp: {d.contact.whatsapp}</Text>}
            {d.contact.address && <Text style={styles.sub}>{d.contact.address}</Text>}
          </>
        ) : d.is_mine ? (
          <P muted>{tr('No number yet. Add it on the last step of Edit.', 'ابھی نمبر نہیں۔ ایڈٹ کے آخری مرحلے میں درج کریں۔')}</P>
        ) : (
          <P muted>{tr(`${d.bureau.name} keeps this number private. Send an interest or call their office.`, `${d.bureau.name} یہ نمبر نجی رکھتا ہے۔ دلچسپی بھیجیں یا ان کے دفتر فون کریں۔`)}</P>
        )}
        {!d.is_mine && (
          <Row>
            {d.bureau.phone && <View style={{ flexGrow: 1 }}><Button title={`${tr('Office', 'دفتر')}: ${d.bureau.phone}`} variant="secondary" onPress={() => Linking.openURL(`tel:${d.bureau.phone}`)} /></View>}
            {d.bureau.whatsapp && <View style={{ flexGrow: 1 }}><Button title="WhatsApp" variant="secondary" onPress={() => Linking.openURL(waLink(d.bureau.whatsapp!))} /></View>}
          </Row>
        )}
      </Card>

      {!d.is_mine && (
        <Card>
          <H2>{tr('Send interest', 'دلچسپی بھیجیں')}</H2>
          {sent ? <Banner kind="success">{tr(`Interest sent to ${d.bureau.name}. You will see their answer in Inbox.`, `${d.bureau.name} کو دلچسپی بھیج دی گئی۔ جواب ان باکس میں آئے گا۔`)}</Banner>
            : mine.length === 0 ? <P muted>{tr('You need an approved client of the opposite gender first.', 'پہلے آپ کے پاس مخالف جنس کا منظور شدہ کلائنٹ ہونا چاہیے۔')}</P>
            : (
              <>
                <ChipSelect label={tr('From which of your clients?', 'آپ کے کس کلائنٹ کی طرف سے؟')} value={from} onChange={setFrom}
                  options={mine.map((m) => ({ value: m.profile_id, label: `${m.first_name} (${m.public_code})` }))} required />
                <Field label={tr('Message (optional)', 'پیغام (اختیاری)')} value={note} onChangeText={setNote} multiline maxLength={500} />
                <Button title={tr('Send interest', 'دلچسپی بھیجیں')} onPress={sendInterest} loading={busy} disabled={!from} />
              </>
            )}
        </Card>
      )}

      {s('about') && <Card><H2>{t('aboutFamily')}</H2><P>{s('about')}</P>{s('family_about') && <P muted>{s('family_about')}</P>}</Card>}
      <Card>
        {rows.map(([k, v]) => (
          <View key={k} style={styles.kv}><Text style={styles.k}>{k}</Text><Text style={styles.v}>{v}</Text></View>
        ))}
      </Card>
      {lf && (
        <Card>
          <H2>{t('lookingFor')}</H2>
          <P>{joinDot(lf.age_min || lf.age_max ? `${lf.age_min ?? 18}–${lf.age_max ?? 80}` : null,
            lf.cities?.map((c) => lbl('city', c)).join(', '), lf.sects?.map((x) => lbl('sect', x)).join(', '))}</P>
          {lf.notes && <P muted>{lf.notes}</P>}
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 22, fontWeight: '800', color: colors.text, marginTop: space(2), textAlign: 'center' },
  num: { fontSize: 22, fontWeight: '800', color: colors.primary },
  sub: { fontSize: 14, color: colors.muted },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: space(3), paddingVertical: space(2), borderBottomWidth: 1, borderBottomColor: colors.border },
  k: { fontSize: 14, color: colors.muted, flexShrink: 0 },
  v: { fontSize: 14, color: colors.text, fontWeight: '600', flex: 1, textAlign: 'right' },
});
