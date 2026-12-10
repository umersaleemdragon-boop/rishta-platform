import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar, EmptyState, GenderCard, Icon, Segmented, Tag } from '../../components/kit';
import { TopBar } from '../../components/TopBar';
import { Button, Row, Screen } from '../../components/ui';
import { heightText, joinDot, useLabels } from '../../lib/format';
import { useI18n, useTr } from '../../lib/i18n';
import { supabase } from '../../lib/supabase';
import { colors, radius, space, themeFor } from '../../lib/theme';

// zaujyn.com/b/CODE — a bureau's public share link. Anyone with the link sees the bureau's
// live client profiles, without an account. No last names, phone numbers, addresses or exact
// dates of birth are ever sent here. Photos appear only when the client agreed (photos_public);
// otherwise a plain picture with a lock is shown.
type PublicProfile = {
  public_code: string; first_name: string; gender: 'male' | 'female'; age: number; height_cm: number | null;
  marital_status: string; children_count: number | null; education_level: string | null; degree_title: string | null;
  profession: string | null; city: string | null; country: string | null; sect: string | null; caste: string | null;
  mother_tongue: string | null; religiosity: string | null; is_hafiz: boolean | null; about: string | null;
  father_occupation: string | null; mother_occupation: string | null; brothers_count: number | null; sisters_count: number | null;
  family_type: string | null; house_ownership: string | null; manager_relation: string | null; verification_level: string;
  has_photo: boolean;
};
type Bureau = { name: string; city: string | null; code: string; phone: string | null; whatsapp: string | null };
type Result = { valid: boolean; failed?: boolean; bureau?: Bureau; profiles?: PublicProfile[] };
const PAGE = 20;

const waNumber = (n: string | null) => {
  const d = (n ?? '').replace(/\D/g, '');
  return d.startsWith('0') ? `92${d.slice(1)}` : d;
};

