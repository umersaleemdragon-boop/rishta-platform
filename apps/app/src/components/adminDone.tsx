import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { thumbPath } from '../lib/upload';
import { colors, radius, space } from '../lib/theme';
import { adminError } from './admin';
import { EmptyState, Tag } from './kit';
import { Banner, Button } from './ui';

// Shared pieces for the staff panel: signed links for private files, short date text,
// a yes/no question, and the "Done" lists (with Undo) on the checking pages.

export type ProfileLabel = { id: string; code: string; name: string; gender: string; city: string | null; status: string };

export async function signUrls(bucket: string, paths: string[], seconds = 600): Promise<Map<string, string>> {
  const list = paths.filter(Boolean);
  if (!list.length) return new Map();
  const { data } = await supabase.storage.from(bucket).createSignedUrls(list, seconds);
  return new Map((data ?? []).filter((s) => s.signedUrl && !s.error).map((s) => [s.path ?? '', s.signedUrl as string] as [string, string]));
}

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
export const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

export function ask(question: string): boolean {
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.confirm(question);
  return true;
}

export function PersonLink({ p }: { p: ProfileLabel | null | undefined }) {
  if (!p) return <Text style={styles.muted}>(removed profile)</Text>;
  return (
    <Text style={styles.link} onPress={() => router.push(`/admin/member/${p.id}`)} accessibilityRole="link">
      {p.name} · {p.code} · {p.gender === 'female' ? 'F' : 'M'}{p.city ? ` · ${p.city}` : ''}
    </Text>
  );
}

type Kind = 'profiles' | 'photos' | 'verifications' | 'phones';
type Row = {
  id: string; profile: ProfileLabel | null; at: string; by: string | null; note?: string | null;
  action?: string; status?: string; status_now?: string; level?: string; mode?: string | null; path?: string;
  is_display?: boolean; phone?: string; can_undo?: boolean; url?: string;
};

const RESULT: Record<string, { label: string; tone: 'green' | 'red' | 'grey' }> = {
  profile_approved: { label: 'Approved', tone: 'green' }, profile_returned: { label: 'Sent back', tone: 'red' },
  approved: { label: 'Approved', tone: 'green' }, rejected: { label: 'Rejected', tone: 'red' },
  verified: { label: 'Verified', tone: 'green' },
};

