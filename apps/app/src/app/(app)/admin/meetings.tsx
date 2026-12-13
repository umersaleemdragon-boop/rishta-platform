import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { adminError, PageTitle, Panel } from '../../../components/admin';
import { ask, PersonLink, type ProfileLabel } from '../../../components/adminDone';
import { MEETING_TYPE, stageLabel } from '../../../components/adminPick';
import { EmptyState, Tag } from '../../../components/kit';
import { Banner, Button, ChipSelect, Field, Row } from '../../../components/ui';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Meeting = { id: string; conversation_id: string; type: string; when: string; status: string; location: string | null;
  video_link: string | null; notes: string | null; outcome: string | null; a: ProfileLabel; b: ProfileLabel; stage: string;
  proposed_by: string | null };

const RANGES = [
  { value: 'upcoming', label: 'Next 30 days' }, { value: 'week', label: 'This week' },
  { value: 'past', label: 'Last 30 days' }, { value: 'quarter', label: 'Last 90 days to next 90 days' },
];
const STATUS = [{ value: '', label: 'All' }, { value: 'scheduled', label: 'Fixed' }, { value: 'requested', label: 'Asked by a family' },
  { value: 'completed', label: 'Done' }, { value: 'cancelled', label: 'Cancelled' }];
const TONE: Record<string, 'green' | 'gold' | 'red' | 'grey'> = { scheduled: 'gold', requested: 'gold', completed: 'green', cancelled: 'grey', declined: 'red' };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const range = (r: string): [string, string] => {
  const now = new Date(); const add = (n: number) => new Date(now.getTime() + n * 864e5);
  if (r === 'week') { const dow = (now.getDay() + 6) % 7; return [ymd(add(-dow)), ymd(add(6 - dow))]; }
  if (r === 'past') return [ymd(add(-30)), ymd(now)];
  if (r === 'quarter') return [ymd(add(-90)), ymd(add(90))];
  return [ymd(now), ymd(add(30))];
};
const dayHead = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export default function Meetings() {
  const [r, setR] = useState('upcoming');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<Meeting[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [doing, setDoing] = useState<string | null>(null);
  const [outcome, setOutcome] = useState('');

  const load = useCallback(async (rr = r, st = status) => {
    const [from, to] = range(rr);
    const { data, error } = await supabase.rpc('admin_meetings', { p_from: from, p_to: to, p_status: st || null });
    if (error) setErr(adminError(error.message)); else { setErr(null); setRows(data as Meeting[]); }
  }, [r, status]);
  useFocusEffect(useCallback(() => { load(); }, [])); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => {
    const m = new Map<string, Meeting[]>();
    for (const x of rows ?? []) { const k = new Date(x.when).toDateString(); m.set(k, [...(m.get(k) ?? []), x]); }
    return [...m.entries()];
  }, [rows]);

  const update = async (id: string, st: 'completed' | 'cancelled') => {
    if (st === 'cancelled' && !ask('Cancel this meeting? Both families are told.')) return;
    const { error } = await supabase.rpc('admin_update_meeting', { p_meeting: id, p_status: st, p_outcome: outcome.trim() || null });
    if (error) { setErr(adminError(error.hint || error.message)); return; }
    setOk(st === 'completed' ? 'Meeting marked done.' : 'Meeting cancelled.'); setDoing(null); setOutcome(''); load();
  };

  const today = new Date().toDateString();
  const upcoming = (rows ?? []).filter((x) => new Date(x.when) >= new Date() && ['scheduled', 'requested'].includes(x.status)).length;

  return (
    <>
      <PageTitle title="Meetings" sub="Every family meeting and video call, by day. To arrange a new one, open the rishta." />
      {err && <Banner kind="error">{err}</Banner>}
      {ok && <Banner kind="success">{ok}</Banner>}
      <Panel>
        <ChipSelect label="Show" options={RANGES} value={r} onChange={(v) => { const x = v ?? 'upcoming'; setR(x); load(x, status); }} />
        <ChipSelect label="Status" options={STATUS} value={status} onChange={(v) => { const x = v ?? ''; setStatus(x); load(r, x); }} />
        {rows && <Text style={styles.muted} testID="meetings-count">{rows.length} meeting{rows.length === 1 ? '' : 's'} · {upcoming} still to happen</Text>}
      </Panel>
      {rows && rows.length === 0 && <EmptyState icon="calendar-outline" text="No meetings in this period." action={<Button title="Open rishtas" variant="secondary" onPress={() => router.push('/admin/rishtas')} />} />}
      {groups.map(([k, items]) => (
        <View key={k} style={{ gap: space(2) }}>
          <Text style={[styles.day, k === today && { color: colors.primary }]}>{k === today ? 'Today · ' : ''}{dayHead(items[0].when)}</Text>
          {items.map((m) => (
            <View key={m.id} style={[styles.card, new Date(m.when) < new Date() && m.status === 'scheduled' && styles.late]} testID="meeting-card">
              <Row style={{ alignItems: 'center' }}>
                <Text style={styles.time}>{time(m.when)}</Text>
                <Tag label={MEETING_TYPE[m.type] ?? m.type} tone="navy" icon={m.type === 'video_call' ? 'videocam-outline' : 'people-outline'} />
                <Tag label={m.status} tone={TONE[m.status] ?? 'grey'} />
                {new Date(m.when) < new Date() && m.status === 'scheduled' && <Tag label="Time passed — record what happened" tone="red" />}
              </Row>
              <Row style={{ alignItems: 'center' }}><PersonLink p={m.a} /><Text style={styles.muted}>&</Text><PersonLink p={m.b} /></Row>
              <Text style={styles.muted}>
                {m.location ? `Place: ${m.location} · ` : ''}{m.video_link ? `Link: ${m.video_link} · ` : ''}Rishta stage: {stageLabel(m.stage)}{m.proposed_by ? ` · by ${m.proposed_by}` : ''}
              </Text>
              {m.notes ? <Text style={styles.muted}>Notes: {m.notes}</Text> : null}
              {m.outcome ? <Text style={styles.text}>What happened: {m.outcome}</Text> : null}
              {doing === m.id ? (
                <View style={{ gap: space(2) }}>
                  <Field label="What happened" value={outcome} onChangeText={setOutcome} multiline testID="cal-outcome" placeholder="e.g. Good meeting, the boy's family will reply on Friday" />
                  <Row>
                    <Button title="Mark done" onPress={() => update(m.id, 'completed')} testID="cal-done" />
                    <Button title="Cancel meeting" variant="danger" onPress={() => update(m.id, 'cancelled')} />
                    <Button title="Close" variant="ghost" onPress={() => setDoing(null)} />
                  </Row>
                </View>
              ) : (
                <Row>
                  {['scheduled', 'requested'].includes(m.status) && <Button title="Record result" variant="secondary" testID="cal-record" onPress={() => { setDoing(m.id); setOutcome(''); }} />}
                  <Button title="Open rishta" variant="ghost" onPress={() => router.push(`/admin/rishta/${m.conversation_id}`)} />
                </Row>
              )}
            </View>
          ))}
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.muted, fontSize: 13 },
  text: { color: colors.text },
  day: { fontSize: 16, fontWeight: '800', color: colors.text, marginTop: space(2) },
  time: { fontSize: 18, fontWeight: '800', color: colors.primary, minWidth: 80 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3), gap: 6 },
  late: { borderColor: '#E8B4B4', backgroundColor: '#FFF8F8' },
});