export default function PublicBureau() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const clean = String(code ?? '').toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 16);
  const { isRTL } = useI18n();
  const tr = useTr();
  const [data, setData] = useState<Result | null>(null);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [gender, setGender] = useState<'any' | 'female' | 'male'>('any');
  const [shown, setShown] = useState(PAGE);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setData(null);
    supabase.rpc('public_bureau_profiles', { p_code: clean }).then(({ data: d, error }) => {
      if (!alive) return;
      // A network problem is not a broken link: offer "Try again" instead.
      const r = (error ? { valid: false, failed: true } : d ?? { valid: false }) as Result;
      setData(r);
      if (r.valid && r.profiles?.some((p) => p.has_photo)) {
        supabase.functions.invoke('public-photos', { body: { code: clean } })
          .then(({ data: ph }) => { if (alive) setPhotos(((ph as { photos?: Record<string, string> })?.photos) ?? {}); })
          .catch(() => {});
      }
    });
    return () => { alive = false; };
  }, [clean, attempt]);

  useEffect(() => {
    if (Platform.OS === 'web' && data?.bureau) document.title = `${data.bureau.name} · Zaujyn`;
  }, [data]);

  const list = useMemo(() => (data?.profiles ?? []).filter((p) => gender === 'any' || p.gender === gender), [data, gender]);
  useEffect(() => { setShown(PAGE); }, [gender]);

  if (!data) return <Screen><TopBar /><ActivityIndicator color={colors.primary} style={{ marginTop: space(10) }} /></Screen>;
  if (data.failed) {
    return (
      <Screen>
        <TopBar />
        <EmptyState icon="cloud-offline-outline" text={tr('Could not load the profiles. Please check your internet and try again.',
          'پروفائل لوڈ نہیں ہو سکے۔ اپنا انٹرنیٹ چیک کر کے دوبارہ کوشش کریں۔')}
          action={<Button title={tr('Try again', 'دوبارہ کوشش کریں')} onPress={() => setAttempt((n) => n + 1)} />} />
      </Screen>
    );
  }
  if (!data.valid || !data.bureau) {
    return (
      <Screen>
        <TopBar />
        <EmptyState icon="link-outline" text={tr('This link is not working. It may have been switched off. Please ask the bureau for a new link.',
          'یہ لنک کام نہیں کر رہا۔ ہو سکتا ہے بند کر دیا گیا ہو۔ براہِ کرم بیورو سے نیا لنک لیں۔')}
          action={<Button title={tr('Go to Zaujyn', 'زوجین پر جائیں')} variant="secondary" onPress={() => Linking.openURL('https://zaujyn.com')} />} />
      </Screen>
    );
  }
  const b = data.bureau;
  const girls = (data.profiles ?? []).filter((p) => p.gender === 'female').length;
  const boys = (data.profiles ?? []).length - girls;
  const contact = (p?: PublicProfile) => {
    const msg = p
      ? tr(`Assalam o Alaikum. I saw rishta profile ${p.public_code} (${p.first_name}, ${p.age}) on Zaujyn and would like to know more.`,
        `السلام علیکم۔ میں نے زوجین پر رشتہ پروفائل ${p.public_code} (${p.first_name}، ${p.age}) دیکھا ہے، مزید معلومات چاہیے۔`)
      : tr('Assalam o Alaikum. I saw your rishta profiles on Zaujyn.', 'السلام علیکم۔ میں نے زوجین پر آپ کے رشتہ پروفائل دیکھے ہیں۔');
    const n = waNumber(b.whatsapp);
    if (n) Linking.openURL(`https://wa.me/${n}?text=${encodeURIComponent(msg)}`);
    else if (b.phone) Linking.openURL(`tel:${b.phone}`);
  };

  return (
    <Screen>
      <TopBar />
      <View style={styles.head}>
        <Text style={styles.kicker}>{tr('Rishta profiles from', 'رشتہ پروفائل از')}</Text>
        <Text style={styles.title}>{b.name}</Text>
        <Text style={styles.sub}>{joinDot(b.city, tr(`${girls} ${girls === 1 ? 'girl' : 'girls'} · ${boys} ${boys === 1 ? 'boy' : 'boys'}`, `${girls} لڑکیاں · ${boys} لڑکے`))}</Text>
        {(b.whatsapp || b.phone) && (
          <Row style={{ marginTop: space(2) }}>
            {b.whatsapp && <View style={{ flex: 1 }}><Button title={tr('WhatsApp the bureau', 'بیورو کو واٹس ایپ کریں')} onPress={() => contact()} color="#1E7B4F" /></View>}
            {b.phone && <View style={{ flex: 1 }}><Button title={tr('Call', 'کال کریں')} variant="secondary" onPress={() => Linking.openURL(`tel:${b.phone}`)} /></View>}
          </Row>
        )}
      </View>

      <Segmented value={gender} onChange={setGender} options={[
        { value: 'any', label: tr('All', 'سب') },
        { value: 'female', label: tr('Girls', 'لڑکیاں') },
        { value: 'male', label: tr('Boys', 'لڑکے') },
      ]} />

      {list.length === 0 && <EmptyState icon="people-outline" text={tr('No profiles to show right now.', 'ابھی دکھانے کو کوئی پروفائل نہیں۔')} />}
      {list.slice(0, shown).map((p) => (
        <PublicCard key={p.public_code} p={p} photo={photos[p.public_code]} isRTL={isRTL}
          onContact={b.whatsapp || b.phone ? () => contact(p) : undefined} />
      ))}
      {list.length > shown && (
        <Button title={tr(`Show more (${list.length - shown})`, `مزید دکھائیں (${list.length - shown})`)} variant="secondary"
          onPress={() => setShown((n) => n + PAGE)} />
      )}

      <View style={styles.foot}>
        <Icon name="lock-closed-outline" size={16} color={colors.muted} />
        <Text style={styles.footText}>
          {tr(`Shared by ${b.name} on Zaujyn. Phone numbers and family details stay with the bureau — contact them to take a rishta forward.`,
            `${b.name} نے زوجین پر شیئر کیا۔ فون نمبر اور خاندانی تفصیل بیورو کے پاس رہتی ہے — رشتہ آگے بڑھانے کے لیے ان سے رابطہ کریں۔`)}
        </Text>
      </View>
    </Screen>
  );
}

