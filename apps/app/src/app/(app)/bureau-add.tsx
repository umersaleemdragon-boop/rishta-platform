import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { ParsedRishtaSummary, WA_DRAFT_KEY } from '../../components/ParsedRishtaSummary';
import { TopBar } from '../../components/TopBar';
import { Banner, Button, Card, Field, H1, H2, P, Row, Screen } from '../../components/ui';
import { useI18n, useTr } from '../../lib/i18n';
import { parseRishtaMessage, splitRishtaMessages, type ParsedRishta } from '../../lib/parseRishta';
import { friendlyError } from '../../lib/profile';
import { useSession } from '../../lib/session';
import { copyText } from '../../lib/clipboard';
import { supabase } from '../../lib/supabase';
import { colors, radius, space } from '../../lib/theme';

const joinUrl = (code: string) => `https://zaujyn.com/join/${code}`;

// A bureau adds a client: send them a one-time link, or type the details in.
export default function BureauAdd() {
  const { lang } = useI18n();
  const tr = useTr();
  const { bureau } = useSession();
  const [note, setNote] = useState('');
  const [link, setLink] = useState<{ code: string; expires_at: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  const [parsed, setParsed] = useState<ParsedRishta | null>(null);
  const [manyMessages, setManyMessages] = useState(0);

  function readMessage() {
    try {
      const msgs = splitRishtaMessages(paste);
      setManyMessages(msgs.length > 1 ? msgs.length : 0);
      setParsed(msgs.length ? parseRishtaMessage(msgs[0]) : null);
    } catch {
      setError(tr('Could not read this message on this browser. Please update your browser, or enter the details yourself.',
        'اس براؤزر پر میسج نہیں پڑھا جا سکا۔ براؤزر اپ ڈیٹ کریں یا معلومات خود درج کریں۔'));
    }
  }

  async function useParsed() {
    if (!parsed) return;
    await AsyncStorage.setItem(WA_DRAFT_KEY, JSON.stringify(parsed)).catch(() => {});
    router.push('/profile/new?bureau=1&draft=1');
  }

  async function create() {
    setBusy(true); setError(null); setCopied(false);
    const { data, error: err } = await supabase.rpc('bureau_create_invite', { p_note: note.trim() || null });
    setBusy(false);
    if (err) { setError(friendlyError(err, lang)); return; }
    setLink(data as { code: string; expires_at: string });
  }

  const url = link ? joinUrl(link.code) : '';
  const waText = tr(`Assalam o Alaikum. Please create your rishta profile with ${bureau?.name ?? 'our bureau'} on Zaujyn using this link: ${url}`,
    `السلام علیکم۔ براہِ کرم اس لنک سے ${bureau?.name ?? 'ہمارے بیورو'} کے ساتھ زوجین پر اپنا رشتہ پروفائل بنائیں: ${url}`);

  async function copy() {
    if (await copyText(url)) { setCopied(true); setError(null); }
    else setError(tr('Could not copy. Press and hold the link above to copy it.', 'کاپی نہیں ہو سکا۔ اوپر والے لنک کو دبا کر رکھیں اور کاپی کریں۔'));
  }

  return (
    <Screen>
      <TopBar back />
      <H1>{tr('Add a profile', 'پروفائل شامل کریں')}</H1>
      {error && <Banner kind="error">{error}</Banner>}

      <Card>
        <H2>{tr('Send a link to the client', 'کلائنٹ کو لنک بھیجیں')}</H2>
        <P muted>{tr('The client opens the link, signs up and fills in their own details. The profile joins your bureau, and you see their number. You can send the same link to many clients: each person gets their own separate profile. The link works for 7 days.',
          'کلائنٹ لنک کھولے، سائن اپ کرے اور اپنی معلومات خود بھرے۔ پروفائل آپ کے بیورو میں آ جائے گا اور آپ ان کا نمبر دیکھ سکیں گے۔ ایک ہی لنک کئی کلائنٹس کو بھیج سکتے ہیں: ہر شخص کا الگ پروفائل بنے گا۔ لنک 7 دن چلتا ہے۔')}</P>
        {!link ? (
          <>
            <Field label={tr('Note (only your bureau sees this)', 'نوٹ (صرف آپ کا بیورو دیکھے گا)')} value={note} onChangeText={setNote}
              placeholder={tr('e.g. Ahmed, Gulberg', 'مثلاً احمد، گلبرگ')} maxLength={120} />
            <Button title={tr('Create link', 'لنک بنائیں')} onPress={create} loading={busy} />
          </>
        ) : (
          <>
            <View style={styles.linkBox}>
              <Text selectable style={styles.link}>{url}</Text>
              <Text style={styles.sub}>{tr('Valid until', 'آخری تاریخ')} {new Date(link.expires_at).toLocaleDateString()}</Text>
            </View>
            <Row>
              <View style={{ flex: 1 }}><Button title={copied ? tr('Copied', 'کاپی ہو گیا') : tr('Copy link', 'لنک کاپی کریں')} variant="secondary" onPress={copy} /></View>
              <View style={{ flex: 1 }}><Button title={tr('Send on WhatsApp', 'واٹس ایپ پر بھیجیں')}
                onPress={() => Linking.openURL(`https://wa.me/?text=${encodeURIComponent(waText)}`)} /></View>
            </Row>
            <Button title={tr('Make another link', 'ایک اور لنک بنائیں')} variant="ghost" onPress={() => { setLink(null); setNote(''); }} />
          </>
        )}
      </Card>

      <Card>
        <H2>{tr('Paste a WhatsApp message', 'واٹس ایپ میسج پیسٹ کریں')}</H2>
        <P muted>{tr('Copy a rishta message from WhatsApp and paste it here. Zaujyn fills the form for you; you check each step and add photos before it goes live.',
          'واٹس ایپ سے رشتے کا میسج کاپی کر کے یہاں پیسٹ کریں۔ زوجین فارم خود بھر دے گا؛ آپ ہر مرحلہ چیک کریں اور تصویریں لگائیں۔')}</P>
        <Field label={tr('Message', 'میسج')} required value={paste} multiline maxLength={8000} testID="wa-paste"
          onChangeText={(v) => { setPaste(v); setParsed(null); }}
          placeholder={tr('Name: …\nAge: …\nHeight: …\nCaste: …', 'نام …\nعمر …\nقد …\nقوم …')} />
        {!parsed ? (
          <Button title={tr('Read message', 'میسج پڑھیں')} variant="secondary" onPress={readMessage} disabled={paste.trim().length < 20} testID="wa-read" />
        ) : (
          <>
            {manyMessages > 1 && (
              <Banner>{tr(`This looks like ${manyMessages} profiles. Only the first one is used here — paste the others one by one.`,
                `یہ ${manyMessages} پروفائل لگ رہے ہیں۔ یہاں صرف پہلا لیا گیا ہے — باقی ایک ایک کر کے پیسٹ کریں۔`)}</Banner>
            )}
            <ParsedRishtaSummary r={parsed} />
            <Button title={tr('Continue — check and save', 'آگے — چیک کر کے محفوظ کریں')} onPress={useParsed} testID="wa-continue" />
          </>
        )}
      </Card>

      <Card>
        <H2>{tr('Enter the details yourself', 'معلومات خود درج کریں')}</H2>
        <P muted>{tr('For clients who visit your office. You will confirm the client agreed to be listed.', 'دفتر آنے والے کلائنٹس کے لیے۔ آپ تصدیق کریں گے کہ کلائنٹ نے اجازت دی ہے۔')}</P>
        <Button title={tr('Start', 'شروع کریں')} variant="secondary" onPress={() => router.push('/profile/new?bureau=1')} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  linkBox: { backgroundColor: '#FBF3DC', borderRadius: radius.md, padding: space(3), gap: 4 },
  link: { fontSize: 16, fontWeight: '800', color: colors.primary },
  sub: { fontSize: 13, color: '#5E470B' },
});
