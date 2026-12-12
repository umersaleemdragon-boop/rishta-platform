import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { DoneList, WaitingDone } from '../../../components/adminDone';
import { Image, Text, View } from 'react-native';
import { adminError, KV, OwnHiddenNote, ownProfileIds, PageTitle, Panel, QueueItem, Split } from '../../../components/admin';
import { EmptyState } from '../../../components/kit';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { supabase } from '../../../lib/supabase';
import { colors } from '../../../lib/theme';

type Req = {
  id: string; profile_id: string; level: string; cnic_front_path: string | null; cnic_back_path: string | null; selfie_path: string | null;
  interview_mode: string | null; contact_phone: string | null; request_note: string | null;
  created_at: string; profiles: { first_name: string; public_code: string; date_of_birth: string; gender: string } | null;
};

function Verifications({ tabs }: { tabs: ReactNode }) {
  const [rows, setRows] = useState<Req[]>([]);
  const [hidden, setHidden] = useState(0);
  const [sel, setSel] = useState<Req | null>(null);
  const [imgs, setImgs] = useState<{ label: string; url: string }[]>([]);
  const [cnic, setCnic] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [{ data, error }, own] = await Promise.all([
      supabase.from('verification_requests')
        .select('*, profiles(first_name, public_code, date_of_birth, gender)').eq('status', 'pending').order('created_at'),
      ownProfileIds(),
    ]);
    if (error) setMsg({ kind: 'error', text: error.message });
    const all = (data ?? []) as Req[];
    const list = all.filter((r) => !own.has(r.profile_id));
    setHidden(all.length - list.length);
    setRows(list); setSel(list[0] ?? null);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  useEffect(() => {
    setImgs([]); setCnic(''); setNote('');
    if (!sel) return;
    const parts: [string, string | null][] = [['CNIC front', sel.cnic_front_path], ['CNIC back', sel.cnic_back_path], ['Selfie', sel.selfie_path]];
    Promise.all(parts.filter(([, p]) => p).map(async ([label, p]) => {
      const { data } = await supabase.storage.from('verification-docs').createSignedUrl(p!, 300);
      return data?.signedUrl ? { label, url: data.signedUrl } : null;
    })).then((r) => setImgs(r.filter(Boolean) as { label: string; url: string }[]));
  }, [sel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function decide(approve: boolean) {
    if (!sel) return;
    const { error } = await supabase.rpc('admin_review_verification', {
      p_request: sel.id, p_approve: approve, p_cnic_number: approve ? cnic : null, p_note: note || null });
    if (error) { setMsg({ kind: 'error', text: error.message === 'cnic_already_registered'
      ? 'This CNIC is already linked to another profile — likely a duplicate or fake account.' : adminError(error.message) }); return; }
    setMsg({ kind: 'success', text: approve ? (sel.level === 'bureau' ? 'Done — Bureau verified badge added.' : 'Verified — CNIC badge added.') : 'Rejected — member notified.' });
    load();
  }

  return (
    <>
      <PageTitle title="Verification checks" sub="CNIC: compare the CNIC with the selfie and the profile (only a scrambled CNIC number is stored). Interview: call the number, interview the person, then mark it done." />
      {tabs}
      <OwnHiddenNote count={hidden} />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      {rows.length === 0 ? <EmptyState icon="card-outline" text="No verification checks waiting." /> : (
        <Split
          left={rows.map((r) => (
            <QueueItem key={r.id} title={`${r.level === 'bureau' ? '🎥 Interview' : '🪪 CNIC'} · ${r.profiles?.first_name ?? '?'} · ${r.profiles?.public_code ?? ''}`}
              sub={`${r.profiles?.gender ?? ''} · born ${r.profiles?.date_of_birth ?? '?'}`} selected={sel?.id === r.id} onPress={() => setSel(r)}
              right={new Date(r.created_at).toLocaleDateString()} />
          ))}
          right={sel && (
            <Panel>
              <KV k="Profile" v={`${sel.profiles?.first_name} · ${sel.profiles?.public_code} · born ${sel.profiles?.date_of_birth}`} />
              <Row>
                {imgs.map((i) => (
                  <View key={i.label} style={{ flex: 1, minWidth: 220, gap: 6 }}>
                    <Text style={{ fontWeight: '700', color: colors.text }}>{i.label}</Text>
                    <Image source={{ uri: i.url }} style={{ width: '100%', height: 220, borderRadius: 10, backgroundColor: colors.bg }} resizeMode="contain" accessibilityLabel={i.label} />
                  </View>
                ))}
              </Row>
              {sel.level === 'bureau' ? (
                <>
                  <KV k="Interview" v={sel.interview_mode === 'in_person' ? 'At the office' : sel.interview_mode === 'video' ? 'Video call' : 'Phone call'} />
                  <KV k="Call on" v={sel.contact_phone ?? '—'} />
                  {sel.request_note ? <KV k="Note" v={sel.request_note} /> : null}
                  <Field label="Note (optional, shown to member if rejected)" value={note} onChangeText={setNote} />
                  <Row>
                    <Button title="Interview done — mark Bureau verified" onPress={() => decide(true)} />
                    <Button title="Reject" variant="secondary" onPress={() => decide(false)} />
                  </Row>
                </>
              ) : (
                <>
                  <Field label="CNIC number as printed (13 digits)" required value={cnic} onChangeText={setCnic} keyboardType="number-pad" placeholder="35202-1234567-1" />
                  <Field label="Note (optional, shown to member if rejected)" value={note} onChangeText={setNote} />
                  <Row>
                    <Button title="Verify" onPress={() => decide(true)} disabled={cnic.replace(/\D/g, '').length !== 13} />
                    <Button title="Reject" variant="secondary" onPress={() => decide(false)} />
                  </Row>
                </>
              )}
            </Panel>
          )}
        />
      )}
    </>
  );
}

// Waiting list, or what was decided recently (with Undo).
export default function Page() {
  const [tab, setTab] = useState<'waiting' | 'done'>('waiting');
  const tabs = <WaitingDone value={tab} onChange={setTab} />;
  if (tab === 'waiting') return <Verifications tabs={tabs} />;
  return (
    <>
      <PageTitle title="Verification checks" sub="Decided recently, newest first. Undo puts an item back in the waiting list." />
      {tabs}
      <DoneList kind="verifications" />
    </>
  );
}