function PublicCard({ p, photo, onContact, isRTL }: { p: PublicProfile; photo?: string; onContact?: () => void; isRTL: boolean }) {
  const { enumLabel } = useI18n();
  const tr = useTr();
  const { lbl } = useLabels();
  const [open, setOpen] = useState(false);
  const th = themeFor(p.gender);
  const work = joinDot(p.degree_title || enumLabel('education_level', p.education_level), p.profession);
  const details = ([
    [tr('Marital status', 'ازدواجی حیثیت'), joinDot(enumLabel('marital_status', p.marital_status),
      p.children_count ? tr(`${p.children_count} children`, `${p.children_count} بچے`) : '')],
    [tr('Mother tongue', 'مادری زبان'), lbl('mother_tongue', p.mother_tongue)],
    [tr('Religious practice', 'دینی رجحان'), joinDot(enumLabel('religiosity', p.religiosity), p.is_hafiz ? tr('Hafiz-e-Quran', 'حافظِ قرآن') : '')],
    [tr('Father', 'والد'), p.father_occupation],
    [tr('Mother', 'والدہ'), p.mother_occupation],
    [tr('Brothers / sisters', 'بھائی / بہنیں'), p.brothers_count != null || p.sisters_count != null ? `${p.brothers_count ?? 0} / ${p.sisters_count ?? 0}` : ''],
    [tr('Family', 'خاندان'), joinDot(enumLabel('family_type', p.family_type), enumLabel('house_ownership', p.house_ownership))],
  ] as [string, string | null][]).filter(([, v]) => !!v);

  return (
    <GenderCard gender={p.gender}>
      <Row style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
        {photo ? (
          <View style={[styles.photo, th && { borderColor: th.ring }]}
            {...(Platform.OS === 'web' ? ({ onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault() } as object) : {})}>
            <Image source={{ uri: photo }} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityLabel={p.first_name} />
          </View>
        ) : <Avatar name={p.first_name} size={72} gender={p.gender} locked />}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={[styles.name, th && { color: th.accent }]} numberOfLines={1}>{p.first_name}, {p.age}</Text>
          {!!work && <Text style={styles.line}>{work}</Text>}
          <Text style={styles.sub2}>{joinDot(lbl('city', p.city), lbl('sect', p.sect), lbl('caste', p.caste), heightText(p.height_cm))}</Text>
          <Text style={styles.code}>{p.public_code}</Text>
        </View>
      </Row>
      <Row style={{ gap: 6 }}>
        <Tag label={enumLabel('marital_status', p.marital_status)} tone="grey" />
        {p.verification_level === 'cnic' && <Tag label={tr('CNIC verified', 'شناختی کارڈ تصدیق شدہ')} icon="card-outline" />}
        {p.verification_level === 'bureau' && <Tag label={tr('Verified by bureau', 'بیورو سے تصدیق شدہ')} tone="gold" icon="shield-checkmark-outline" />}
        {!photo && <Tag label={tr('Photo on request', 'تصویر درخواست پر')} tone="grey" icon="lock-closed-outline" />}
      </Row>
      {open && (
        <View style={[styles.more, th && { borderTopColor: th.border }]}>
          {!!p.about && <Text style={[styles.about, isRTL && { textAlign: 'right' }]}>{p.about}</Text>}
          {details.map(([k, v]) => (
            <View key={k} style={styles.kv}>
              <Text style={styles.k}>{k}</Text>
              <Text style={styles.v}>{v}</Text>
            </View>
          ))}
        </View>
      )}
      <Row>
        <View style={{ flex: 1 }}>
          <Button title={open ? tr('Less', 'کم') : tr('More details', 'مزید تفصیل')} variant="secondary" color={th?.accent} onPress={() => setOpen(!open)} />
        </View>
        {onContact && (
          <View style={{ flex: 1 }}>
            <Button title={tr('Ask about this', 'اس کے بارے میں پوچھیں')} color={th?.button} onPress={onContact} />
          </View>
        )}
      </Row>
    </GenderCard>
  );
}

const styles = StyleSheet.create({
  head: { backgroundColor: colors.primary, borderRadius: radius.lg, padding: space(4), gap: 4 },
  kicker: { color: '#E9C766', fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  title: { color: '#fff', fontSize: 24, fontWeight: '800' },
  sub: { color: '#C9D3E0', fontSize: 14 },
  photo: { width: 72, height: 72, borderRadius: 36, overflow: 'hidden', borderWidth: 2, borderColor: colors.border },
  name: { fontSize: 18, fontWeight: '800', color: colors.text },
  line: { fontSize: 14, color: '#3C4148' },
  sub2: { fontSize: 13, color: colors.muted },
  code: { fontSize: 12, color: colors.muted, marginTop: 2 },
  more: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space(3), gap: space(2) },
  about: { fontSize: 14.5, lineHeight: 21, color: colors.text },
  kv: { flexDirection: 'row', gap: space(3) },
  k: { width: '40%', fontSize: 13.5, color: colors.muted },
  v: { flex: 1, fontSize: 14, color: colors.text, fontWeight: '600' },
  foot: { flexDirection: 'row', gap: space(2), alignItems: 'flex-start', paddingVertical: space(2) },
  footText: { flex: 1, fontSize: 13, color: colors.muted, lineHeight: 19 },
});
