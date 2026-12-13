import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { adminError, KV, PageTitle, Panel } from '../../../../components/admin';
import { ask, day, PersonLink, when, type ProfileLabel } from '../../../../components/adminDone';
import { DateTimeField, fromLocalInput, MEETING_TYPE, STAGES, stageLabel, toLocalInput } from '../../../../components/adminPick';
import { Tag } from '../../../../components/kit';
import { Banner, Button, ChipSelect, Field, Row } from '../../../../components/ui';
import { supabase } from '../../../../lib/supabase';
import { colors, space } from '../../../../lib/theme';

type Meeting = { id: string; type: string; when: string; status: string; location: string | null; video_link: string | null;
  notes: string | null; outcome: string | null; arranged_by: string | null };
type Reminder = { id: string; title: string; due_at: string; done_at: string | null; assigned_to: string | null };
type Hist = { action: string; at: string; by: string | null; details: Record<string, unknown> };
type Detail = { id: string; stage: string; a: ProfileLabel; b: ProfileLabel; created_at: string; closed_at: string | null;
  last_message_at: string | null; a_confirmed_at: string | null; b_confirmed_at: string | null; messages: number;
  meetings: Meeting[]; reminders: Reminder[]; history: Hist[] };

const ACTION: Record<string, string> = {
  rishta_stage_changed: 'Stage changed', rishta_introduced: 'Families introduced by staff',
  meeting_arranged: 'Meeting arranged', meeting_updated: 'Meeting changed',
};
const MSTATUS_TONE: Record<string, 'green' | 'gold' | 'red' | 'grey'> = { scheduled: 'gold', requested: 'gold', completed: 'green', cancelled: 'grey', declined: 'red' };

