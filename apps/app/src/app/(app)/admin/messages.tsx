import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { adminError, PageTitle, Panel } from '../../../components/admin';
import { ask, PersonLink, when, type ProfileLabel } from '../../../components/adminDone';
import { MemberPicker, waLink, type Picked } from '../../../components/adminPick';
import { Segmented, Tag } from '../../../components/kit';
import { Banner, Button, ChipSelect, Field, Row } from '../../../components/ui';
import { copyText } from '../../../lib/clipboard';
import { useSession } from '../../../lib/session';
import { supabase } from '../../../lib/supabase';
import { colors, space } from '../../../lib/theme';

type Sent = { id: string; title: string; body: string; audience: string; filters: Record<string, string> | null; profiles: number;
  reached: number; read: number; by: string | null; at: string; to: ProfileLabel | null };

// Ready-made texts. Staff can change them before sending. Both languages are kept so either can be sent on WhatsApp.
const TEMPLATES: { key: string; label: string; title: string; body: string }[] = [
  { key: 'photos', label: 'Add photos', title: 'Please add a photo',
    body: 'Assalam o Alaikum. Profiles with a photo get many more replies. Please add a clear photo in the Me tab — it is only shown as your privacy settings allow.\n\nالسلام علیکم۔ تصویر والے پروفائلز کو زیادہ جواب ملتے ہیں۔ براہ کرم Me ٹیب میں ایک واضح تصویر لگائیں۔' },
  { key: 'complete', label: 'Complete profile', title: 'Please complete your profile',
    body: 'Assalam o Alaikum. Some details in your profile are missing (education, family, or what you are looking for). Complete profiles get better matches.\n\nالسلام علیکم۔ آپ کے پروفائل میں کچھ معلومات باقی ہیں۔ مکمل پروفائل کو بہتر رشتے ملتے ہیں۔' },
  { key: 'matches', label: 'New matches', title: 'New rishtas for you',
    body: 'Assalam o Alaikum. We have found new profiles that may suit your family. Please open Matches in the Zaujyn app to see them.\n\nالسلام علیکم۔ آپ کے لیے نئے رشتے آئے ہیں۔ زوجین ایپ میں Matches کھول کر دیکھیں۔' },
  { key: 'meeting', label: 'Meeting reminder', title: 'Reminder: your family meeting',
    body: 'Assalam o Alaikum. This is a reminder about your upcoming family meeting. Please reply in the chat if the time needs to change.\n\nالسلام علیکم۔ آپ کی آنے والی ملاقات کی یاد دہانی۔ وقت بدلنا ہو تو چیٹ میں بتا دیں۔' },
  { key: 'verify', label: 'Get verified', title: 'Get your profile verified',
    body: 'Assalam o Alaikum. Verified profiles are trusted more by families. Open the Me tab and tap "Get verified" — the interview is free for now.\n\nالسلام علیکم۔ تصدیق شدہ پروفائل پر خاندان زیادہ اعتماد کرتے ہیں۔ Me ٹیب میں "Get verified" دبائیں۔' },
  { key: 'eid', label: 'Eid Mubarak', title: 'Eid Mubarak',
    body: 'Eid Mubarak from the Zaujyn team. May Allah bless your family with happiness.\n\nزوجین ٹیم کی طرف سے عید مبارک۔ اللہ آپ کے گھر کو خوشیوں سے بھر دے۔' },
];
const GENDER = [{ value: '', label: 'Everyone' }, { value: 'female', label: 'Girls' }, { value: 'male', label: 'Boys' }];
const PLAN = [{ value: '', label: 'Any plan' }, { value: 'free', label: 'Free' }, { value: 'basic', label: 'Standard' }, { value: 'premium', label: 'Premium' }];
const STATUS = [{ value: 'active', label: 'Live' }, { value: 'pending_review', label: 'Waiting approval' }, { value: 'paused', label: 'Paused' }, { value: 'matched', label: 'Matched' }];
const AUD: Record<string, string> = { one: 'One member', ticked: 'Ticked members', group: 'Group' };

