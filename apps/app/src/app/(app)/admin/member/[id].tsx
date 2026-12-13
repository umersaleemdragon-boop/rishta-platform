import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { adminError, KV, PageTitle, Panel } from '../../../../components/admin';
import { AdminProfileCard } from '../../../../components/AdminProfile';
import { ask, day, PersonLink, signUrls, when, type ProfileLabel } from '../../../../components/adminDone';
import { EmptyState, Tag } from '../../../../components/kit';
import { Banner, Button, ChipSelect, Field, Row } from '../../../../components/ui';
import { sendPasswordReset } from '../../../../lib/authFlows';
import type { Profile } from '../../../../lib/profile';
import { useSession } from '../../../../lib/session';
import { supabase } from '../../../../lib/supabase';
import { thumbPath } from '../../../../lib/upload';
import { colors, radius, space } from '../../../../lib/theme';

type Note = { id: string; body: string; created_at: string };
type Match = { profile_id: string; public_code: string; first_name: string; age: number; city: string | null; sect: string | null;
  education_level: string | null; profession: string | null; match_score: number; source: string; already_suggested: boolean };
type Photo = { id: string; path: string; status: string; is_display: boolean; created_at: string; reviewed_at: string | null; reviewed_by: string | null; url?: string };
type Verif = { id: string; level: string; status: string; created_at: string; reviewed_at: string | null; reviewed_by: string | null; note: string | null;
  mode: string | null; request_note: string | null; contact_phone: string | null; submitted_by: string | null;
  cnic_front_path: string | null; cnic_back_path: string | null; selfie_path: string | null };
type PhoneCheck = { id: string; status: string; created_at: string; decided_at: string | null; decided_by: string | null; note: string | null; phone: string | null };
type Payment = { id: string; plan: string; amount: number; method: string; ref: string | null; status: string; created_at: string; paid_on: string | null;
  reviewed_at: string | null; reviewed_by: string | null; rejection_reason: string | null; receipt_path: string | null };
type Sub = { id: string; plan: string; starts_at: string; ends_at: string; cancelled_at: string | null; note: string | null; granted_by: string | null; paid: boolean };
type Hist = { id: number; at: string; action: string; entity: string; by: string | null; by_owner: boolean; details: Record<string, unknown> };
type Overview = {
  can: { super: boolean; contact: boolean; money: boolean; docs: boolean; edit: boolean; own_bureau: boolean };
  account: { user_id: string | null; name: string | null; email: string | null; phone: string | null; phone_verified_at: string | null; joined_at: string | null;
    last_sign_in_at: string | null; blocked: boolean; is_staff: boolean; other_profiles: ProfileLabel[] };
  origin: { source: string; managed_by: string; manager_relation: string | null; created_at: string; approved_at: string | null; approved_by: string | null;
    bureau: { id: string; name: string; city: string | null; is_platform: boolean } | null; listing_consent: boolean; photos_public: boolean; created_by: string | null };
  guardians: { user_id: string; relation: string | null; name: string | null; email: string | null; since: string }[];
  photos: Photo[]; verifications: Verif[]; phone_checks: PhoneCheck[]; payments: Payment[]; subscriptions: Sub[];
  interests: { sent: { id: string; other: ProfileLabel; status: string; created_at: string }[]; received: { id: string; other: ProfileLabel; status: string; created_at: string }[];
    sent_total: number; received_total: number };
  chats: { id: string; other: ProfileLabel; stage: string; created_at: string; last_message_at: string | null; closed_at: string | null; messages: number }[];
  meetings: { id: string; type: string; status: string; scheduled_for: string | null; outcome: string | null; other: ProfileLabel }[];
  number_views: { viewed: { other: ProfileLabel; at: string }[]; viewed_by: { other: ProfileLabel; at: string }[]; viewed_total: number; viewed_by_total: number };
  reports: { about: Report[]; by: Report[] };
  history: Hist[];
};
type Report = { id: string; other: ProfileLabel; reason: string; details: string | null; status: string; created_at: string; handled_by: string | null; resolution: string | null };

type Tab = 'overview' | 'photos' | 'verification' | 'money' | 'activity' | 'reports' | 'history' | 'controls';
const TABS: { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Overview' }, { value: 'photos', label: 'Photos' }, { value: 'verification', label: 'Verification' },
  { value: 'money', label: 'Payments & plans' }, { value: 'activity', label: 'Activity' }, { value: 'reports', label: 'Reports' },
  { value: 'history', label: 'History' }, { value: 'controls', label: 'Edit & controls' },
];
const pretty = (s: string | null | undefined) => (s ?? '').replace(/_/g, ' ');
const STATUS_TONE: Record<string, 'green' | 'gold' | 'red' | 'grey' | 'navy'> = {
  approved: 'green', verified: 'green', active: 'green', accepted: 'green', pending: 'gold', pending_review: 'gold', rejected: 'red',
  declined: 'red', suspended: 'red', cancelled: 'grey', deleted: 'red', open: 'gold', actioned: 'green', dismissed: 'grey',
};
const St = ({ s }: { s: string }) => <Tag label={pretty(s)} tone={STATUS_TONE[s] ?? 'grey'} />;