export default function RishtaPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [note, setNote] = useState('');
  // meeting form
  const [mType, setMType] = useState('in_person_family');
  const [mWhen, setMWhen] = useState(() => { const t = new Date(Date.now() + 2 * 864e5); t.setHours(16, 0, 0, 0); return toLocalInput(t); });
  const [mPlace, setMPlace] = useState('');
  const [mLink, setMLink] = useState('');
  const [mNotes, setMNotes] = useState('');
  // meeting being updated
  const [editing, setEditing] = useState<string | null>(null);
  const [outcome, setOutcome] = useState('');
  const [newWhen, setNewWhen] = useState('');
  // reminder
  const [rTitle, setRTitle] = useState('');
  const [rWhen, setRWhen] = useState(() => { const t = new Date(Date.now() + 864e5); t.setHours(11, 0, 0, 0); return toLocalInput(t); });

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_rishta_detail', { p_conversation: id });
    if (error) setErr(adminError(error.message)); else setD(data as Detail);
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn: string, args: Record<string, unknown>, done: string) => {
    setErr(null); setOk(null);
    const { error } = await supabase.rpc(fn, args);
    if (error) { setErr(adminError(error.hint || error.message)); return false; }
    setOk(done); await load(); return true;
  };

  if (!d) return <>{err ? <Banner kind="error">{err}</Banner> : <PageTitle title="Loading…" />}</>;

  const move = (stage: string) => {
    const matched = ['rishta_confirmed', 'engaged', 'married'].includes(stage);
    const msg = stage === 'closed'
      ? 'Close this rishta? The chat closes, shared photos and numbers are taken back and planned meetings are cancelled.'
      : `Move this rishta to "${stageLabel(stage)}"? Both families are told.${matched ? ' Both profiles are hidden from new searches (matched).' : ''}`;
    if (!ask(msg)) return;
    run('admin_set_rishta_stage', { p_conversation: id, p_stage: stage, p_note: note.trim() || null, p_mark_matched: true }, `Moved to ${stageLabel(stage)}`)
      .then((x) => x && setNote(''));
  };

  const arrange = async () => {
    const iso = fromLocalInput(mWhen);
    if (!iso) { setErr('Choose the meeting date and time.'); return; }
    const done = await run('admin_arrange_meeting', { p_conversation: id, p_type: mType, p_when: iso, p_location: mPlace.trim() || null,
      p_video_link: mLink.trim() || null, p_notes: mNotes.trim() || null }, 'Meeting arranged. Both families are told.');
    if (done) { setMPlace(''); setMLink(''); setMNotes(''); }
  };

  const open = d.closed_at == null;
  const conversationStages = STAGES.filter((s) => !['suggested', 'interest'].includes(s.key));

  return (
    <>
      <Button title="← Rishtas" variant="ghost" onPress={() => router.push('/admin/rishtas')} />
      <PageTitle title={`${d.a.name} & ${d.b.name}`} sub={`Started ${day(d.created_at)} · ${d.messages} messages${d.last_message_at ? ` · last activity ${when(d.last_message_at)}` : ''}`} />
      {err && <Banner kind="error">{err}</Banner>}
      {ok && <Banner kind="success">{ok}</Banner>}

      <Panel>
        <Row style={{ alignItems: 'center' }}>
          <Text style={styles.h}>Stage</Text>
          <Tag label={stageLabel(d.stage)} tone={d.stage === 'closed' ? 'grey' : 'green'} />
        </Row>
        <KV k="Family 1" v={<PersonLink p={d.a} />} />
        <KV k="Family 2" v={<PersonLink p={d.b} />} />
        <KV k="Confirmed the rishta" v={[d.a_confirmed_at && `${d.a.name} (${day(d.a_confirmed_at)})`, d.b_confirmed_at && `${d.b.name} (${day(d.b_confirmed_at)})`].filter(Boolean).join(' · ') || 'Not yet'} />
        {d.closed_at && <KV k="Closed" v={when(d.closed_at)} />}
        <Text style={styles.muted}>The chat itself stays private between the families. Staff only see dates and counts.</Text>
        <Field label="Note for the history (why it moved)" value={note} onChangeText={setNote} placeholder="e.g. Both families said yes on the phone" />
        <Row>
          {conversationStages.filter((s) => s.key !== d.stage).map((s) => (
            <Button key={s.key} title={s.key === 'closed' ? 'Close rishta' : d.closed_at ? `Reopen as ${s.label}` : `Move to ${s.label}`}
              variant={s.key === 'closed' ? 'danger' : 'secondary'} testID={`stage-${s.key}`} onPress={() => move(s.key)} />
          ))}
        </Row>
      </Panel>

      <Panel>
        <Text style={styles.h}>Meetings</Text>
        {d.meetings.length === 0 && <Text style={styles.muted}>No meetings yet.</Text>}
        {d.meetings.map((m) => (
          <View key={m.id} style={styles.item} testID="meeting-row">
            <Row style={{ alignItems: 'center' }}>
              <Text style={styles.strong}>{when(m.when)}</Text>
              <Tag label={m.status} tone={MSTATUS_TONE[m.status] ?? 'grey'} />
              <Text style={styles.muted}>{MEETING_TYPE[m.type] ?? m.type}{m.arranged_by ? ` · arranged by ${m.arranged_by}` : ' · proposed by a family'}</Text>
            </Row>
            {m.location ? <Text style={styles.text}>Place: {m.location}</Text> : null}
            {m.video_link ? <Text style={styles.text}>Link: {m.video_link}</Text> : null}
            {m.notes ? <Text style={styles.muted}>Notes: {m.notes}</Text> : null}
            {m.outcome ? <Text style={styles.text}>What happened: {m.outcome}</Text> : null}
            {(m.status === 'scheduled' || m.status === 'requested') && (editing === m.id ? (
              <View style={{ gap: space(2) }}>
                <Field label="What happened (for the record)" value={outcome} onChangeText={setOutcome} multiline testID="meeting-outcome"
                  placeholder="e.g. Families met, both want to proceed" />
                <Row>
                  <Button title="Mark done" testID="meeting-done" onPress={() => run('admin_update_meeting', { p_meeting: m.id, p_status: 'completed', p_outcome: outcome.trim() || null }, 'Meeting marked done').then((x) => x && (setEditing(null), setOutcome('')))} />
                  <Button title="Cancel meeting" variant="danger" onPress={() => ask('Cancel this meeting? Both families are told.') && run('admin_update_meeting', { p_meeting: m.id, p_status: 'cancelled', p_outcome: outcome.trim() || null }, 'Meeting cancelled').then((x) => x && setEditing(null))} />
                </Row>
                <DateTimeField label="New time" value={newWhen} onChange={setNewWhen} />
                <Row>
                  <Button title="Change time" variant="secondary" disabled={!newWhen} onPress={() => run('admin_update_meeting', { p_meeting: m.id, p_when: fromLocalInput(newWhen) }, 'Meeting time changed. Both families are told.').then((x) => x && setEditing(null))} />
                  <Button title="Close" variant="ghost" onPress={() => setEditing(null)} />
                </Row>
              </View>
            ) : <Button title="Update this meeting" variant="secondary" testID="meeting-edit" onPress={() => { setEditing(m.id); setNewWhen(toLocalInput(new Date(m.when))); }} />)}
          </View>
        ))}
        {open ? (
          <View style={styles.form}>
            <Text style={styles.h2}>Arrange a meeting</Text>
            <ChipSelect label="Type" value={mType} onChange={(v) => v && setMType(v)} options={Object.entries(MEETING_TYPE).map(([value, label]) => ({ value, label }))} />
            <DateTimeField label="Date and time" value={mWhen} onChange={setMWhen} testID="meeting-when" />
            {mType === 'in_person_family'
              ? <Field label="Place" value={mPlace} onChangeText={setMPlace} placeholder="e.g. Zaujyn office, Gulgasht, Multan" testID="meeting-place" />
              : <Field label="Video link" value={mLink} onChangeText={setMLink} placeholder="Google Meet or WhatsApp video" />}
            <Field label="Notes for staff" value={mNotes} onChangeText={setMNotes} placeholder="e.g. Both mothers and the boy will come" />
            <Button title="Arrange meeting" onPress={arrange} testID="meeting-save" />
          </View>
        ) : <Text style={styles.muted}>Reopen the rishta to arrange a meeting.</Text>}
      </Panel>

      <Panel>
        <Text style={styles.h}>Follow-up reminders</Text>
        {d.reminders.map((r) => (
          <Row key={r.id} style={{ alignItems: 'center' }}>
            <Tag label={r.done_at ? 'done' : new Date(r.due_at) < new Date() ? 'overdue' : 'open'} tone={r.done_at ? 'green' : new Date(r.due_at) < new Date() ? 'red' : 'gold'} />
            <Text style={[styles.text, { flex: 1, minWidth: 180 }]}>{r.title} · {when(r.due_at)}{r.assigned_to ? ` · ${r.assigned_to}` : ''}</Text>
            {!r.done_at && <Button title="Done" variant="secondary" onPress={() => run('admin_update_reminder', { p_id: r.id, p_done: true }, 'Reminder done')} />}
          </Row>
        ))}
        <Field label="Remind me to" value={rTitle} onChangeText={setRTitle} placeholder={`e.g. Call ${d.a.name}'s father after the meeting`} testID="rishta-reminder" />
        <DateTimeField label="When" value={rWhen} onChange={setRWhen} />
        <Button title="Add reminder" variant="secondary" disabled={rTitle.trim().length < 2} testID="rishta-reminder-save"
          onPress={() => run('admin_add_reminder', { p_title: rTitle.trim(), p_due: fromLocalInput(rWhen), p_conversation: id }, 'Reminder added').then((x) => x && setRTitle(''))} />
      </Panel>

      <Panel>
        <Text style={styles.h}>History</Text>
        {d.history.length === 0 && <Text style={styles.muted}>No staff actions yet.</Text>}
        {d.history.map((h, i) => {
          const det = h.details as { from?: string; to?: string; note?: string; type?: string; when?: string; changes?: Record<string, unknown[]> };
          const what = h.action === 'rishta_stage_changed' ? `${stageLabel(String(det.from))} → ${stageLabel(String(det.to))}`
            : h.action === 'meeting_arranged' ? `${MEETING_TYPE[String(det.type)] ?? ''} on ${when(det.when)}`
            : h.action === 'meeting_updated' ? Object.entries(det.changes ?? {}).map(([k, v]) => `${k}: ${k === 'when' ? v.map((x) => when(String(x))).join(' → ') : v.join(' → ')}`).join(' · ')
            : '';
          return (
            <View key={i} style={styles.hist} testID="rishta-history-row">
              <Text style={styles.strong}>{ACTION[h.action] ?? h.action}{what ? `: ${what}` : ''}</Text>
              <Text style={styles.muted}>{when(h.at)}{h.by ? ` · ${h.by}` : ''}{det.note ? ` · “${det.note}”` : ''}</Text>
            </View>
          );
        })}
      </Panel>
    </>
  );
}

const styles = StyleSheet.create({
  h: { fontSize: 17, fontWeight: '800', color: colors.text },
  h2: { fontSize: 15, fontWeight: '800', color: colors.text },
  muted: { color: colors.muted, fontSize: 13 },
  text: { color: colors.text },
  strong: { color: colors.text, fontWeight: '700' },
  item: { borderTopWidth: 1, borderTopColor: '#EFEBE3', paddingTop: space(2), gap: 4 },
  form: { borderTopWidth: 1, borderTopColor: '#EFEBE3', paddingTop: space(3), gap: space(2) },
  hist: { borderTopWidth: 1, borderTopColor: '#EFEBE3', paddingTop: space(2) },
});
