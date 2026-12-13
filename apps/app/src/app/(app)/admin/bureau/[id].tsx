import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { adminError, KV, PageTitle, Panel } from '../../../../components/admin';
import { ask, day, when } from '../../../../components/adminDone';
import { EmptyState, Segmented, Tag } from '../../../../components/kit';
import { Banner, Button, Field, Row } from '../../../../components/ui';
import { copyText } from '../../../../lib/clipboard';
import { supabase } from '../../../../lib/supabase';
import { colors, radius, space } from '../../../../lib/theme';

type Team = { user_id: string; role: string; is_active: boolean; added_at: string; name: string | null; email: string | null;
  phone: string | null; last_sign_in_at: string | null; login_blocked: boolean; is_staff: boolean };
type Detail = {
  bureau: { id: string; code: string; name: string; city: string | null; phone: string | null; whatsapp: string | null;
    address: string | null; status: string; is_platform: boolean; share_numbers_with_bureaus: boolean; share_code: string | null;
    share_enabled: boolean; created_at: string; updated_at: string; created_by: string | null };
  application: { owner_name: string; owner_cnic: string; submitted_at: string; decided_at: string | null; decided_by: string | null; note: string | null } | null;
  team: Team[];
  counts: Record<string, number>;
  monthly: { month: string; added: number }[];
  notes: { id: string; body: string; created_at: string; by: string | null }[];
  history: { action: string; at: string; by: string | null; details: Record<string, unknown> | null }[];
};
type Tab = 'overview' | 'team' | 'notes' | 'history' | 'edit';

const ACTIONS: Record<string, string> = {
  bureau_status_changed: 'Status changed', bureau_edited: 'Details edited', bureau_share_changed: 'Share link changed',
  bureau_login_on: 'Team login turned on', bureau_login_off: 'Team login turned off', bureau_note_deleted: 'Note deleted',
};
const cnic = (c: string | null | undefined) => (c && c.length === 13 ? `${c.slice(0, 5)}-${c.slice(5, 12)}-${c.slice(12)}` : c ?? '');
const FIELDS: { key: 'name' | 'city' | 'phone' | 'whatsapp' | 'address'; label: string; max: number }[] = [
  { key: 'name', label: 'Bureau name', max: 120 }, { key: 'city', label: 'City', max: 60 }, { key: 'phone', label: 'Office phone', max: 20 },
  { key: 'whatsapp', label: 'WhatsApp', max: 20 }, { key: 'address', label: 'Address', max: 300 },
];

function changeText(d: Record<string, unknown> | null): string {
  if (!d) return '';
  if (d.changes && typeof d.changes === 'object') {
    return Object.entries(d.changes as Record<string, [unknown, unknown]>)
      .map(([k, [a, b]]) => `${k.replace(/_/g, ' ')}: ${a ?? '—'} → ${b ?? '—'}`).join(' · ') + (d.reason ? ` (${d.reason})` : '');
  }
  if ('from' in d) return `${d.from} → ${d.to}${d.note ? ` (${d.note})` : ''}`;
  if ('enabled' in d) return `${d.enabled ? 'on' : 'off'}${d.new_link ? ', new link made' : ''}`;
  if ('reason' in d && d.reason) return String(d.reason);
  if ('body' in d) return String(d.body);
  return '';
}