export default function AdminMember() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { staffRole } = useSession();
  const [tab, setTab] = useState<Tab>('overview');
  const [p, setP] = useState<Profile | null>(null);
  const [ov, setOv] = useState<Overview | null>(null);
  const [prefs, setPrefs] = useState<Record<string, unknown> | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [a, b, c, d] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', id).maybeSingle(),
      supabase.from('partner_preferences').select('*').eq('profile_id', id).maybeSingle(),
      supabase.from('profile_notes').select('id,body,created_at').eq('profile_id', id).order('created_at', { ascending: false }),
      supabase.rpc('admin_member_overview', { p_profile: id }),
    ]);
    if (d.error) setLoadErr(adminError(d.error.message));
    setP(a.data as Profile); setPrefs(b.data); setNotes((c.data ?? []) as Note[]); setOv(d.data as Overview);
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const run = useCallback(async (fn: string, args: Record<string, unknown>, ok: string) => {
    setMsg(null);
    const { data, error } = await supabase.rpc(fn, args);
    if (error) { setMsg({ kind: 'error', text: adminError(error.message) }); return null; }
    setMsg({ kind: 'success', text: ok }); load();
    return data ?? true;
  }, [load]);

  if (loadErr) return <><Button title="← All members" variant="ghost" onPress={() => router.push('/admin/members')} /><Banner kind="error">{loadErr}</Banner></>;
  if (!p || !ov) return <PageTitle title="Loading…" />;
  const isVerifier = staffRole === 'super_admin' || staffRole === 'verifier';
  const blockedByOwnBureau = ov.can.own_bureau && !ov.can.super;
  const counts: Partial<Record<Tab, number>> = {
    photos: ov.photos.length, verification: ov.verifications.length + ov.phone_checks.length, money: ov.payments.length,
    reports: ov.reports.about.length + ov.reports.by.length, history: ov.history.length,
  };

  return (
    <>
      <Button title="← All members" variant="ghost" onPress={() => router.push('/admin/members')} />
      <View style={styles.head}>
        <View style={{ flex: 1, minWidth: 220 }}>
          <Text style={styles.h1}>{p.first_name} · {p.public_code}</Text>
          <Text style={styles.muted}>
            {p.gender === 'female' ? 'Girl' : 'Boy'}{p.city ? ` · ${p.city}` : ''} · {p.source === 'bureau_offline' ? `Bureau client${ov.origin.bureau ? ` of ${ov.origin.bureau.name}` : ''}` : 'Registered in app'}
            {' · '}joined {day(ov.origin.created_at)}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <St s={p.status} />
          <Tag label={`Badge: ${p.verification_level}`} tone={p.verification_level === 'none' ? 'grey' : 'green'} />
          {ov.account.blocked && <Tag label="Login blocked" tone="red" />}
        </View>
      </View>
      <Row>
        <Button title="Send message" variant="secondary" testID="member-message" onPress={() => router.push(`/admin/messages?to=${id}`)} />
        <Button title="Add reminder" variant="secondary" testID="member-reminder" onPress={() => router.push(`/admin/reminders?profile=${id}`)} />
        <Button title="Rishtas" variant="secondary" onPress={() => router.push(`/admin/rishtas?q=${encodeURIComponent(p.public_code)}`)} />
      </Row>
      {blockedByOwnBureau && <Banner kind="info">This profile is from your own bureau, so another staff member must make decisions on it.</Banner>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
        {TABS.map((t) => (
          <Pressable key={t.value} onPress={() => setTab(t.value)} accessibilityRole="tab" accessibilityState={{ selected: tab === t.value }}
            style={[styles.tab, tab === t.value && styles.tabOn]} testID={`member-tab-${t.value}`}>
            <Text style={[styles.tabText, tab === t.value && { color: '#fff' }]}>{t.label}{counts[t.value] ? ` (${counts[t.value]})` : ''}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}

      {tab === 'overview' && <OverviewTab p={p} ov={ov} prefs={prefs} notes={notes} run={run} reload={load} setMsg={setMsg} />}
      {tab === 'photos' && <PhotosTab ov={ov} canAct={isVerifier && !blockedByOwnBureau} run={run} />}
      {tab === 'verification' && <VerificationTab ov={ov} canAct={isVerifier && !blockedByOwnBureau} run={run} />}
      {tab === 'money' && <MoneyTab id={id} ov={ov} run={run} />}
      {tab === 'activity' && <ActivityTab ov={ov} />}
      {tab === 'reports' && <ReportsTab ov={ov} />}
      {tab === 'history' && <HistoryTab ov={ov} />}
      {tab === 'controls' && <ControlsTab p={p} ov={ov} run={run} blocked={blockedByOwnBureau} setMsg={setMsg} />}
    </>
  );
}

type RunFn = (fn: string, args: Record<string, unknown>, ok: string) => Promise<unknown>;
const H = ({ children }: { children: ReactNode }) => <Text style={styles.h2}>{children}</Text>;
const Line = ({ children }: { children: ReactNode }) => <View style={styles.line}>{children}</View>;

// ------------------------------------------------------------------ overview
function OverviewTab({ p, ov, prefs, notes, run, reload, setMsg }: { p: Profile; ov: Overview; prefs: Record<string, unknown> | null; notes: Note[];
  run: RunFn; reload: () => void; setMsg: (m: { kind: 'error' | 'success'; text: string } | null) => void }) {
  const { staffRole } = useSession();
  const id = p.id;
  const [newNote, setNewNote] = useState('');
  const [suggestNote, setSuggestNote] = useState('');
  const [matches, setMatches] = useState<Match[] | null>(null);
  const isMatchmaker = staffRole === 'super_admin' || staffRole === 'matchmaker';
  const isVerifier = staffRole === 'super_admin' || staffRole === 'verifier';
  const can = !(ov.can.own_bureau && !ov.can.super);
  const a = ov.account; const o = ov.origin;

  async function addNote() {
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from('profile_notes').insert({ profile_id: id, author_id: u.user?.id, body: newNote.trim() });
    if (error) setMsg({ kind: 'error', text: error.message }); else { setNewNote(''); reload(); }
  }
  async function loadMatches() {
    const { data, error } = await supabase.rpc('admin_top_matches', { p_profile: id, p_limit: 15 });
    if (error) setMsg({ kind: 'error', text: error.message }); else setMatches((data ?? []) as Match[]);
  }

  return (
    <>
      <AdminProfileCard p={p} prefs={prefs} />
      <Panel>
        <H>Account and where the profile came from</H>
        <KV k="Account name" v={a.name ?? (p.source === 'bureau_offline' ? 'Bureau client (no login)' : '')} />
        {ov.can.contact && <KV k="Login email" v={a.email ?? ''} />}
        {ov.can.contact && <KV k="Login phone" v={a.phone ? `+${a.phone.replace(/^\+/, '')}` : ''} />}
        <KV k="Phone confirmed" v={a.phone_verified_at ? day(a.phone_verified_at) : a.user_id ? 'Not yet' : ''} />
        <KV k="Account opened" v={day(a.joined_at)} />
        <KV k="Last login" v={a.user_id ? (a.last_sign_in_at ? when(a.last_sign_in_at) : 'Never') : ''} />
        <KV k="Profile made" v={`${day(o.created_at)}${o.created_by ? ` by ${o.created_by}` : ''}`} />
        <KV k="Made by" v={o.source === 'bureau_offline' ? `Bureau${o.bureau ? `: ${o.bureau.name}${o.bureau.city ? `, ${o.bureau.city}` : ''}` : ''}` : `Member (${pretty(o.managed_by)}${o.manager_relation ? `, ${o.manager_relation}` : ''})`} />
        <KV k="Approved" v={o.approved_at ? `${day(o.approved_at)}${o.approved_by ? ` by ${o.approved_by}` : ''}` : 'Not yet'} />
        <KV k="Listed in app" v={o.listing_consent ? 'Yes, family agreed' : 'No'} />
        <KV k="Photos on share page" v={o.photos_public ? 'Allowed' : 'Not allowed'} />
        {ov.guardians.length > 0 && <KV k="Family access" v={ov.guardians.map((g) => `${g.name ?? 'Family member'}${g.relation ? ` (${g.relation})` : ''}${g.email ? ` · ${g.email}` : ''}`).join('\n')} />}
        {a.other_profiles.length > 0 && <KV k="Same account also has" v={<View style={{ gap: 4 }}>{a.other_profiles.map((x) => <PersonLink key={x.id} p={x} />)}</View>} />}
      </Panel>

      <Panel>
        <H>Status</H>
        {!can ? <Text style={styles.muted}>Another staff member must change this profile.</Text> : (
          <Row>
            {(isVerifier || isMatchmaker) && p.status === 'deleted' && <Button title="Restore (as draft)" variant="secondary" onPress={() => run('admin_set_profile_status', { p_profile: id, p_status: 'draft', p_reason: 'Restored by staff' }, 'Restored as draft')} />}
            {(isVerifier || isMatchmaker) && p.status !== 'active' && p.status !== 'deleted' && <Button title="Activate" onPress={() => run('admin_set_profile_status', { p_profile: id, p_status: 'active', p_reason: null }, 'Activated')} />}
            {(isVerifier || isMatchmaker) && p.status === 'active' && <Button title="Pause (hide)" variant="secondary" onPress={() => run('admin_set_profile_status', { p_profile: id, p_status: 'paused', p_reason: 'Paused by staff' }, 'Paused')} />}
            {(isVerifier || isMatchmaker) && p.status !== 'suspended' && p.status !== 'deleted' && <Button title="Suspend" variant="danger" onPress={() => ask(`Suspend ${p.first_name}? The profile is hidden and the member is told.`) && run('admin_set_profile_status', { p_profile: id, p_status: 'suspended', p_reason: 'Suspended by staff' }, 'Suspended')} />}
            {isVerifier && p.verification_level !== 'bureau' && <Button title="Mark bureau verified" variant="secondary" onPress={() => run('admin_mark_bureau_verified', { p_profile: id, p_note: 'Interviewed by bureau' }, 'Bureau verified')} />}
            {isMatchmaker && p.source === 'bureau_offline' && (
              <Button title={p.listing_consent ? 'Remove from app listing' : 'Family agreed: list in app'} variant="secondary"
                onPress={() => run('admin_record_listing_consent', { p_profile: id, p_consent: !p.listing_consent, p_note: null }, 'Consent updated')} />
            )}
          </Row>
        )}
      </Panel>

      {isMatchmaker && (
        <Panel>
          <H>Matchmaking</H>
          <Field label="Note sent with a suggestion" value={suggestNote} onChangeText={setSuggestNote} placeholder="e.g. Similar family background, both from Lahore" />
          {!matches ? <Button title="Find best matches" onPress={loadMatches} /> : matches.length === 0 ? <Text style={styles.muted}>No compatible active profiles yet.</Text> : (
            <View style={{ gap: space(2) }}>
              {matches.map((m) => (
                <Row key={m.profile_id} style={{ alignItems: 'center', borderTopWidth: 1, borderTopColor: '#EFEBE3', paddingTop: space(2) }}>
                  <Tag label={`${m.match_score}%`} tone="green" />
                  <Text style={{ flex: 1, minWidth: 200, color: colors.text }}>{m.first_name}, {m.age} · {m.public_code} · {m.city ?? ''} · {m.sect ?? ''} · {m.profession ?? m.education_level ?? ''}{m.source === 'bureau_offline' ? ' · bureau' : ''}</Text>
                  <Button title="Open" variant="ghost" onPress={() => router.push(`/admin/member/${m.profile_id}`)} />
                  <Button title="Introduce" variant="ghost" testID="match-introduce" onPress={async () => {
                    if (!ask(`Introduce ${p.first_name} and ${m.first_name}? A chat opens between the two families and both are told.`)) return;
                    const { data, error } = await supabase.rpc('admin_introduce', { p_a: id, p_b: m.profile_id, p_note: suggestNote || null });
                    if (error) setMsg({ kind: 'error', text: adminError(error.hint || error.message) }); else router.push(`/admin/rishta/${data as string}`);
                  }} />
                  {m.already_suggested ? <Tag label="suggested" tone="grey" /> : (
                    <Button title="Suggest" variant="secondary" onPress={() => run('admin_suggest_match', { p_profile: id, p_suggested: m.profile_id, p_note: suggestNote || null }, `Suggested ${m.first_name}`).then(loadMatches)} />
                  )}
                </Row>
              ))}
            </View>
          )}
        </Panel>
      )}

      <Panel>
        <H>Staff notes (never shown to members)</H>
        <Field label="Add a note" value={newNote} onChangeText={setNewNote} multiline placeholder="e.g. Father called, prefers Lahore families" />
        <Button title="Save note" variant="secondary" onPress={addNote} disabled={!newNote.trim()} />
        {notes.map((n) => (
          <View key={n.id} style={styles.line}>
            <Text style={styles.muted}>{when(n.created_at)}</Text>
            <Text style={{ fontSize: 14, color: colors.text, marginTop: 2 }}>{n.body}</Text>
          </View>
        ))}
      </Panel>
    </>
  );
}

// -------------------------------------------------------------------- photos
function PhotosTab({ ov, canAct, run }: { ov: Overview; canAct: boolean; run: RunFn }) {
  const [photos, setPhotos] = useState<Photo[]>(ov.photos);
  useEffect(() => {
    let live = true;
    (async () => {
      const thumbs = await signUrls('profile-photos', ov.photos.map((x) => thumbPath(x.path)));
      const full = await signUrls('profile-photos', ov.photos.filter((x) => !thumbs.has(thumbPath(x.path))).map((x) => x.path));
      if (live) setPhotos(ov.photos.map((x) => ({ ...x, url: thumbs.get(thumbPath(x.path)) ?? full.get(x.path) })));
    })();
    return () => { live = false; };
  }, [ov.photos]);
  async function open(x: Photo) { const m = await signUrls('profile-photos', [x.path]); const u = m.get(x.path); if (u) Linking.openURL(u); }
  async function remove(x: Photo) {
    if (!ask('Remove this photo for good? This cannot be undone.')) return;
    const paths = await run('admin_delete_photo', { p_photo: x.id, p_reason: 'Removed by staff on member page' }, 'Photo removed');
    if (Array.isArray(paths)) await supabase.storage.from('profile-photos').remove(paths as string[]);
  }
  if (!photos.length) return <EmptyState icon="images-outline" text="No photos. Deleted photos are listed in History." />;
  return (
    <View style={styles.grid}>
      {photos.map((x) => (
        <View key={x.id} style={styles.photo} testID="member-photo">
          <Pressable onPress={() => open(x)} accessibilityRole="imagebutton" accessibilityLabel="Open full size">
            {x.url ? <Image source={{ uri: x.url }} style={styles.img} resizeMode="cover" /> : <View style={styles.img} />}
          </Pressable>
          <View style={{ padding: space(3), gap: 4 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <St s={x.status} />{x.is_display && <Tag label="Display picture" tone="navy" />}
            </View>
            <Text style={styles.muted}>Added {day(x.created_at)}{x.reviewed_at ? ` · checked ${day(x.reviewed_at)}${x.reviewed_by ? ` by ${x.reviewed_by}` : ''}` : ''}</Text>
            {canAct && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                {x.status !== 'approved' && <Button title="Approve" onPress={() => run('admin_review_photo', { p_photo: x.id, p_approve: true }, 'Photo approved')} />}
                {x.status !== 'rejected' && <Button title={x.status === 'approved' ? 'Un-approve' : 'Reject'} variant="secondary" onPress={() => run('admin_review_photo', { p_photo: x.id, p_approve: false }, 'Photo rejected')} />}
                {x.status !== 'pending' && <Button title="Check again" variant="ghost" onPress={() => run('admin_reopen_photo', { p_photo: x.id }, 'Back in photo checks')} />}
                {!x.is_display && <Button title="Make display" variant="secondary" onPress={() => run('admin_set_display_photo', { p_photo: x.id }, 'Display picture changed')} />}
                <Button title="Remove" variant="danger" onPress={() => remove(x)} />
              </View>
            )}
          </View>
        </View>
      ))}
    </View>
  );
}

// -------------------------------------------------------------- verification
function VerificationTab({ ov, canAct, run }: { ov: Overview; canAct: boolean; run: RunFn }) {
  const [docs, setDocs] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const paths = ov.verifications.flatMap((v) => [v.cnic_front_path, v.cnic_back_path, v.selfie_path]).filter(Boolean) as string[];
    if (paths.length) signUrls('verification-docs', paths, 300).then(setDocs);
  }, [ov.verifications]);
  const Doc = ({ path, label }: { path: string | null; label: string }) => {
    if (!path) return null;
    const u = docs.get(path);
    return (
      <Pressable onPress={() => u && Linking.openURL(u)} style={{ alignItems: 'center', gap: 2 }} accessibilityRole="imagebutton" accessibilityLabel={label}>
        {u ? <Image source={{ uri: u }} style={styles.doc} resizeMode="cover" /> : <View style={styles.doc} />}
        <Text style={styles.muted}>{label}</Text>
      </Pressable>
    );
  };
  return (
    <>
      <Panel>
        <H>CNIC checks and bureau interviews</H>
        {ov.verifications.length === 0 && <Text style={styles.muted}>Never asked.</Text>}
        {ov.verifications.map((v) => (
          <Line key={v.id}>
            <Row style={{ alignItems: 'center' }}>
              <Tag label={v.level === 'cnic' ? 'CNIC + selfie' : 'Bureau interview'} tone="navy" /><St s={v.status} />
              <Text style={styles.muted}>Asked {when(v.created_at)}{v.submitted_by ? ` by ${v.submitted_by}` : ''}</Text>
            </Row>
            {v.reviewed_at && <Text style={styles.muted}>Decided {when(v.reviewed_at)}{v.reviewed_by ? ` by ${v.reviewed_by}` : ''}{v.note ? ` · “${v.note}”` : ''}</Text>}
            {v.mode && <Text style={styles.muted}>Interview: {pretty(v.mode)}{v.contact_phone ? ` · ${v.contact_phone}` : ''}{v.request_note ? ` · “${v.request_note}”` : ''}</Text>}
            {(v.cnic_front_path || v.selfie_path) && (
              <Row><Doc path={v.cnic_front_path} label="CNIC front" /><Doc path={v.cnic_back_path} label="CNIC back" /><Doc path={v.selfie_path} label="Selfie" /></Row>
            )}
            {canAct && v.status !== 'pending' && !ov.verifications.some((o) => o.level === v.level && o.status === 'pending') && (
              <View style={{ alignSelf: 'flex-start' }}>
                <Button title="Undo (check again)" variant="ghost" onPress={() => ask('Put this back in the waiting list? The badge it gave is removed until it is checked again.')
                  && run('admin_reopen_verification', { p_request: v.id }, 'Back in the waiting list')} />
              </View>
            )}
          </Line>
        ))}
      </Panel>
      <Panel>
        <H>WhatsApp phone checks</H>
        {ov.phone_checks.length === 0 && <Text style={styles.muted}>Never asked.</Text>}
        {ov.phone_checks.map((c) => (
          <Line key={c.id}>
            <Row style={{ alignItems: 'center' }}>
              <St s={c.status} /><Text style={styles.muted}>Asked {when(c.created_at)}{c.phone ? ` · +${c.phone}` : ''}</Text>
            </Row>
            {c.decided_at && <Text style={styles.muted}>Decided {when(c.decided_at)}{c.decided_by ? ` by ${c.decided_by}` : ''}{c.note ? ` · “${c.note}”` : ''}</Text>}
            {canAct && (c.status === 'verified' || c.status === 'rejected') && !ov.phone_checks.some((o) => o.status === 'pending') && (
              <View style={{ alignSelf: 'flex-start' }}>
                <Button title="Undo (check again)" variant="ghost" onPress={() => ask('Put this phone check back in the waiting list?')
                  && run('admin_reopen_phone_verification', { p_request: c.id }, 'Back in the waiting list')} />
              </View>
            )}
          </Line>
        ))}
      </Panel>
    </>
  );
}

// ------------------------------------------------------- payments and plans
function MoneyTab({ id, ov, run }: { id: string; ov: Overview; run: RunFn }) {
  const { staffRole } = useSession();
  const isAccountant = staffRole === 'super_admin' || staffRole === 'accountant';
  const [plan, setPlan] = useState<string | null>('standard');
  const [days, setDays] = useState('30');
  const [grantNote, setGrantNote] = useState('');
  async function receipt(path: string) { const m = await signUrls('payment-receipts', [path], 300); const u = m.get(path); if (u) Linking.openURL(u); }
  return (
    <>
      <Panel>
        <H>Payments</H>
        {ov.payments.length === 0 && <Text style={styles.muted}>No payments.</Text>}
        {ov.payments.map((x) => (
          <Line key={x.id}>
            <Row style={{ alignItems: 'center' }}>
              <St s={x.status} />
              <Text style={styles.strong}>PKR {x.amount.toLocaleString('en-PK')} · {pretty(x.plan)} · {pretty(x.method)}</Text>
            </Row>
            <Text style={styles.muted}>Sent {when(x.created_at)}{x.paid_on ? ` · paid on ${day(x.paid_on)}` : ''}{x.ref ? ` · ref ${x.ref}` : ''}</Text>
            {x.reviewed_at && <Text style={styles.muted}>Checked {when(x.reviewed_at)}{x.reviewed_by ? ` by ${x.reviewed_by}` : ''}{x.rejection_reason ? ` · “${x.rejection_reason}”` : ''}</Text>}
            {x.receipt_path && <View style={{ alignSelf: 'flex-start' }}><Button title="Open receipt" variant="ghost" onPress={() => receipt(x.receipt_path as string)} /></View>}
          </Line>
        ))}
      </Panel>
      <Panel>
        <H>Plans</H>
        {ov.subscriptions.length === 0 && <Text style={styles.muted}>Free plan — no paid or given plans.</Text>}
        {ov.subscriptions.map((s) => (
          <Row key={s.id} style={{ alignItems: 'center' }}>
            <Tag label={s.plan} tone={new Date(s.ends_at) > new Date() && !s.cancelled_at ? 'green' : 'grey'} />
            <Text style={{ color: colors.text }}>{day(s.starts_at)} → {day(s.ends_at)}{s.cancelled_at ? ' (cancelled)' : ''} · {s.paid ? 'paid' : `given${s.granted_by ? ` by ${s.granted_by}` : ''}`}{s.note ? ` · ${s.note}` : ''}</Text>
          </Row>
        ))}
        {isAccountant && (
          <>
            <ChipSelect label="Give a free plan" value={plan} onChange={setPlan} options={[{ value: 'standard', label: 'Standard' }, { value: 'premium', label: 'Premium' }, { value: 'bureau_service', label: 'Bureau verification' }]} />
            <Row>
              <View style={{ width: 120 }}><Field label="Days" value={days} onChangeText={(v) => setDays(v.replace(/\D/g, ''))} keyboardType="number-pad" /></View>
              <View style={{ flex: 1, minWidth: 200 }}><Field label="Reason" required value={grantNote} onChangeText={setGrantNote} placeholder="e.g. Launch offer" /></View>
            </Row>
            <Button title="Grant plan" variant="secondary" disabled={!grantNote.trim()}
              onPress={() => run('admin_grant_subscription', { p_profile: id, p_plan: plan, p_days: parseInt(days, 10), p_note: grantNote.trim() }, 'Plan granted')} />
          </>
        )}
      </Panel>
    </>
  );
}

// ------------------------------------------------------------------ activity
function ActivityTab({ ov }: { ov: Overview }) {
  const I = ov.interests; const N = ov.number_views;
  return (
    <>
      <Panel>
        <H>Interests sent ({I.sent_total})</H>
        {I.sent.length === 0 && <Text style={styles.muted}>None.</Text>}
        {I.sent.map((x) => <Line key={x.id}><Row style={{ alignItems: 'center' }}><PersonLink p={x.other} /><St s={x.status} /><Text style={styles.muted}>{when(x.created_at)}</Text></Row></Line>)}
      </Panel>
      <Panel>
        <H>Interests received ({I.received_total})</H>
        {I.received.length === 0 && <Text style={styles.muted}>None.</Text>}
        {I.received.map((x) => <Line key={x.id}><Row style={{ alignItems: 'center' }}><PersonLink p={x.other} /><St s={x.status} /><Text style={styles.muted}>{when(x.created_at)}</Text></Row></Line>)}
      </Panel>
      <Panel>
        <H>Chats and rishta progress</H>
        {ov.chats.length === 0 && <Text style={styles.muted}>No chats.</Text>}
        {ov.chats.map((c) => (
          <Line key={c.id}>
            <Row style={{ alignItems: 'center' }}><PersonLink p={c.other} /><Tag label={pretty(c.stage)} tone={c.stage === 'closed' ? 'grey' : 'green'} /></Row>
            <Text style={styles.muted}>Started {day(c.created_at)} · {c.messages} messages{c.last_message_at ? ` · last ${when(c.last_message_at)}` : ''}{c.closed_at ? ` · ended ${day(c.closed_at)}` : ''}</Text>
          </Line>
        ))}
      </Panel>
      <Panel>
        <H>Meetings</H>
        {ov.meetings.length === 0 && <Text style={styles.muted}>No meetings.</Text>}
        {ov.meetings.map((m) => (
          <Line key={m.id}>
            <Row style={{ alignItems: 'center' }}><PersonLink p={m.other} /><Tag label={m.type === 'video_call' ? 'Video call' : 'Family meeting'} tone="navy" /><St s={m.status} /></Row>
            <Text style={styles.muted}>{m.scheduled_for ? when(m.scheduled_for) : 'No time set'}{m.outcome ? ` · “${m.outcome}”` : ''}</Text>
          </Line>
        ))}
      </Panel>
      <Panel>
        <H>Phone numbers seen</H>
        <Text style={styles.muted}>This member saw {N.viewed_total} number{N.viewed_total === 1 ? '' : 's'} · {N.viewed_by_total} people saw this member's number</Text>
        {N.viewed.map((x, i) => <Line key={`a${i}`}><Row style={{ alignItems: 'center' }}><Text style={styles.muted}>Saw</Text><PersonLink p={x.other} /><Text style={styles.muted}>{when(x.at)}</Text></Row></Line>)}
        {N.viewed_by.map((x, i) => <Line key={`b${i}`}><Row style={{ alignItems: 'center' }}><Text style={styles.muted}>Seen by</Text><PersonLink p={x.other} /><Text style={styles.muted}>{when(x.at)}</Text></Row></Line>)}
      </Panel>
    </>
  );
}

// ------------------------------------------------------------------- reports
function ReportsTab({ ov }: { ov: Overview }) {
  const list = (rows: Report[], label: string) => rows.map((r) => (
    <Line key={r.id}>
      <Row style={{ alignItems: 'center' }}><Text style={styles.muted}>{label}</Text><PersonLink p={r.other} /><Tag label={pretty(r.reason)} tone="red" /><St s={r.status} /></Row>
      <Text style={styles.muted}>{when(r.created_at)}{r.handled_by ? ` · handled by ${r.handled_by}` : ''}{r.resolution ? ` · “${r.resolution}”` : ''}</Text>
      {r.details ? <Text style={{ color: colors.text }}>{r.details}</Text> : null}
    </Line>
  ));
  return (
    <>
      <Panel><H>Reports about this member ({ov.reports.about.length})</H>{ov.reports.about.length ? list(ov.reports.about, 'From') : <Text style={styles.muted}>None.</Text>}</Panel>
      <Panel><H>Reports made by this member ({ov.reports.by.length})</H>{ov.reports.by.length ? list(ov.reports.by, 'About') : <Text style={styles.muted}>None.</Text>}</Panel>
    </>
  );
}

// ------------------------------------------------------------------- history
const ACTIONS: Record<string, string> = {
  profile_created: 'Profile created', profile_edited: 'Profile changed', private_edited: 'Private details changed',
  profile_approved: 'Approved', profile_returned: 'Sent back to the member', profile_status_changed: 'Status changed',
  bureau_verified: 'Marked bureau verified', profile_moved: 'Moved to another bureau', profile_deleted_forever: 'Deleted for good',
  photo_uploaded: 'Photo added', photo_deleted: 'Photo deleted', photo_removed_by_staff: 'Photo removed by staff',
  photo_approved: 'Photo approved', photo_rejected: 'Photo rejected', photo_reopened: 'Photo sent back to checking', photo_set_display: 'Display picture changed by staff',
  verification_submitted: 'Asked for verification', verification_approved: 'Verification approved', verification_rejected: 'Verification rejected',
  verification_reopened: 'Verification sent back to checking', phone_check_requested: 'Asked for WhatsApp phone check',
  phone_verified: 'Phone verified', phone_verification_rejected: 'Phone check rejected', phone_check_reopened: 'Phone check sent back to checking',
  payment_submitted: 'Payment sent', payment_approved: 'Payment approved', payment_rejected: 'Payment rejected',
  login_blocked: 'Login blocked', login_unblocked: 'Login unblocked', contact_revealed: 'Contact details revealed by staff',
};
const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'string' ? v : JSON.stringify(v));