// What staff decided recently, newest first, with Undo (puts the item back in the waiting list).
export function DoneList({ kind }: { kind: Kind }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_recent_decisions', { p_kind: kind, p_limit: 80 });
    if (error) { setMsg({ kind: 'error', text: adminError(error.message) }); setRows([]); return; }
    const list = (data ?? []) as Row[];
    if (kind === 'photos') {
      const urls = await signUrls('profile-photos', list.map((r) => thumbPath(r.path ?? '')));
      const full = await signUrls('profile-photos', list.filter((r) => !urls.has(thumbPath(r.path ?? ''))).map((r) => r.path ?? ''));
      list.forEach((r) => { r.url = urls.get(thumbPath(r.path ?? '')) ?? full.get(r.path ?? ''); });
    }
    setRows(list);
  }, [kind]);
  useEffect(() => { load(); }, [load]);

  async function undo(r: Row) {
    const what = kind === 'profiles' ? `Put ${r.profile?.name} (${r.profile?.code}) back in the approvals list?`
      : kind === 'photos' ? 'Put this photo back in the checking list? It is hidden from members until checked again.'
      : kind === 'verifications' ? `Put this ${r.level === 'cnic' ? 'CNIC check' : 'interview request'} back in the waiting list? The badge it gave is removed until it is checked again.`
      : 'Put this phone check back in the waiting list? The badge it gave is removed until it is checked again.';
    if (!ask(what)) return;
    setBusy(r.id); setMsg(null);
    const { error } = kind === 'profiles'
      ? await supabase.rpc('admin_set_profile_status', { p_profile: r.profile?.id, p_status: 'pending_review', p_reason: 'Undo: back to approvals' })
      : await supabase.rpc(kind === 'photos' ? 'admin_reopen_photo' : kind === 'verifications' ? 'admin_reopen_verification' : 'admin_reopen_phone_verification',
        kind === 'photos' ? { p_photo: r.id } : { p_request: r.id });
    setBusy(null);
    if (error) setMsg({ kind: 'error', text: adminError(error.message) });
    else { setMsg({ kind: 'success', text: 'Moved back to the waiting list.' }); load(); }
  }

  if (!rows) return <Text style={styles.muted}>Loading…</Text>;
  const canUndo = (r: Row) => kind === 'profiles'
    ? r.profile && r.profile.status !== 'pending_review' && r.profile.status !== 'deleted'
      && ((r.action === 'profile_approved' && r.status_now === 'active') || (r.action === 'profile_returned' && r.status_now === 'draft'))
    : kind === 'photos' ? true : r.can_undo !== false;

  return (
    <View style={{ gap: space(3) }}>
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      {rows.length === 0 ? <EmptyState icon="time-outline" text="Nothing decided yet." /> : rows.map((r, i) => {
        const res = RESULT[r.action ?? r.status ?? ''] ?? { label: r.action ?? r.status ?? '', tone: 'grey' as const };
        // a profile approval followed by an undo shows only once in the history, so offer Undo on the newest entry only
        const newest = kind !== 'profiles' || rows.findIndex((x) => x.profile?.id === r.profile?.id) === i;
        return (
          <View key={`${r.id}`} style={styles.row} testID={`done-${kind}`}>
            {kind === 'photos' && (r.url ? <Image source={{ uri: r.url }} style={styles.thumb} accessibilityLabel="Photo" /> : <View style={styles.thumb} />)}
            <View style={{ flex: 1, minWidth: 200, gap: 3 }}>
              <PersonLink p={r.profile} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <Tag label={res.label} tone={res.tone} />
                {r.level && <Tag label={r.level === 'cnic' ? 'CNIC + selfie' : 'Bureau interview'} tone="grey" />}
                {r.is_display && <Tag label="Display picture" tone="navy" />}
                {r.phone && <Text style={styles.muted}>+{r.phone}</Text>}
              </View>
              <Text style={styles.muted}>{when(r.at)}{r.by ? ` · by ${r.by}` : ''}</Text>
              {r.note ? <Text style={styles.note}>“{r.note}”</Text> : null}
            </View>
            {newest && canUndo(r) ? <Button title="Undo" variant="secondary" onPress={() => undo(r)} disabled={busy === r.id} />
              : kind === 'profiles' && newest && r.status_now ? <Text style={styles.muted}>Now: {r.status_now.replace('_', ' ')}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}

export function WaitingDone({ value, onChange }: { value: 'waiting' | 'done'; onChange: (v: 'waiting' | 'done') => void }) {
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {(['waiting', 'done'] as const).map((v) => (
        <Pressable key={v} accessibilityRole="tab" accessibilityState={{ selected: value === v }} onPress={() => onChange(v)}
          style={[styles.tab, value === v && styles.tabOn]} testID={`tab-${v}`}>
          <Text style={[styles.tabText, value === v && { color: '#fff' }]}>{v === 'waiting' ? 'Waiting' : 'Done (recent)'}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  muted: { fontSize: 13, color: colors.muted },
  note: { fontSize: 13, color: colors.text, fontStyle: 'italic' },
  link: { fontSize: 14.5, fontWeight: '700', color: colors.primary, textDecorationLine: 'underline' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), backgroundColor: '#fff', borderWidth: 1,
    borderColor: colors.border, borderRadius: radius.md, padding: space(3) },
  thumb: { width: 64, height: 64, borderRadius: 8, backgroundColor: colors.chip },
  tabs: { flexDirection: 'row', gap: space(2) },
  tab: { paddingHorizontal: 14, minHeight: 36, justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff' },
  tabOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { fontSize: 14, fontWeight: '600', color: colors.primary },
});
