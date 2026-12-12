import { useCallback, useEffect, useState } from 'react';
import { Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { adminError, PageTitle, Panel } from '../../../components/admin';
import { ask, day, PersonLink, signUrls, type ProfileLabel } from '../../../components/adminDone';
import { EmptyState, Segmented, Tag } from '../../../components/kit';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { useSession } from '../../../lib/session';
import { supabase } from '../../../lib/supabase';
import { thumbPath } from '../../../lib/upload';
import { colors, radius, space } from '../../../lib/theme';

type Item = { id: string; path: string; status: string; is_display: boolean; created_at: string; reviewed_at: string | null;
  reviewed_by: string | null; profile: ProfileLabel; bureau: string | null; thumb?: string; full?: string };
type Status = 'approved' | 'pending' | 'rejected' | 'all';
type Gender = 'all' | 'female' | 'male';

const PAGE = 48;
const TONE: Record<string, 'green' | 'gold' | 'red'> = { approved: 'green', pending: 'gold', rejected: 'red' };

// Every member photo in one place: approved ones by default, with search and filters.
export default function PhotoLibrary() {
  const { staffRole } = useSession();
  const canAct = staffRole === 'super_admin' || staffRole === 'verifier';
  const [status, setStatus] = useState<Status>('approved');
  const [gender, setGender] = useState<Gender>('all');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const fetchPage = useCallback(async (offset: number) => {
    setLoading(true);
    const { data, error } = await supabase.rpc('admin_photo_library', {
      p_status: status === 'all' ? null : status, p_search: search || null, p_gender: gender === 'all' ? null : gender,
      p_limit: PAGE, p_offset: offset,
    });
    setLoading(false);
    if (error) { setMsg({ kind: 'error', text: adminError(error.message) }); return; }
    const res = data as { total: number; items: Item[] };
    const thumbs = await signUrls('profile-photos', res.items.map((i) => thumbPath(i.path)));
    const missing = res.items.filter((i) => !thumbs.has(thumbPath(i.path))).map((i) => i.path);
    const full = await signUrls('profile-photos', missing);
    const list = res.items.map((i) => ({ ...i, thumb: thumbs.get(thumbPath(i.path)) ?? full.get(i.path) }));
    setTotal(res.total);
    setItems((prev) => (offset === 0 ? list : [...prev, ...list]));
  }, [status, gender, search]);
  useEffect(() => { fetchPage(0); }, [fetchPage]);

  async function openFull(i: Item) {
    const m = await signUrls('profile-photos', [i.path]);
    const url = m.get(i.path);
    if (url) Linking.openURL(url);
  }

  async function act(i: Item, what: 'display' | 'reopen' | 'approve' | 'reject' | 'remove') {
    if (what === 'remove' && !ask(`Remove this photo of ${i.profile.name} (${i.profile.code}) for good? This cannot be undone.`)) return;
    setBusy(i.id); setMsg(null);
    let error: { message: string } | null = null;
    if (what === 'display') ({ error } = await supabase.rpc('admin_set_display_photo', { p_photo: i.id }));
    else if (what === 'reopen') ({ error } = await supabase.rpc('admin_reopen_photo', { p_photo: i.id }));
    else if (what === 'approve' || what === 'reject') ({ error } = await supabase.rpc('admin_review_photo', { p_photo: i.id, p_approve: what === 'approve' }));
    else {
      const res = await supabase.rpc('admin_delete_photo', { p_photo: i.id, p_reason: 'Removed in photo library' });
      error = res.error;
      if (!error) await supabase.storage.from('profile-photos').remove((res.data ?? []) as string[]);
    }
    setBusy(null);
    if (error) setMsg({ kind: 'error', text: adminError(error.message) });
    else { setMsg({ kind: 'success', text: 'Saved.' }); fetchPage(0); }
  }

  return (
    <>
      <PageTitle title="Photo library" sub="Every member photo, newest first. Tap a photo to open it full size." />
      <Panel>
        <Segmented<Status> value={status} onChange={setStatus}
          options={[{ value: 'approved', label: 'Approved' }, { value: 'pending', label: 'Waiting' }, { value: 'rejected', label: 'Rejected' }, { value: 'all', label: 'All' }]} />
        <Segmented<Gender> value={gender} onChange={setGender}
          options={[{ value: 'all', label: 'Everyone' }, { value: 'female', label: 'Girls' }, { value: 'male', label: 'Boys' }]} />
        <Row style={{ alignItems: 'flex-end' }}>
          <View style={{ flex: 1, minWidth: 220 }}>
            <Field label="Search by name, code or city" value={q} onChangeText={setQ} onSubmitEditing={() => setSearch(q.trim())}
              placeholder="e.g. ZJ-1042 or Lahore" testID="library-search" returnKeyType="search" />
          </View>
          <Button title="Search" variant="secondary" onPress={() => setSearch(q.trim())} />
        </Row>
        <Text style={styles.muted}>{total} photo{total === 1 ? '' : 's'}</Text>
      </Panel>
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      {items.length === 0 && !loading ? <EmptyState icon="images-outline" text="No photos found." /> : (
        <View style={styles.grid}>
          {items.map((i) => (
            <View key={i.id} style={styles.tile} testID="library-photo">
              <Pressable onPress={() => openFull(i)} accessibilityRole="imagebutton" accessibilityLabel={`Open photo of ${i.profile.name}`}>
                {i.thumb ? <Image source={{ uri: i.thumb }} style={styles.img} resizeMode="cover" /> : <View style={styles.img} />}
              </Pressable>
              <View style={{ padding: space(3), gap: 4 }}>
                <PersonLink p={i.profile} />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  <Tag label={i.status === 'pending' ? 'Waiting' : i.status === 'approved' ? 'Approved' : 'Rejected'} tone={TONE[i.status]} />
                  {i.is_display && <Tag label="Display picture" tone="navy" />}
                </View>
                <Text style={styles.muted}>Added {day(i.created_at)}{i.reviewed_at ? ` · checked ${day(i.reviewed_at)}${i.reviewed_by ? ` by ${i.reviewed_by}` : ''}` : ''}</Text>
                {i.bureau && <Text style={styles.muted}>Bureau: {i.bureau}</Text>}
                {canAct && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                    {i.status === 'pending' && <Button title="Approve" onPress={() => act(i, 'approve')} disabled={busy === i.id} />}
                    {i.status === 'pending' && <Button title="Reject" variant="secondary" onPress={() => act(i, 'reject')} disabled={busy === i.id} />}
                    {!i.is_display && <Button title="Make display" variant="secondary" onPress={() => act(i, 'display')} disabled={busy === i.id} />}
                    {i.status !== 'pending' && <Button title="Check again" variant="ghost" onPress={() => act(i, 'reopen')} disabled={busy === i.id} />}
                    <Button title="Remove" variant="danger" onPress={() => act(i, 'remove')} disabled={busy === i.id} />
                  </View>
                )}
              </View>
            </View>
          ))}
        </View>
      )}
      {items.length < total && <Button title={loading ? 'Loading…' : 'Show more'} variant="secondary" onPress={() => fetchPage(items.length)} disabled={loading} />}
    </>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(4) },
  tile: { width: 250, backgroundColor: '#fff', borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  img: { width: '100%', aspectRatio: 1, backgroundColor: colors.chip },
  muted: { fontSize: 12.5, color: colors.muted },
});