function HistoryTab({ ov }: { ov: Overview }) {
  if (!ov.history.length) return <EmptyState icon="time-outline" text="No history yet. Changes are recorded from now on." />;
  return (
    <Panel>
      <Text style={styles.muted}>Every change, newest first (up to 300). Changes made before this page existed are not listed.</Text>
      {ov.history.map((h) => {
        const d = h.details ?? {};
        const changes = d.changes as Record<string, [unknown, unknown]> | undefined;
        const extra = [
          h.action === 'profile_status_changed' && `${pretty(String(d.from))} → ${pretty(String(d.to))}`,
          h.action === 'profile_moved' && `${show(d.from)} → ${show(d.to)}`,
          h.action === 'verification_submitted' && (d.level === 'cnic' ? 'CNIC + selfie' : 'bureau interview'),
          (h.action === 'verification_approved' || h.action === 'verification_rejected') && (d.level === 'cnic' ? 'CNIC' : 'bureau interview'),
          h.action === 'payment_submitted' && `PKR ${show(d.amount)} · ${pretty(String(d.plan))}`,
          d.note && `“${String(d.note)}”`, d.reason && `Reason: ${String(d.reason)}`,
          d.hidden && 'Details hidden (owner only)',
        ].filter(Boolean).join(' · ');
        return (
          <View key={h.id} style={styles.line} testID="history-row">
            <Row style={{ alignItems: 'center' }}>
              <Text style={styles.strong}>{ACTIONS[h.action] ?? pretty(h.action)}</Text>
              <Text style={styles.muted}>{when(h.at)} · {h.by_owner ? 'by the member' : h.by ? `by ${h.by}` : 'by the system'}</Text>
            </Row>
            {extra ? <Text style={styles.muted}>{extra}</Text> : null}
            {changes && Object.entries(changes).map(([k, [a, b]]) => (
              <Text key={k} style={styles.change}>{pretty(k)}: <Text style={styles.old}>{show(a)}</Text> → {show(b)}</Text>
            ))}
          </View>
        );
      })}
    </Panel>
  );
}

