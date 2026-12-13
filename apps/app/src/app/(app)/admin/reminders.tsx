import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { adminError, PageTitle, Panel } from '../../../components/admin';
import { ask, PersonLink, when, type ProfileLabel } from '../../../components/adminDone';
import { DateTimeField, fromLocalInput, MemberPicker, stageLabel, toLocalInput, type Picked } from '../../../components/adminPick';
import { EmptyState, Segmented, Tag } from '../../../components/kit';
import { Banner, Button, ChipSelect, Field, Row } from '../../../components/ui';
import { useAuth } from '../../../lib/auth';
import { useSession } from '../../../lib/session';
import { supabase } from '../../../lib/supabase';
import { colors, space } from '../../../lib/theme';

type Rem = { id: string; title: string; note: string | null; due_at: string; done_at: string | null; done_by: string | null;
  assigned_to: string; assigned_name: string | null; created_by: string | null; created_at: string; overdue: boolean;
  profile: ProfileLabel | null; conversation: { id: string; stage: string; a: ProfileLabel; b: ProfileLabel } | null;
  bureau: { id: string; name: string } | null };
type Staff = { user_id: string; name: string; role: string };

const inDays = (n: number, h = 11) => { const d = new Date(Date.now() + n * 864e5); d.setHours(h, 0, 0, 0); return toLocalInput(d); };
const QUICK = [{ value: '0', label: 'Today' }, { value: '1', label: 'Tomorrow' }, { value: '3', label: 'In 3 days' }, { value: '7', label: 'Next week' }];

