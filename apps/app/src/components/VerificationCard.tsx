import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useI18n, useTr } from '../lib/i18n';
import { friendlyError } from '../lib/profile';
import { supabase } from '../lib/supabase';
import { colors, radius, space } from '../lib/theme';
import { Icon, type IconName } from './kit';
import { Banner, Button, Card, ChipSelect, Field, H2, P, Row } from './ui';

type Check = { status: string; note?: string | null; mode?: string | null } | null;
type Status = { level: 'none' | 'phone' | 'cnic' | 'bureau'; phone: Check; cnic: Check; bureau: Check };
const RANK = { none: 0, phone: 1, cnic: 2, bureau: 3 } as const;

// One place for a profile's three checks: mobile number, CNIC + selfie, and an interview by
// the Zaujyn bureau. Shown on the Me tab (members) and on a bureau's client page.
export function VerificationCard({ profileId, forClient }: { profileId: string; forClient?: boolean }) {
  const { lang } = useI18n();
  const tr = useTr();
  const [s, setS] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(false);
  const [mode, setMode] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('verification_status', { p_profile: profileId });
    if (err) setError(friendlyError(err, lang)); else setS(data as Status);
  }, [profileId, lang]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function request() {
    if (!mode) { setError(tr('Please choose how the interview should happen.', 'براہِ کرم انٹرویو کا طریقہ منتخب کریں۔')); return; }
    setBusy(true); setError(null);
    const { error: err } = await supabase.rpc('request_bureau_verification', { p_profile: profileId, p_mode: mode, p_phone: phone, p_note: note.trim() || null });
    setBusy(false);
    if (err) { setError(friendlyError(err, lang)); return; }
    setForm(false); load();
  }
  async function cancel() {
    setBusy(true); setError(null);
    const { error: err } = await supabase.rpc('cancel_bureau_verification', { p_profile: profileId });
    setBusy(false);
    if (err) setError(friendlyError(err, lang)); else load();
  }

  if (!s) return <Card>{error ? <Banner kind="error">{error}</Banner> : <ActivityIndicator color={colors.primary} />}</Card>;
  const rank = RANK[s.level];
  const who = forClient ? tr('the client', 'کلائنٹ') : tr('you', 'آپ');
  const levelText = [tr('Not verified yet', 'ابھی تصدیق نہیں ہوئی'), tr('Mobile verified', 'موبائل تصدیق شدہ'),
    tr('CNIC verified', 'شناختی کارڈ تصدیق شدہ'), tr('Bureau verified', 'بیورو سے تصدیق شدہ')][rank];
  const modeText = (m?: string | null) => m === 'in_person' ? tr('at the office', 'دفتر میں') : m === 'video' ? tr('by video call', 'ویڈیو کال پر') : tr('by phone call', 'فون کال پر');
  const rejected = (c: Check) => c?.status === 'rejected' && c.note !== 'cancelled';

  return (
    <Card style={styles.card}>
      <Row style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'nowrap' }}>
        <View style={{ flex: 1 }}>
          <H2>{tr('Get verified', 'تصدیق کروائیں')}</H2>
          <Text style={styles.now}>{levelText}</Text>
        </View>
        <Icon name={rank >= 2 ? 'shield-checkmark' : 'shield-outline'} size={34} color={rank >= 2 ? colors.success : colors.accent} />
      </Row>
      <View style={styles.bar}>{[1, 2, 3].map((n) => <View key={n} style={[styles.seg, rank >= n && styles.segOn]} />)}</View>
      <P muted>{tr('Verified profiles get more replies. Families trust a badge they can see.', 'تصدیق شدہ پروفائلز کو زیادہ جواب ملتے ہیں۔ خاندان نظر آنے والے بیج پر بھروسہ کرتے ہیں۔')}</P>
      {error && <Banner kind="error">{error}</Banner>}

      <Step icon="logo-whatsapp" title={tr('1. Mobile number', '1۔ موبائل نمبر')}
        help={tr('Send a short code from your WhatsApp. Takes 1 minute.', 'اپنے واٹس ایپ سے ایک مختصر کوڈ بھیجیں۔ 1 منٹ لگتا ہے۔')}
        done={rank >= 1 || s.phone?.status === 'verified'}
        pending={s.phone?.status === 'pending' ? tr('Waiting for our team to confirm', 'ہماری ٹیم کی تصدیق کا انتظار') : null}
        action={<Button title={tr('Verify mobile', 'موبائل کی تصدیق')} variant="secondary" onPress={() => router.push(`/profile/${profileId}/phone`)} testID="ver-phone" />} />

      <Step icon="card-outline" title={tr('2. CNIC + selfie', '2۔ شناختی کارڈ + سیلفی')}
        help={tr(`Upload both sides of the CNIC and a selfie of ${who}. Only our verification team sees them.`, `شناختی کارڈ کے دونوں رخ اور ${who === 'you' ? 'اپنی' : 'کلائنٹ کی'} سیلفی اپلوڈ کریں۔ صرف ہماری تصدیقی ٹیم دیکھتی ہے۔`)}
        done={rank >= 2}
        pending={s.cnic?.status === 'pending' ? tr('Being checked by our team', 'ہماری ٹیم چیک کر رہی ہے') : null}
        problem={rejected(s.cnic) ? tr(`Not accepted${s.cnic?.note ? `: ${s.cnic.note}` : ''}. Please try again.`, `منظور نہیں ہوا${s.cnic?.note ? `: ${s.cnic.note}` : ''}۔ دوبارہ کوشش کریں۔`) : null}
        action={s.cnic?.status === 'pending' ? null : <Button title={rejected(s.cnic) ? tr('Try again', 'دوبارہ کوشش کریں') : tr('Upload CNIC', 'شناختی کارڈ اپلوڈ کریں')} variant="secondary" onPress={() => router.push(`/profile/${profileId}/verify`)} testID="ver-cnic" />} />

      <Step icon="shield-checkmark-outline" title={tr('3. Bureau interview (highest badge)', '3۔ بیورو انٹرویو (سب سے اعلیٰ بیج)')}
        help={tr('A short interview with the Zaujyn bureau team — at our office, by video call or by phone. Free for now.', 'زوجین بیورو ٹیم کے ساتھ مختصر انٹرویو — ہمارے دفتر میں، ویڈیو کال یا فون پر۔ فی الحال مفت۔')}
        done={rank >= 3}
        pending={s.bureau?.status === 'pending' ? tr(`Requested (${modeText(s.bureau.mode)}). Our team will call to fix a time.`, `درخواست بھیج دی گئی (${modeText(s.bureau.mode)})۔ ہماری ٹیم وقت طے کرنے کے لیے فون کرے گی۔`) : null}
        problem={rejected(s.bureau) ? tr(`Not completed${s.bureau?.note ? `: ${s.bureau.note}` : ''}. You can ask again.`, `مکمل نہیں ہوا${s.bureau?.note ? `: ${s.bureau.note}` : ''}۔ آپ دوبارہ درخواست دے سکتے ہیں۔`) : null}
        action={s.bureau?.status === 'pending'
          ? <Button title={tr('Cancel request', 'درخواست منسوخ کریں')} variant="ghost" loading={busy} onPress={cancel} />
          : !form ? <Button title={tr('Request free interview', 'مفت انٹرویو کی درخواست')} onPress={() => setForm(true)} testID="ver-bureau" /> : null} />

      {form && rank < 3 && s.bureau?.status !== 'pending' && (
        <View style={styles.form}>
          <ChipSelect label={tr('How should the interview happen?', 'انٹرویو کیسے ہو؟')} required value={mode} onChange={setMode} options={[
            { value: 'in_person', label: tr('At the office', 'دفتر میں') },
            { value: 'video', label: tr('Video call', 'ویڈیو کال') },
            { value: 'phone', label: tr('Phone call', 'فون کال') },
          ]} />
          <Field label={tr('Number we should call', 'جس نمبر پر ہم فون کریں')} required value={phone} onChangeText={setPhone}
            keyboardType="phone-pad" maxLength={20} placeholder="03XX XXXXXXX" testID="ver-phone-input" />
          <Field label={tr('Best time / note', 'بہترین وقت / نوٹ')} value={note} onChangeText={setNote} maxLength={300}
            placeholder={tr('e.g. evenings after 6 pm', 'مثلاً شام 6 بجے کے بعد')} />
          <Row>
            <View style={{ flex: 1 }}><Button title={tr('Back', 'واپس')} variant="secondary" onPress={() => setForm(false)} /></View>
            <View style={{ flex: 1 }}><Button title={tr('Send request', 'درخواست بھیجیں')} loading={busy} onPress={request}
              disabled={phone.replace(/\D/g, '').length < 10} testID="ver-bureau-send" /></View>
          </Row>
        </View>
      )}
    </Card>
  );
}