// ------------------------------------------------------------ edit & controls
const TEXT_FIELDS: { k: string; label: string; num?: boolean; multi?: boolean }[] = [
  { k: 'first_name', label: 'First name' }, { k: 'date_of_birth', label: 'Date of birth (YYYY-MM-DD)' }, { k: 'city', label: 'City' },
  { k: 'sect', label: 'Sect' }, { k: 'caste', label: 'Caste' }, { k: 'mother_tongue', label: 'Mother tongue' }, { k: 'height_cm', label: 'Height (cm)', num: true },
  { k: 'degree_title', label: 'Degree' }, { k: 'institution', label: 'Institution' }, { k: 'profession', label: 'Profession' },
  { k: 'monthly_income_pkr', label: 'Monthly income (PKR)', num: true }, { k: 'children_count', label: 'Children', num: true },
  { k: 'father_occupation', label: "Father's work" }, { k: 'mother_occupation', label: "Mother's work" },
  { k: 'brothers_count', label: 'Brothers', num: true }, { k: 'sisters_count', label: 'Sisters', num: true },
  { k: 'about', label: 'About', multi: true }, { k: 'family_about', label: 'About the family', multi: true },
];
const CHOICES: { k: string; label: string; options: string[] }[] = [
  { k: 'gender', label: 'Gender', options: ['female', 'male'] },
  { k: 'marital_status', label: 'Marital status', options: ['never_married', 'divorced', 'widowed', 'separated'] },
  { k: 'education_level', label: 'Education', options: ['primary', 'matric', 'intermediate', 'diploma', 'bachelors', 'masters', 'mphil', 'doctorate'] },
  { k: 'manager_relation', label: 'Profile managed by', options: ['self', 'father', 'mother', 'brother', 'sister', 'relative'] },
];
const PRIVATE_FIELDS = [
  { k: 'last_name', label: 'Last name' }, { k: 'contact_phone', label: 'Contact phone' }, { k: 'whatsapp_number', label: 'WhatsApp number' },
  { k: 'email', label: 'Email' }, { k: 'address', label: 'Address' },
];

