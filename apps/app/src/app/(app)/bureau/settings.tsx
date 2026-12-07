import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Tag } from '../../../components/kit';
import { TopBar } from '../../../components/TopBar';
import { Banner, Button, Card, Field, H1, H2, P, Row, Screen, YesNo } from '../../../components/ui';
import { useI18n, useTr } from '../../../lib/i18n';
import { friendlyError } from '../../../lib/profile';
import { useSession } from '../../../lib/session';
import { supabase } from '../../../lib/supabase';
import { colors, space } from '../../../lib/theme';

type Member = { user_id: string; full_name: string | null; email: string | null; role: string; is_active: boolean };
type Invite = { id: string; code: string; note: string | null; expires_at: string; used_at: string | null; use_count: number; revoked_at: string | null; created_at: string };

export default function BureauSettings() {
  const { lang } = useI18n();
  const tr = useTr();
  const { bureau, refresh } = useSession();
  const owner = bureau?.role === 'owner';
  const [form, setForm] = useState({ name: '', city: '', phone: '', whatsapp: '', address: '', share: false });
  const [team, setTeam] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (bureau) setForm({ name: bureau.name, city: bureau.city ?? '', phone: bureau.phone ?? '', whatsapp: bureau.whatsapp ?? '',
      address: bureau.address ?? '', share: bureau.share_numbers_with_bureaus });
  }, [bureau]);

  const load = useCallback(async () => {
    const [tm, inv] = await Promise.all([
      supabase.rpc('bureau_team'),
      supabase.from('bureau_invites').select('id,code,note,expires_at,used_at,use_count,revoked_at,created_at').order('created_at', { ascending: false }).limit(50),
    ]);
    setTeam((tm.data ?? []) as Member[]);
    setInvites((inv.data ?? []) as Invite[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function run(fn: string, args: Record<string, unknown>, ok: string) {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: friendlyError(error, lang) }); return false; }
    setMsg({ kind: 'success', text: ok }); load(); refresh();
    return true;
  }

  const save = () => run('bureau_update', { p_name: form.name, p_city: form.city, p_phone: form.phone, p_whatsapp: form.whatsapp,
    p_address: form.address, p_share_numbers: form.share }, tr('Saved.', 'محفوظ ہو گیا۔'));

  const linkState = (i: Invite) => i.revoked_at ? tr('Cancelled', 'منسوخ')
    : new Date(i.expires_at) <= new Date() ? tr('Expired', 'ختم') : null;
  const usedText = (i: Invite) => (i.use_count > 0 ? tr(`${i.use_count} profile${i.use_count === 1 ? '' : 's'} made`, `${i.use_count} پروفائل بنے`) : null);

  if (!bureau) return null;
  return (
    <Screen>
      <TopBar />
      <H1>{tr('Settings', 'سیٹنگز')}</H1>
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}

      <Card>
        <H2>{tr('Bureau details', 'بیورو کی تفصیل')}</H2>
        <P muted>{bureau.code}</P>
        <Field label={tr('Bureau name', 'بیورو کا نام')} value={form.name} onChangeText={(v) => setForm({ ...form, name: v })} editable={owner} maxLength={120} />
        <Field label={tr('City', 'شہر')} value={form.city} onChangeText={(v) => setForm({ ...form, city: v })} editable={owner} maxLength={60} />
        <Field label={tr('Office phone', 'دفتر کا فون')} value={form.phone} onChangeText={(v) => setForm({ ...form, phone: v })} editable={owner} keyboardType="phone-pad" maxLength={20} />
        <Field label={tr('Office WhatsApp', 'دفتر کا واٹس ایپ')} value={form.whatsapp} onChangeText={(v) => setForm({ ...form, whatsapp: v })} editable={owner} keyboardType="phone-pad" maxLength={20} />
        <Field label={tr('Address', 'پتہ')} value={form.address} onChangeText={(v) => setForm({ ...form, address: v })} editable={owner} maxLength={300} />
        <YesNo label={tr("Show my clients' numbers to other bureaus", 'میرے کلائنٹس کے نمبر دوسرے بیوروز کو دکھائیں')} value={form.share}
          onChange={(v) => owner && setForm({ ...form, share: v })} />
        <P muted>{tr('Off (recommended): only your bureau sees the numbers. Other bureaus reach you through Zaujyn chat or your office phone.',
          'بند (بہتر): نمبر صرف آپ کا بیورو دیکھے گا۔ دوسرے بیورو زوجین چیٹ یا آپ کے دفتر کے فون سے رابطہ کریں گے۔')}</P>
        {owner ? <Button title={tr('Save', 'محفوظ کریں')} onPress={save} loading={busy} disabled={form.name.trim().length < 2} />
          : <P muted>{tr('Only the bureau owner can change these.', 'یہ صرف بیورو کا مالک تبدیل کر سکتا ہے۔')}</P>}
      </Card>

      <Card>
        <H2>{tr('Client links', 'کلائنٹ لنکس')}</H2>
        <P muted>{tr('A link works for 7 days and can be sent to many clients. Each person who uses it gets their own profile under your bureau.', 'لنک 7 دن چلتا ہے اور کئی کلائنٹس کو بھیجا جا سکتا ہے۔ جو بھی اسے استعمال کرے، اس کا الگ پروفائل آپ کے بیورو میں بنتا ہے۔')}</P>
        {invites.length === 0 && <P muted>{tr('No links yet. Use “Add profile” to send one.', 'ابھی کوئی لنک نہیں۔ “پروفائل شامل کریں” سے بھیجیں۔')}</P>}
        {invites.map((i) => {
          const state = linkState(i);
          return (
            <View key={i.id} style={styles.line}>
              <View style={{ flex: 1 }}>
                <Text style={styles.code} selectable>{i.code}</Text>
                <Text style={styles.sub}>{[i.note, new Date(i.created_at).toLocaleDateString(), usedText(i)].filter(Boolean).join(' · ')}</Text>
              </View>
              {state ? <Tag label={state} tone="grey" />
                : <Button title={tr('Cancel link', 'لنک منسوخ')} variant="ghost" disabled={busy}
                    onPress={() => run('bureau_revoke_invite', { p_invite: i.id }, tr('Link cancelled.', 'لنک منسوخ ہو گیا۔'))} />}
            </View>
          );
        })}
      </Card>

      <Card>
        <H2>{tr('Team logins', 'ٹیم لاگ اِن')}</H2>
        {team.map((m) => (
          <View key={m.user_id} style={styles.line}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{m.full_name || m.email}</Text>
              <Text style={styles.sub}>{m.email} · {m.role === 'owner' ? tr('Owner', 'مالک') : tr('Staff', 'عملہ')}</Text>
            </View>
            {owner && m.role !== 'owner' && (
              <Button title={tr('Remove', 'ہٹائیں')} variant="ghost" disabled={busy}
                onPress={() => run('bureau_remove_member', { p_user: m.user_id }, tr('Removed.', 'ہٹا دیا گیا۔'))} />
            )}
          </View>
        ))}
        {owner && (
          <>
            <P muted>{tr('Your staff must sign up on Zaujyn first. Then add their email here.', 'پہلے آپ کا عملہ زوجین پر سائن اپ کرے، پھر ان کا ای میل یہاں درج کریں۔')}</P>
            <Row style={{ alignItems: 'flex-end' }}>
              <View style={{ flex: 1, minWidth: 200 }}>
                <Field label={tr('Staff email', 'عملے کا ای میل')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
              </View>
              <Button title={tr('Add', 'شامل کریں')} disabled={busy || !email.includes('@')}
                onPress={async () => { if (await run('bureau_add_member', { p_email: email.trim() }, tr('Added.', 'شامل ہو گیا۔'))) setEmail(''); }} />
            </Row>
          </>
        )}
      </Card>

      <Button title={tr('Sign out', 'سائن آؤٹ')} variant="ghost" onPress={() => supabase.auth.signOut()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border },
  code: { fontSize: 15, fontWeight: '800', color: colors.primary, letterSpacing: 1 },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  sub: { fontSize: 13, color: colors.muted, marginTop: 2 },
});