export default function Reminders() {
  const { staffRole } = useSession();
  const { session } = useAuth();
  const isOwner = staffRole === 'super_admin';
  const me = session?.user.id;
  const params = useLocalSearchParams<{ profile?: string }>();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [status, setStatus] = useState<'open' | 'done'>('open');
  const [rows, setRows] = useState<Rem[] | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  // new reminder
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [due, setDue] = useState(inDays(1));
  const [who, setWho] = useState<string | null>(null);
  const [person, setPerson] = useState<Picked | null>(null);

  const load = useCallback(async (sc = scope, st = status) => {
    const { data, error } = await supabase.rpc('admin_reminders', { p_scope: sc, p_status: st, p_profile: null });
    if (error) setErr(adminError(error.message)); else { setErr(null); setRows(data as Rem[]); }
  }, [scope, status]);
  useFocusEffect(useCallback(() => { load(); }, [])); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { supabase.rpc('admin_staff_list').then(({ data }) => setStaff((data ?? []) as Staff[])); }, []);
  useEffect(() => {
    if (!params.profile) return;
    supabase.from('profiles').select('id, public_code, first_name, gender, city, status').eq('id', String(params.profile)).maybeSingle()
      .then(({ data: p }) => p && setPerson({ id: p.id, code: p.public_code, name: p.first_name, gender: p.gender, city: p.city, status: p.status }));
  }, [params.profile]);

  const act = async (fn: string, args: Record<string, unknown>, done: string) => {
    setErr(null); setOk(null);
    const { error } = await supabase.rpc(fn, args);
    if (error) { setErr(adminError(error.hint || error.message)); return false; }
    setOk(done); await load(); return true;
  };

  const add = async () => {
    const iso = fromLocalInput(due);
    if (!iso) { setErr('Choose when.'); return; }
    const done = await act('admin_add_reminder', { p_title: title.trim(), p_due: iso, p_note: note.trim() || null,
      p_profile: person?.id ?? null, p_conversation: null, p_bureau: null, p_assign_to: who }, 'Reminder added');
    if (done) { setTitle(''); setNote(''); setPerson(params.profile ? person : null); }
  };

  const today = new Date(); today.setHours(23, 59, 59, 999);
  const dueToday = (rows ?? []).filter((r) => !r.done_at && new Date(r.due_at) <= today).length;

  return (
    <>
      <PageTitle title="Reminders" sub="Follow-ups for the team, e.g. “Call Ayesha's father on Monday”." />
      {err && <Banner kind="error">{err}</Banner>}
      {ok && <Banner kind="success">{ok}</Banner>}

      <Panel>
        <Text style={styles.h}>New reminder</Text>
        <Field label="What to do" value={title} onChangeText={setTitle} maxLength={200} testID="rem-title" required placeholder="e.g. Call Ayesha's father about the Lahore rishta" />
        <ChipSelect label="When" options={QUICK} value={null} onChange={(v) => v != null && setDue(inDays(Number(v)))} />
        <DateTimeField label="Date and time" value={due} onChange={setDue} testID="rem-due" />
        <MemberPicker label="About which member" value={person} onChange={setPerson} testID="rem-person" optional />
        <ChipSelect label="Give it to" value={who ?? me ?? null} onChange={setWho}
          options={staff.map((s) => ({ value: s.user_id, label: s.user_id === me ? `Me (${s.name})` : s.name }))} />
        <Field label="Note" value={note} onChangeText={setNote} multiline placeholder="Anything to remember" />
        <Button title="Add reminder" onPress={add} disabled={title.trim().length < 2} testID="rem-save" />
      </Panel>

      <Row style={{ alignItems: 'center' }}>
        {isOwner && <Segmented value={scope} onChange={(v) => { setScope(v); load(v, status); }}
          options={[{ value: 'mine', label: 'Mine' }, { value: 'all', label: 'Whole team' }]} />}
        <Segmented value={status} onChange={(v) => { setStatus(v); load(scope, v); }}
          options={[{ value: 'open', label: 'To do' }, { value: 'done', label: 'Done (60 days)' }]} />
        {status === 'open' && rows && <Text style={styles.strong} testID="rem-due-count">{dueToday} due today or late</Text>}
      </Row>

      {rows && rows.length === 0 && <EmptyState icon="alarm-outline" text={status === 'open' ? 'Nothing to follow up. Well done!' : 'No finished reminders in the last 60 days.'} />}
      {(rows ?? []).map((r) => (
        <View key={r.id} style={[styles.card, r.overdue && styles.late]} testID="rem-row">
          <Row style={{ alignItems: 'center' }}>
            <Tag label={r.done_at ? 'Done' : r.overdue ? 'Late' : new Date(r.due_at) <= today ? 'Today' : 'Coming'}
              tone={r.done_at ? 'green' : r.overdue ? 'red' : new Date(r.due_at) <= today ? 'gold' : 'grey'} icon="alarm-outline" />
            <Text style={[styles.strong, { flex: 1, minWidth: 200 }]}>{r.title}</Text>
          </Row>
          <Text style={styles.muted}>
            {r.done_at ? `Done ${when(r.done_at)}${r.done_by ? ` by ${r.done_by}` : ''}` : `Due ${when(r.due_at)}`}
            {` · for ${r.assigned_to === me ? 'me' : r.assigned_name ?? 'staff'}`}{r.created_by && r.created_by !== r.assigned_name ? ` · added by ${r.created_by}` : ''}
          </Text>
          {r.profile && <PersonLink p={r.profile} />}
          {r.conversation && (
            <Text style={styles.link} onPress={() => router.push(`/admin/rishta/${r.conversation!.id}`)} accessibilityRole="link">
              Rishta: {r.conversation.a.name} & {r.conversation.b.name} · {stageLabel(r.conversation.stage)}
            </Text>
          )}
          {r.bureau && <Text style={styles.link} onPress={() => router.push(`/admin/bureau/${r.bureau!.id}`)}>Bureau: {r.bureau.name}</Text>}
          {r.note ? <Text style={styles.text}>{r.note}</Text> : null}
          <Row>
            {r.done_at ? <Button title="Not done yet" variant="ghost" onPress={() => act('admin_update_reminder', { p_id: r.id, p_done: false }, 'Back on the list')} /> : (
              <>
                <Button title="Done" testID="rem-done" onPress={() => act('admin_update_reminder', { p_id: r.id, p_done: true }, 'Marked done')} />
                <Button title="Tomorrow" variant="secondary" onPress={() => act('admin_update_reminder', { p_id: r.id, p_due: fromLocalInput(inDays(1)) }, 'Moved to tomorrow')} />
                <Button title="Next week" variant="secondary" onPress={() => act('admin_update_reminder', { p_id: r.id, p_due: fromLocalInput(inDays(7)) }, 'Moved to next week')} />
              </>
            )}
            <Button title="Delete" variant="ghost" onPress={() => ask('Delete this reminder?') && act('admin_delete_reminder', { p_id: r.id }, 'Deleted')} />
          </Row>
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  h: { fontSize: 17, fontWeight: '800', color: colors.text },
  text: { color: colors.text },
  strong: { color: colors.text, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: 13 },
  link: { color: colors.primary, fontWeight: '600', textDecorationLine: 'underline' },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: space(3), gap: 6 },
  late: { borderColor: '#E8B4B4', backgroundColor: '#FFF8F8' },
});