function ControlsTab({ p, ov, run, blocked, setMsg }: { p: Profile; ov: Overview; run: RunFn; blocked: boolean;
  setMsg: (m: { kind: 'error' | 'success'; text: string } | null) => void }) {
  const rec = p as unknown as Record<string, unknown>;
  const asText = (v: unknown) => (v === null || v === undefined ? '' : String(v));
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries([...TEXT_FIELDS, ...CHOICES].map((f) => [f.k, asText(rec[f.k])])));
  const [priv, setPriv] = useState<Record<string, string> | null>(null);
  const [privVals, setPrivVals] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [bureaus, setBureaus] = useState<{ id: string; name: string; city: string | null }[]>([]);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const [delReason, setDelReason] = useState('');
  const sup = ov.can.super;

  useEffect(() => {
    if (!sup) return;
    supabase.from('profile_private').select('last_name,contact_phone,whatsapp_number,email,address').eq('profile_id', p.id).maybeSingle()
      .then(({ data }) => { const x = Object.fromEntries(PRIVATE_FIELDS.map((f) => [f.k, asText((data as Record<string, unknown> | null)?.[f.k])])); setPriv(x); setPrivVals(x); });
    if (p.source === 'bureau_offline') supabase.from('bureaus').select('id,name,city').order('name').then(({ data }) => setBureaus(data ?? []));
  }, [sup, p.id, p.source]);

  const changed = Object.fromEntries(Object.entries(vals).filter(([k, v]) => v !== asText(rec[k])).map(([k, v]) => {
    const num = TEXT_FIELDS.find((f) => f.k === k)?.num;
    return [k, v.trim() === '' ? null : num ? parseInt(v.replace(/\D/g, ''), 10) : v.trim()];
  }));
  const privChanged = priv ? Object.fromEntries(Object.entries(privVals).filter(([k, v]) => v !== priv[k]).map(([k, v]) => [k, v.trim() || null])) : {};
  const nChanged = Object.keys(changed).length + Object.keys(privChanged).length;

  async function save() {
    const ok = await run('admin_update_profile', { p_profile: p.id, p_fields: changed, p_private: privChanged, p_reason: reason.trim() }, `Saved ${nChanged} change${nChanged === 1 ? '' : 's'}. The old values are in History.`);
    if (ok) setReason('');
  }
  async function reset() {
    if (!ov.account.email) return;
    const { error } = await sendPasswordReset(ov.account.email);
    setMsg(error ? { kind: 'error', text: error.message } : { kind: 'success', text: `A password reset link was emailed to ${ov.account.email}.` });
  }
  async function deleteForever() {
    if (!ask(`Delete ${p.first_name} (${p.public_code}) for good? Photos, CNIC pictures, chats and interests are removed. This cannot be undone.`)) return;
    const res = await run('admin_delete_profile_forever', { p_profile: p.id, p_reason: delReason.trim() || null }, 'Deleted for good');
    if (res && typeof res === 'object') {
      const r = res as { photos: string[]; docs: string[] };
      if (r.photos?.length) await supabase.storage.from('profile-photos').remove(r.photos);
      if (r.docs?.length) await supabase.storage.from('verification-docs').remove(r.docs);
      router.replace('/admin/members');
    }
  }

  return (
    <>
      <Panel>
        <H>Edit profile</H>
        {!ov.can.edit || blocked ? <Text style={styles.muted}>{blocked ? 'Another staff member must edit this profile.' : 'Only verifiers, matchmakers and the owner can edit profiles.'}</Text> : (
          <>
            <Text style={styles.muted}>Only changed fields are saved. Every change is recorded in History with the old value, your name and the reason.</Text>
            {CHOICES.map((c) => (
              <ChipSelect key={c.k} label={c.label} value={vals[c.k] || null} onChange={(v) => setVals((s) => ({ ...s, [c.k]: v ?? '' }))}
                options={c.options.map((o) => ({ value: o, label: pretty(o) }))} />
            ))}
            <View style={styles.form}>
              {TEXT_FIELDS.map((f) => (
                <View key={f.k} style={f.multi ? { width: '100%' } : styles.formCell}>
                  <Field label={f.label} value={vals[f.k]} multiline={f.multi} keyboardType={f.num ? 'number-pad' : undefined}
                    onChangeText={(v) => setVals((s) => ({ ...s, [f.k]: v }))} testID={`edit-${f.k}`} />
                </View>
              ))}
            </View>
            {sup && priv && (
              <>
                <Text style={styles.strong}>Private details (owner only)</Text>
                <View style={styles.form}>
                  {PRIVATE_FIELDS.map((f) => (
                    <View key={f.k} style={styles.formCell}>
                      <Field label={f.label} value={privVals[f.k]} onChangeText={(v) => setPrivVals((s) => ({ ...s, [f.k]: v }))} />
                    </View>
                  ))}
                </View>
              </>
            )}
            <Field label="Why are you changing this?" required value={reason} onChangeText={setReason} placeholder="e.g. Father called to correct the height" testID="edit-reason" />
            <Button title={nChanged ? `Save ${nChanged} change${nChanged === 1 ? '' : 's'}` : 'No changes yet'} onPress={save} disabled={!nChanged || reason.trim().length < 3} testID="edit-save" />
          </>
        )}
      </Panel>

      {sup && (
        <Panel>
          <H>Owner controls</H>
          {ov.account.user_id && !ov.account.is_staff && (
            <Line>
              <Text style={styles.strong}>{ov.account.blocked ? 'Login is blocked' : 'Block login'}</Text>
              <Text style={styles.muted}>{ov.account.blocked ? 'This person cannot sign in.' : 'Signs this person out on every device and stops them signing in. Their profiles stay as they are (suspend them separately if needed). It can take up to an hour on a device that is already open.'}</Text>
              {!ov.account.blocked && <Field label="Reason" value={blockReason} onChangeText={setBlockReason} placeholder="e.g. Fake account, many reports" />}
              <View style={{ alignSelf: 'flex-start' }}>
                {ov.account.blocked
                  ? <Button title="Unblock login" variant="secondary" onPress={() => run('admin_set_login_blocked', { p_user: ov.account.user_id, p_blocked: false, p_reason: null }, 'Login unblocked')} />
                  : <Button title="Block login" variant="danger" disabled={!blockReason.trim()} onPress={() => ask('Block this login and sign it out everywhere?') && run('admin_set_login_blocked', { p_user: ov.account.user_id, p_blocked: true, p_reason: blockReason.trim() }, 'Login blocked')} />}
              </View>
            </Line>
          )}
          {ov.account.email && (
            <Line>
              <Text style={styles.strong}>Password reset</Text>
              <Text style={styles.muted}>Emails a link to {ov.account.email} to choose a new password. Supabase sends only a few emails per hour.</Text>
              <View style={{ alignSelf: 'flex-start' }}><Button title="Send reset link" variant="secondary" onPress={reset} /></View>
            </Line>
          )}
          {p.source === 'bureau_offline' && bureaus.length > 1 && (
            <Line>
              <Text style={styles.strong}>Move to another bureau</Text>
              <ChipSelect label="New bureau" value={moveTo} onChange={setMoveTo}
                options={bureaus.filter((b) => b.id !== ov.origin.bureau?.id).map((b) => ({ value: b.id, label: `${b.name}${b.city ? ` (${b.city})` : ''}` }))} />
              <View style={{ alignSelf: 'flex-start' }}>
                <Button title="Move profile" variant="secondary" disabled={!moveTo}
                  onPress={() => ask('Move this profile to the chosen bureau? That bureau will manage it from now on.') && run('admin_move_profile_bureau', { p_profile: p.id, p_bureau: moveTo, p_reason: null }, 'Moved')} />
              </View>
            </Line>
          )}
          <Line>
            <Text style={styles.strong}>{p.status === 'deleted' ? 'Delete for good' : 'Delete'}</Text>
            {p.status !== 'deleted' ? (
              <>
                <Text style={styles.muted}>Moves the profile to the deleted list. Nobody sees it. You can restore it from the Overview tab.</Text>
                <View style={{ alignSelf: 'flex-start' }}>
                  <Button title="Delete profile" variant="danger" onPress={() => ask(`Delete ${p.first_name}'s profile? It can be restored later.`) && run('admin_set_profile_status', { p_profile: p.id, p_status: 'deleted', p_reason: 'Deleted by staff' }, 'Moved to the deleted list')} />
                </View>
              </>
            ) : ov.payments.length ? (
              <Text style={styles.muted}>This profile has payments, so it is kept for the accounts. It stays in the deleted list.</Text>
            ) : (
              <>
                <Text style={styles.muted}>Removes the profile, its photos, CNIC pictures, chats and interests for good. A copy of the profile details is kept in the activity log.</Text>
                <Field label="Reason" value={delReason} onChangeText={setDelReason} placeholder="e.g. Family asked to remove all data" />
                <View style={{ alignSelf: 'flex-start' }}><Button title="Delete for good" variant="danger" onPress={deleteForever} /></View>
              </>
            )}
          </Line>
        </Panel>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3), alignItems: 'flex-start' },
  h1: { fontSize: 24, fontWeight: '800', color: colors.primary },
  h2: { fontSize: 17, fontWeight: '800', color: colors.primary },
  muted: { fontSize: 13, color: colors.muted },
  strong: { fontSize: 14.5, fontWeight: '700', color: colors.text },
  change: { fontSize: 13.5, color: colors.text },
  old: { color: colors.muted, textDecorationLine: 'line-through' },
  line: { borderTopWidth: 1, borderTopColor: '#EFEBE3', paddingTop: space(2), gap: 4 },
  tab: { paddingHorizontal: 14, minHeight: 36, justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff' },
  tabOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { fontSize: 14, fontWeight: '600', color: colors.primary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(4) },
  photo: { width: 240, backgroundColor: '#fff', borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  img: { width: '100%', aspectRatio: 1, backgroundColor: colors.chip },
  doc: { width: 150, height: 100, borderRadius: 8, backgroundColor: colors.chip },
  form: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  formCell: { flexGrow: 1, flexBasis: 220 },
});
