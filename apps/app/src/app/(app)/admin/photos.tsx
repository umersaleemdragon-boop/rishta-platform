import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { DoneList, WaitingDone } from '../../../components/adminDone';
import { Image, StyleSheet, Text, View } from 'react-native';
import { adminError, OwnHiddenNote, ownProfileIds, PageTitle } from '../../../components/admin';
import { EmptyState } from '../../../components/kit';
import { Banner, Button, Row } from '../../../components/ui';
import { supabase } from '../../../lib/supabase';
import { thumbPath } from '../../../lib/upload';
import { colors, radius, space } from '../../../lib/theme';

type P = { id: string; profile_id: string; storage_path: string; created_at: string; profiles: { first_name: string; public_code: string; gender: string } | null; url?: string; thumb?: string };

// Every member photo is checked here before anyone else can ever see it.
function PhotoQueue({ tabs }: { tabs: ReactNode }) {
  const [rows, setRows] = useState<P[]>([]);
  const [hidden, setHidden] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data, error }, own] = await Promise.all([
      supabase.from('profile_photos')
        .select('id,profile_id,storage_path,created_at,profiles(first_name,public_code,gender)').eq('status', 'pending').order('created_at').limit(60),
      ownProfileIds(),
    ]);
    if (error) { setMsg(error.message); return; }
    const all = (data ?? []) as unknown as P[];
    const list = all.filter((r) => !own.has(r.profile_id));
    setHidden(all.length - list.length);
    // staff may read the private bucket; links last 5 minutes
    const { data: signed } = list.length
      ? await supabase.storage.from('profile-photos').createSignedUrls(list.map((r) => r.storage_path), 300)
      : { data: [] as { path: string | null; signedUrl: string }[] };
    const byPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
    // the small copy used on cards is checked too, so it can't differ from the photo
    const { data: small } = list.length
      ? await supabase.storage.from('profile-photos').createSignedUrls(list.map((r) => thumbPath(r.storage_path)), 300)
      : { data: [] as { path: string | null; signedUrl: string; error?: string | null }[] };
    const byThumb = new Map((small ?? []).filter((s) => s.signedUrl && !s.error).map((s) => [s.path, s.signedUrl]));
    setRows(list.map((r) => ({ ...r, url: byPath.get(r.storage_path) ?? undefined, thumb: byThumb.get(thumbPath(r.storage_path)) ?? undefined })));
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function decide(r: P, approve: boolean) {
    setBusy(r.id);
    const { error } = await supabase.rpc('admin_review_photo', { p_photo: r.id, p_approve: approve });
    setBusy(null);
    if (error) setMsg(adminError(error.message)); else setRows((x) => x.filter((y) => y.id !== r.id));
  }

  return (
    <>
      <PageTitle title="Photo checks" sub="Approve only real, decent photos of the candidate — no group photos, no other people, no contact details" />
      {tabs}
      <OwnHiddenNote count={hidden} />
      {msg && <Banner kind="error">{msg}</Banner>}
      {rows.length === 0 ? <EmptyState icon="images-outline" text="No photos waiting." /> : (
        <View style={styles.grid}>
          {rows.map((r) => (
            <View key={r.id} style={styles.tile}>
              <View>
                {r.url ? <Image source={{ uri: r.url }} style={styles.img} resizeMode="cover" accessibilityLabel={`Photo of ${r.profiles?.first_name}`} /> : <View style={styles.img} />}
                {r.thumb && (
                  <View style={styles.thumbBox}>
                    <Image source={{ uri: r.thumb }} style={styles.thumb} resizeMode="cover" accessibilityLabel="Small copy shown on cards" />
                    <Text style={styles.thumbLabel}>Card copy</Text>
                  </View>
                )}
              </View>
              <View style={{ padding: space(3), gap: space(2) }}>
                <Text style={styles.name} onPress={() => router.push(`/admin/member/${r.profile_id}`)}>
                  {r.profiles?.first_name} · {r.profiles?.public_code} · {r.profiles?.gender === 'female' ? 'F' : 'M'}
                </Text>
                <Row>
                  <Button title="Approve" onPress={() => decide(r, true)} disabled={busy === r.id} />
                  <Button title="Reject" variant="secondary" onPress={() => decide(r, false)} disabled={busy === r.id} />
                </Row>
              </View>
            </View>
          ))}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(4) },
  tile: { width: 260, backgroundColor: '#fff', borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  img: { width: '100%', aspectRatio: 3 / 4, backgroundColor: colors.chip },
  thumbBox: { position: 'absolute', right: 8, bottom: 8, alignItems: 'center', backgroundColor: '#fff', borderRadius: 8, padding: 3 },
  thumb: { width: 64, height: 64, borderRadius: 6 },
  thumbLabel: { fontSize: 10, color: colors.muted },
  name: { fontSize: 14.5, fontWeight: '700', color: colors.primary, textDecorationLine: 'underline' },
});

// Waiting list, or what was decided recently (with Undo).
export default function Page() {
  const [tab, setTab] = useState<'waiting' | 'done'>('waiting');
  const tabs = <WaitingDone value={tab} onChange={setTab} />;
  if (tab === 'waiting') return <PhotoQueue tabs={tabs} />;
  return (
    <>
      <PageTitle title="Photo checks" sub="Decided recently, newest first. Undo puts an item back in the waiting list." />
      {tabs}
      <DoneList kind="photos" />
    </>
  );
}