export default function BureauPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<Detail | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_bureau_detail', { p_bureau: id });
    if (error) { setMsg({ kind: 'error', text: adminError(error.message) }); return; }
    const det = data as Detail;
    setD(det);
    setEdit(Object.fromEntries(FIELDS.map((f) => [f.key, det.bureau[f.key] ?? ''])));
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function run(fn: () => PromiseLike<{ error: { message: string } | null }>, ok: string) {
    setBusy(true); setMsg(null);
    const { error } = await fn();
    setBusy(false);
    if (error) setMsg({ kind: 'error', text: adminError(error.message) });
    else { setMsg({ kind: 'success', text: ok }); load(); }
  }

  if (!d) return <>{msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : <Text style={styles.sub}>Loading…</Text>}</>;
  const b = d.bureau;
  const c = d.counts;
  const link = b.share_code ? `https://zaujyn.com/b/${b.share_code}` : null;
  const owner = d.team.find((t) => t.role === 'owner');
  const max = Math.max(1, ...d.monthly.map((m) => m.added));
  const changed = FIELDS.filter((f) => (edit[f.key] ?? '').trim() !== (b[f.key] ?? '')).map((f) => f.key);

  return (
    <>
      <Pressable onPress={() => router.push('/admin/bureaus')} accessibilityRole="link"><Text style={styles.back}>‹ All bureaus</Text></Pressable>
      <PageTitle title={b.name} sub={[b.code, b.city, owner?.name ?? d.application?.owner_name].filter(Boolean).join(' · ')} />
      <Row>
        <Tag label={b.status} tone={b.status === 'active' ? 'green' : b.status === 'pending' ? 'gold' : 'red'} />
        {b.is_platform && <Tag label="Zaujyn office" tone="gold" />}
        <Tag label={b.share_enabled ? 'share link on' : 'share link off'} tone={b.share_enabled ? 'navy' : 'grey'} />
      </Row>
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}

      <View style={styles.tiles}>
        {[
          ['Profiles', c.total], ['Live', c.active], ['Waiting approval', c.pending_review], ['Girls', c.female], ['Boys', c.male],
          ['Listed', c.listed], ['Verified', c.verified], ['Photos waiting', c.photos_pending], ['New (30 days)', c.new_30d],
          ['Interests sent', c.interests_sent], ['Interests received', c.interests_received], ['Chats', c.chats],
        ].map(([k, v]) => (
          <View key={String(k)} style={styles.tile}><Text style={styles.tileNum}>{Number(v).toLocaleString()}</Text><Text style={styles.tileLabel}>{k}</Text></View>
        ))}
      </View>
      <Row>
        <Button title="See all its profiles" onPress={() => router.push(`/admin/members?bureau=${b.id}`)} testID="bureau-profiles" />
        {c.pending_review > 0 && <Button title={`${c.pending_review} waiting approval`} variant="ghost" onPress={() => router.push(`/admin/members?bureau=${b.id}&status=pending_review`)} />}
      </Row>

      <Segmented<Tab> value={tab} onChange={setTab} options={[
        { value: 'overview', label: 'Overview' }, { value: 'team', label: `Team (${d.team.length})` },
        { value: 'notes', label: `Notes (${d.notes.length})` }, { value: 'history', label: 'History' }, { value: 'edit', label: 'Edit & controls' },
      ]} />

      {tab === 'overview' && (
        <>
          <Panel>
            <Text style={styles.h2}>Details</Text>
            <KV k="Code" v={b.code} />
            <KV k="City" v={b.city ?? '—'} />
            <KV k="Address" v={b.address ?? '—'} />
            <KV k="Office phone" v={b.phone ? <Text style={styles.link} onPress={() => Linking.openURL(`tel:${b.phone}`)}>{b.phone}</Text> : '—'} />
            <KV k="WhatsApp" v={b.whatsapp ? <Text style={styles.link} onPress={() => Linking.openURL(`https://wa.me/${b.whatsapp!.replace(/\D/g, '').replace(/^0/, '92')}`)}>{b.whatsapp}</Text> : '—'} />
            <KV k="Owner" v={[owner?.name ?? d.application?.owner_name, owner?.email].filter(Boolean).join(' · ') || '—'} />
            {d.application && <KV k="Owner CNIC" v={cnic(d.application.owner_cnic)} />}
            <KV k="Registered" v={when(d.application?.submitted_at ?? b.created_at)} />
            {d.application?.decided_at && <KV k="Decided" v={`${when(d.application.decided_at)}${d.application.decided_by ? ` by ${d.application.decided_by}` : ''}${d.application.note ? ` — ${d.application.note}` : ''}`} />}
            <KV k="Shares numbers with other bureaus" v={b.share_numbers_with_bureaus ? 'Yes' : 'No'} />
          </Panel>
          <Panel>
            <Text style={styles.h2}>Share link</Text>
            {link ? <Text style={styles.mono} selectable testID="share-link">{link}</Text> : <Text style={styles.sub}>No link made yet.</Text>}
            <Text style={styles.sub}>{b.share_enabled ? 'Anyone with this link can see the bureau\'s live, listed profiles.' : 'The link is switched off. Nobody can open it.'}</Text>
            <Row>
              {link && <Button title="Copy link" variant="ghost" onPress={async () => { if (await copyText(link)) setMsg({ kind: 'success', text: 'Link copied.' }); }} />}
              <Button title={b.share_enabled ? 'Switch link off' : 'Switch link on'} variant="ghost" disabled={busy} testID="share-toggle"
                onPress={() => run(() => supabase.rpc('admin_bureau_share', { p_bureau: b.id, p_enabled: !b.share_enabled }), b.share_enabled ? 'Link switched off.' : 'Link switched on.')} />
              <Button title="Make a new link" variant="ghost" disabled={busy}
                onPress={() => ask('Make a new link? The old link will stop working.') && run(() => supabase.rpc('admin_bureau_share', { p_bureau: b.id, p_new_code: true }), 'New link made. The old one no longer works.')} />
            </Row>
          </Panel>
          <Panel>
            <Text style={styles.h2}>Profiles added per month</Text>
            {d.monthly.length === 0 ? <Text style={styles.sub}>None in the last 12 months.</Text> : (
              <View style={styles.chart} accessibilityLabel={d.monthly.map((m) => `${m.month}: ${m.added}`).join(', ')}>
                {d.monthly.map((m) => (
                  <View key={m.month} style={styles.barCol}>
                    <Text style={styles.barNum}>{m.added}</Text>
                    <View style={[styles.bar, { height: Math.max(4, (m.added / max) * 110) }]} />
                    <Text style={styles.barLabel}>{new Date(`${m.month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short' })}</Text>
                  </View>
                ))}
              </View>
            )}
            <Text style={styles.sub}>
              Status: {c.active} live · {c.pending_review} waiting · {c.draft} draft · {c.paused} paused · {c.matched} matched · {c.suspended} suspended · {c.deleted} deleted
            </Text>
          </Panel>
        </>
      )}

      {tab === 'team' && (
        <Panel>
          <Text style={styles.h2}>Logins of this bureau</Text>
          {d.team.length === 0 ? <EmptyState icon="people-outline" text="No logins." /> : d.team.map((t) => (
            <View key={t.user_id} style={[styles.item, !t.is_active && { opacity: 0.6 }]} testID="team-row">
              <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
                <Text style={styles.name}>{t.name ?? t.email ?? 'Login'} {t.role === 'owner' ? '· Owner' : ''}</Text>
                <Text style={styles.sub} selectable>{[t.email, t.phone ? `+${t.phone.replace(/^\+/, '')}` : null].filter(Boolean).join(' · ')}</Text>
                <Text style={styles.sub}>Added {day(t.added_at)} · last login {t.last_sign_in_at ? when(t.last_sign_in_at) : 'never'}</Text>
              </View>
              <Row>
                {t.is_staff && <Tag label="also Zaujyn staff" tone="gold" />}
                {t.login_blocked && <Tag label="login blocked" tone="red" />}
                <Tag label={t.is_active ? 'on' : 'off'} tone={t.is_active ? 'green' : 'grey'} />
              </Row>
              {t.role !== 'owner' && (
                <Button title={t.is_active ? 'Turn off' : 'Turn on'} variant="ghost" disabled={busy} testID="team-toggle"
                  onPress={() => (t.is_active ? ask(`Turn off ${t.name ?? t.email}'s access to this bureau?`) : true)
                    && run(() => supabase.rpc('admin_set_bureau_member', { p_bureau: b.id, p_user: t.user_id, p_active: !t.is_active }), t.is_active ? 'Access turned off.' : 'Access turned on.')} />
              )}
            </View>
          ))}
          <Text style={styles.sub}>To stop the owner, suspend the bureau in Edit & controls.</Text>
        </Panel>
      )}

      {tab === 'notes' && (
        <Panel>
          <Text style={styles.h2}>Staff notes (only Zaujyn staff see these)</Text>
          <Field label="New note" value={note} onChangeText={setNote} multiline maxLength={4000} testID="bureau-note" />
          <Button title="Save note" disabled={busy || !note.trim()} testID="bureau-note-save"
            onPress={() => run(() => supabase.rpc('admin_add_bureau_note', { p_bureau: b.id, p_body: note }).then((r) => { if (!r.error) setNote(''); return r; }), 'Note saved.')} />
          {d.notes.map((n) => (
            <View key={n.id} style={styles.item}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.body}>{n.body}</Text>
                <Text style={styles.sub}>{when(n.created_at)}{n.by ? ` · ${n.by}` : ''}</Text>
              </View>
              <Button title="Delete" variant="ghost" disabled={busy}
                onPress={() => ask('Delete this note?') && run(() => supabase.rpc('admin_delete_bureau_note', { p_note: n.id }), 'Note deleted.')} />
            </View>
          ))}
        </Panel>
      )}

      {tab === 'history' && (
        <Panel>
          <Text style={styles.h2}>What changed</Text>
          {d.history.length === 0 ? <Text style={styles.sub}>Nothing recorded yet.</Text> : d.history.map((h, i) => (
            <View key={i} style={styles.item} testID="bureau-history-row">
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name}>{ACTIONS[h.action] ?? h.action.replace(/_/g, ' ')}</Text>
                {changeText(h.details) ? <Text style={styles.body}>{changeText(h.details)}</Text> : null}
                <Text style={styles.sub}>{when(h.at)}{h.by ? ` · ${h.by}` : ''}</Text>
              </View>
            </View>
          ))}
        </Panel>
      )}

      {tab === 'edit' && (
        <>
          <Panel>
            <Text style={styles.h2}>Edit details</Text>
            {FIELDS.map((f) => (
              <Field key={f.key} label={f.label} value={edit[f.key] ?? ''} maxLength={f.max} testID={`bureau-edit-${f.key}`}
                onChangeText={(v) => setEdit({ ...edit, [f.key]: v })} />
            ))}
            <Field label="Reason (kept in history)" value={reason} onChangeText={setReason} maxLength={300} />
            <Button title={changed.length ? `Save ${changed.length} change${changed.length === 1 ? '' : 's'}` : 'No changes'} disabled={busy || !changed.length || (edit.name ?? '').trim().length < 2}
              testID="bureau-edit-save"
              onPress={() => run(() => supabase.rpc('admin_update_bureau', { p_bureau: b.id, p_fields: Object.fromEntries(changed.map((k) => [k, edit[k].trim()])), p_reason: reason || null })
                .then((r) => { if (!r.error) setReason(''); return r; }), 'Details saved.')} />
          </Panel>
          <Panel>
            <Text style={styles.h2}>Controls</Text>
            <Row>
              <Button title={b.share_numbers_with_bureaus ? 'Stop sharing numbers with other bureaus' : 'Share numbers with other bureaus'} variant="ghost" disabled={busy}
                onPress={() => run(() => supabase.rpc('admin_update_bureau', { p_bureau: b.id, p_fields: { share_numbers_with_bureaus: !b.share_numbers_with_bureaus } }), 'Saved.')} />
            </Row>
            {!b.is_platform && b.status === 'pending' && (
              <Row>
                <Button title="Approve bureau" disabled={busy} onPress={() => run(() => supabase.rpc('admin_set_bureau_status', { p_bureau: b.id, p_status: 'active', p_note: reason || null }), 'Bureau approved. The owner has been told.')} />
                <Button title="Reject" variant="ghost" disabled={busy} onPress={() => ask('Reject this bureau?') && run(() => supabase.rpc('admin_set_bureau_status', { p_bureau: b.id, p_status: 'rejected', p_note: reason || null }), 'Rejected.')} />
              </Row>
            )}
            {!b.is_platform && b.status === 'active' && (
              <Button title="Suspend bureau" variant="ghost" color={colors.danger} disabled={busy} testID="bureau-suspend"
                onPress={() => ask(`Suspend ${b.name}? Its profiles are hidden from everyone and its logins stop working. Nothing is deleted.`)
                  && run(() => supabase.rpc('admin_set_bureau_status', { p_bureau: b.id, p_status: 'suspended', p_note: reason || null }), 'Bureau suspended.')} />
            )}
            {!b.is_platform && b.status === 'suspended' && (
              <Button title="Make bureau active again" disabled={busy}
                onPress={() => run(() => supabase.rpc('admin_set_bureau_status', { p_bureau: b.id, p_status: 'active', p_note: reason || null }), 'Bureau active again.')} />
            )}
            <Text style={styles.sub}>The reason box above is also saved with these actions.</Text>
          </Panel>
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  back: { color: colors.primary, fontWeight: '700' },
  h2: { fontSize: 17, fontWeight: '800', color: colors.primary },
  sub: { fontSize: 13.5, color: colors.muted },
  body: { fontSize: 14, color: colors.text },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  link: { color: colors.primary, textDecorationLine: 'underline' },
  mono: { fontFamily: 'monospace', fontSize: 14, color: colors.text },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  tile: { flexGrow: 1, flexBasis: 120, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(3) },
  tileNum: { fontSize: 22, fontWeight: '800', color: colors.text, fontVariant: ['tabular-nums'] },
  tileLabel: { fontSize: 12.5, color: colors.muted },
  item: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), paddingVertical: space(3), borderTopWidth: 1, borderTopColor: '#EFEBE3' },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: space(2), height: 150, paddingTop: space(2) },
  barCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 4, maxWidth: 56 },
  bar: { width: '70%', backgroundColor: colors.primary, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  barNum: { fontSize: 12, color: colors.text, fontVariant: ['tabular-nums'] },
  barLabel: { fontSize: 11.5, color: colors.muted },
});