function Step({ icon, title, help, done, pending, problem, action }: {
  icon: IconName; title: string; help: string; done: boolean; pending?: string | null; problem?: string | null; action: React.ReactNode;
}) {
  const tr = useTr();
  return (
    <View style={[styles.step, done && styles.stepDone]}>
      <View style={[styles.dot, done && styles.dotDone]}>
        <Icon name={done ? 'checkmark' : icon} size={18} color={done ? '#fff' : colors.primary} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.title}>{title}</Text>
        {done ? <Text style={styles.ok}>{tr('Done ✓', 'مکمل ✓')}</Text> : (
          <>
            <Text style={styles.help}>{help}</Text>
            {pending ? <Text style={styles.pending}>{pending}</Text> : null}
            {problem ? <Text style={styles.problem}>{problem}</Text> : null}
            {action ? <View style={{ marginTop: 4 }}>{action}</View> : null}
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderColor: '#E8D49A', borderWidth: 1.5 },
  now: { fontSize: 15, fontWeight: '700', color: colors.accent, marginTop: 2 },
  bar: { flexDirection: 'row', gap: 6 },
  seg: { flex: 1, height: 6, borderRadius: radius.pill, backgroundColor: colors.chip },
  segOn: { backgroundColor: colors.success },
  step: { flexDirection: 'row', gap: space(3), padding: space(3), borderRadius: radius.md, backgroundColor: '#FAF8F3', borderWidth: 1, borderColor: '#EFEBE3' },
  stepDone: { backgroundColor: colors.successBg, borderColor: '#CFE6D4' },
  dot: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.infoBg, alignItems: 'center', justifyContent: 'center' },
  dotDone: { backgroundColor: colors.success },
  title: { fontSize: 15.5, fontWeight: '700', color: colors.text },
  help: { fontSize: 13.5, color: colors.muted, lineHeight: 19 },
  ok: { fontSize: 14, fontWeight: '700', color: colors.success },
  pending: { fontSize: 13.5, fontWeight: '700', color: '#7A5C0E' },
  problem: { fontSize: 13.5, fontWeight: '700', color: colors.danger },
  form: { gap: space(3), padding: space(3), borderRadius: radius.md, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border },
});
