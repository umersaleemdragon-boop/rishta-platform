import { useCallback, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useI18n, useTr } from '../lib/i18n';
import { friendlyError } from '../lib/profile';
import { useSession } from '../lib/session';
import { copyText } from '../lib/clipboard';
import { supabase } from '../lib/supabase';
import { colors, radius, space } from '../lib/theme';
import { Icon, Sheet } from './kit';
import { Banner, Button, P, Row } from './ui';

type Share = { code: string; enabled: boolean; live: boolean; profiles: number };
export const shareUrl = (code: string) => `https://zaujyn.com/b/${code}`;

// "Share" button: a link anyone can open (no account) to see all this bureau's live profiles.
export function BureauShareButton() {
  const { lang } = useI18n();
  const tr = useTr();
  const { bureau } = useSession();
  const [open, setOpen] = useState(false);
  const [s, setS] = useState<Share | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owner = bureau?.role === 'owner';

  const show = useCallback(async () => {
    setOpen(true); setError(null); setCopied(false); setConfirmNew(false);
    const { data, error: err } = await supabase.rpc('bureau_share_link');
    if (err) setError(friendlyError(err, lang)); else setS(data as Share);
  }, [lang]);

  async function update(args: { p_enabled?: boolean; p_new_code?: boolean }) {
    setBusy(true); setError(null); setCopied(false);
    const { data, error: err } = await supabase.rpc('bureau_share_update', args);
    setBusy(false); setConfirmNew(false);
    if (err) setError(friendlyError(err, lang)); else setS(data as Share);
  }

  const url = s ? shareUrl(s.code) : '';
  async function copy() {
    if (await copyText(url)) { setCopied(true); setError(null); }
    else setError(tr('Could not copy. Press and hold the link above to copy it.', 'کاپی نہیں ہو سکا۔ اوپر والے لنک کو دبا کر رکھیں اور کاپی کریں۔'));
  }
  const waText = tr(`Assalam o Alaikum. See the rishta profiles of ${bureau?.name ?? 'our bureau'} here: ${url}`,
    `السلام علیکم۔ ${bureau?.name ?? 'ہمارے بیورو'} کے رشتہ پروفائل یہاں دیکھیں: ${url}`);

  return (
    <>
      <Pressable accessibilityRole="button" onPress={show} style={({ pressed }) => [styles.btn, pressed && { opacity: 0.85 }]} testID="bureau-share">
        <Icon name="share-social-outline" size={18} color={colors.primary} />
        <Text style={styles.btnText}>{tr('Share', 'شیئر کریں')}</Text>
      </Pressable>

      <Sheet open={open} onClose={() => setOpen(false)} title={tr('Share your profiles', 'اپنے پروفائل شیئر کریں')}>
        <P muted>{tr('Anyone with this link can see all your live profiles, without making an account. Last names, phone numbers and addresses are never shown. Photos show only where the client agreed.',
          'یہ لنک رکھنے والا کوئی بھی، اکاؤنٹ بنائے بغیر، آپ کے تمام فعال پروفائل دیکھ سکتا ہے۔ آخری نام، فون نمبر اور پتہ کبھی نہیں دکھتے۔ تصویر صرف وہاں دکھتی ہے جہاں کلائنٹ نے اجازت دی ہو۔')}</P>
        {error && <Banner kind="error">{error}</Banner>}
        {!s && !error && <ActivityIndicator color={colors.primary} />}
        {s && (
          <>
            {!s.live && <Banner>{tr('The link starts working after Zaujyn approves your bureau.', 'زوجین کی جانب سے بیورو کی منظوری کے بعد لنک کام کرے گا۔')}</Banner>}
            {!s.enabled && <Banner kind="error">{tr('The link is switched off. Nobody can open it.', 'لنک بند ہے۔ کوئی اسے نہیں کھول سکتا۔')}</Banner>}
            <View style={[styles.linkBox, !s.enabled && { opacity: 0.5 }]}>
              <Text selectable style={styles.link} testID="share-url">{url}</Text>
              <Text style={styles.sub}>{tr(`${s.profiles} live profiles`, `${s.profiles} فعال پروفائل`)}</Text>
            </View>
            {s.enabled && (
              <>
                <Row>
                  <View style={{ flex: 1 }}><Button title={copied ? tr('Copied ✓', 'کاپی ہو گیا ✓') : tr('Copy link', 'لنک کاپی کریں')} variant="secondary" onPress={copy} testID="share-copy" /></View>
                  <View style={{ flex: 1 }}><Button title={tr('Send on WhatsApp', 'واٹس ایپ پر بھیجیں')} color="#1E7B4F"
                    onPress={() => Linking.openURL(`https://wa.me/?text=${encodeURIComponent(waText)}`)} /></View>
                </Row>
                <Button title={tr('Open the page', 'صفحہ کھولیں')} variant="ghost" onPress={() => Linking.openURL(url)} />
              </>
            )}
            {owner ? (
              <View style={styles.owner}>
                <Text style={styles.ownerTitle}>{tr('Link settings (owner)', 'لنک کی سیٹنگ (مالک)')}</Text>
                <Button title={s.enabled ? tr('Switch the link off', 'لنک بند کریں') : tr('Switch the link on', 'لنک چالو کریں')}
                  variant="secondary" loading={busy} onPress={() => update({ p_enabled: !s.enabled })} />
                {!confirmNew ? (
                  <Button title={tr('Make a new link', 'نیا لنک بنائیں')} variant="ghost" onPress={() => setConfirmNew(true)} />
                ) : (
                  <>
                    <Banner kind="error">{tr('The old link will stop working for everyone you sent it to.', 'پرانا لنک ہر اُس شخص کے لیے بند ہو جائے گا جسے آپ نے بھیجا تھا۔')}</Banner>
                    <Row>
                      <View style={{ flex: 1 }}><Button title={tr('Keep old link', 'پرانا رکھیں')} variant="secondary" onPress={() => setConfirmNew(false)} /></View>
                      <View style={{ flex: 1 }}><Button title={tr('Make new link', 'نیا بنائیں')} variant="danger" loading={busy} onPress={() => update({ p_new_code: true, p_enabled: true })} /></View>
                    </Row>
                  </>
                )}
              </View>
            ) : (
              <P muted>{tr('Only the bureau owner can switch this link off or replace it.', 'صرف بیورو کا مالک یہ لنک بند یا تبدیل کر سکتا ہے۔')}</P>
            )}
          </>
        )}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  btn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: '#fff', borderRadius: radius.pill,
    paddingHorizontal: space(4), minHeight: 40, marginTop: space(2) },
  btnText: { color: colors.primary, fontSize: 15, fontWeight: '700' },
  linkBox: { backgroundColor: '#FBF3DC', borderRadius: radius.md, padding: space(3), gap: 4 },
  link: { fontSize: 15, fontWeight: '800', color: colors.primary },
  sub: { fontSize: 13, color: '#5E470B' },
  owner: { gap: space(2), borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space(3) },
  ownerTitle: { fontSize: 14, fontWeight: '700', color: colors.text },
});