export default function Messages() {
  const { staffRole } = useSession();
  const isOwner = staffRole === 'super_admin';
  const params = useLocalSearchParams<{ ids?: string; to?: string }>();
  const tickedIds = (params.ids ? String(params.ids).split(',') : []).filter(Boolean);
  const [mode, setMode] = useState<'one' | 'ticked' | 'group'>(tickedIds.length ? 'ticked' : 'one');
  const [to, setTo] = useState<Picked | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [g, setG] = useState<Record<string, string>>({ status: 'active' });
  const [groupCount, setGroupCount] = useState<number | null>(null);
  const [hist, setHist] = useState<Sent[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadHist = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_message_history', { p_limit: 100 });
    if (error) setErr(adminError(error.message)); else setHist(data as Sent[]);
  }, []);
  useFocusEffect(useCallback(() => { loadHist(); }, [loadHist]));

  // a member opened from their page (?to=<profile id>)
  useEffect(() => {
    if (!params.to) return;
    const pid = String(params.to);
    Promise.all([
      supabase.from('profiles').select('id, public_code, first_name, gender, city, status').eq('id', pid).maybeSingle(),
      supabase.rpc('admin_member_overview', { p_profile: pid }),
    ]).then(([a, b]) => {
      const p = a.data as Record<string, string> | null;
      const acc = (b.data as { account?: { phone?: string | null } } | null)?.account;
      if (p) setTo({ id: p.id, code: p.public_code, name: p.first_name, gender: p.gender, city: p.city ?? null, status: p.status, phone: acc?.phone ?? null });
    });
  }, [params.to]);

  const groupFilters = useCallback(() => {
    const f: Record<string, string> = {};
    for (const [k, v] of Object.entries(g)) if (v.trim()) f[k] = v.trim();
    return f;
  }, [g]);
  useEffect(() => {
    if (mode !== 'group' || !isOwner) return;
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('admin_search_members', { p_f: groupFilters(), p_sort: 'newest', p_limit: 1, p_offset: 0 });
      setGroupCount((data as { total?: number } | null)?.total ?? 0);
    }, 300);
    return () => clearTimeout(t);
  }, [mode, isOwner, groupFilters]);

  const useTemplate = (k: string | null) => { const t = TEMPLATES.find((x) => x.key === k); if (t) { setTitle(t.title); setBody(t.body); } };

  const send = async () => {
    setErr(null); setOk(null);
    const count = mode === 'one' ? 1 : mode === 'ticked' ? tickedIds.length : groupCount ?? 0;
    if (!ask(`Send "${title.trim()}" to ${count} member${count === 1 ? '' : 's'}? It appears in their app under the Me tab.`)) return;
    setBusy(true);
    const args = mode === 'group'
      ? { p_title: title.trim(), p_body: body.trim(), p_profiles: null, p_filters: groupFilters() }
      : { p_title: title.trim(), p_body: body.trim(), p_profiles: mode === 'one' ? [to!.id] : tickedIds, p_filters: null };
    const { data, error } = await supabase.rpc('admin_send_message', args);
    setBusy(false);
    if (error) { setErr(error.message.includes('contact_info') ? 'Remove phone numbers or links from the message. Only the owner can send those.' : adminError(error.hint || error.message)); return; }
    const r = data as { profiles: number; reached: number };
    setOk(`Sent to ${r.profiles} profile${r.profiles === 1 ? '' : 's'}. ${r.reached} can read it in the app${r.profiles > r.reached ? `; ${r.profiles - r.reached} are bureau clients without a login — send them the text on WhatsApp.` : '.'}`);
    loadHist();
  };

  const ready = title.trim().length >= 2 && body.trim().length >= 2 && (mode === 'one' ? !!to : mode === 'ticked' ? tickedIds.length > 0 : (groupCount ?? 0) > 0);
  const waText = `${title.trim()}\n\n${body.trim()}`;

  return (
    <>
      <PageTitle title="Messages" sub="Send a message that members see in their app, or open it in WhatsApp." />
      {err && <Banner kind="error">{err}</Banner>}
      {ok && <Banner kind="success">{ok}</Banner>}
      <Panel>
        <Text style={styles.h}>New message</Text>
        <Segmented value={mode} onChange={(v) => setMode(v as typeof mode)}
          options={[{ value: 'one', label: 'One member' }, ...(tickedIds.length ? [{ value: 'ticked', label: `Ticked (${tickedIds.length})` }] : []),
            ...(isOwner ? [{ value: 'group', label: 'A group' }] : [])]} />
        {mode === 'one' && <MemberPicker label="To" value={to} onChange={setTo} testID="msg-to" />}
        {mode === 'ticked' && <Text style={styles.text}>{tickedIds.length} members ticked on the All members page.</Text>}
        {mode === 'group' && (
          <View style={{ gap: space(2) }}>
            <ChipSelect label="Who" options={GENDER} value={g.gender ?? ''} onChange={(v) => setG({ ...g, gender: v ?? '' })} />
            <ChipSelect label="Plan" options={PLAN} value={g.plan ?? ''} onChange={(v) => setG({ ...g, plan: v ?? '' })} />
            <ChipSelect label="Profile status" options={STATUS} value={g.status ?? 'active'} onChange={(v) => setG({ ...g, status: v ?? '' })} />
            <Field label="City" value={g.city ?? ''} onChangeText={(v) => setG({ ...g, city: v })} placeholder="e.g. Lahore (leave empty for all cities)" testID="msg-city" />
            <Text style={styles.strong} testID="group-count">{groupCount == null ? 'Counting…' : `${groupCount} member${groupCount === 1 ? '' : 's'} match`}{groupCount != null && groupCount > 5000 ? ' — only the newest 5,000 get it' : ''}</Text>
          </View>
        )}
        <ChipSelect label="Ready-made text" options={TEMPLATES.map((t) => ({ value: t.key, label: t.label }))} value="" onChange={useTemplate} />
        <Field label="Title" value={title} onChangeText={setTitle} maxLength={120} testID="msg-title" required />
        <Field label="Message" value={body} onChangeText={setBody} multiline maxLength={2000} testID="msg-body" required
          help="English and Urdu are both fine. Don't include phone numbers — members contact each other through the app." />
        <Row>
          <Button title={busy ? 'Sending…' : 'Send in app'} onPress={send} disabled={!ready || busy} testID="msg-send" />
          <Button title="Copy text" variant="secondary" disabled={!body.trim()} onPress={async () => setOk((await copyText(waText)) ? 'Text copied — paste it in WhatsApp.' : 'Could not copy on this phone.')} />
          {mode === 'one' && to && (
            <Button title={to.phone ? 'Open in WhatsApp' : 'Share on WhatsApp'} variant="secondary" disabled={!body.trim()} testID="msg-wa"
              onPress={() => Linking.openURL(waLink(to.phone, waText))} />
          )}
        </Row>
        {mode === 'one' && to && !to.phone && <Text style={styles.muted}>Only the owner sees members' phone numbers. "Share on WhatsApp" lets you choose the chat.</Text>}
      </Panel>

      <Panel>
        <Text style={styles.h}>Sent messages</Text>
        {hist.length === 0 && <Text style={styles.muted}>Nothing sent yet.</Text>}
        {hist.map((m) => (
          <View key={m.id} style={styles.row} testID="msg-history-row">
            <Row style={{ alignItems: 'center' }}>
              <Text style={styles.strong}>{m.title}</Text>
              <Tag label={AUD[m.audience] ?? m.audience} tone="navy" />
              <Tag label={`${m.read} of ${m.reached} read`} tone={m.read > 0 ? 'green' : 'grey'} />
            </Row>
            {m.audience === 'one' ? <PersonLink p={m.to} /> : (
              <Text style={styles.muted}>
                {m.profiles} profiles{m.filters ? ` · ${Object.entries(m.filters).map(([k, v]) => `${k}: ${v}`).join(', ')}` : ''}
                {m.profiles > m.reached ? ` · ${m.profiles - m.reached} without a login` : ''}
              </Text>
            )}
            <Text style={styles.text} numberOfLines={3}>{m.body}</Text>
            <Text style={styles.muted}>{when(m.at)}{m.by ? ` · ${m.by}` : ''}</Text>
          </View>
        ))}
      </Panel>
    </>
  );
}

const styles = StyleSheet.create({
  h: { fontSize: 17, fontWeight: '800', color: colors.text },
  text: { color: colors.text },
  strong: { color: colors.text, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: 13 },
  row: { borderTopWidth: 1, borderTopColor: '#EFEBE3', paddingTop: space(2), gap: 4 },
});
