import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { DoneList, WaitingDone } from '../../../components/adminDone';
import { StyleSheet, Text, View } from 'react-native';
import { adminError, OwnHiddenNote, ownProfileIds, PageTitle, Panel } from '../../../components/admin';
import { EmptyState } from '../../../components/kit';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { maskedPhone } from '../../../lib/phone';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Req = {
  id: string; profile_id: string; phone_digits: string; code: string; created_at: string;
  profiles: { first_name: string; public_code: string } | null;
};

// Members send "Code: 123456" to the bureau WhatsApp. Staff type the code they
// received, check the sender's number ends with the same 4 digits, and confirm.
function PhoneChecks({ tabs }: { tabs: ReactNode }) {
  const [rows, setRows] = useState<Req[]>([]);
  const [hidden, setHidden] = useState(0);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [{ data, error }, own] = await Promise.all([
      supabase.from('phone_verifications')
        .select('id,profile_id,phone_digits,code,created_at,profiles(first_name,public_code)')
        .eq('status', 'pending').order('created_at').limit(200),
      ownProfileIds(),
    ]);
    if (error) setMsg({ kind: 'error', text: error.message });
    const all = (data ?? []) as unknown as Req[];
    const list = all.filter((r) => !own.has(r.profile_id));
    setHidden(all.length - list.length);
    setRows(list);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function decide(r: Req, approve: boolean) {
    const { error } = await supabase.rpc('admin_decide_phone_verification', {
      p_request: r.id, p_approve: approve, p_note: approve ? null : 'Code or number did not match',
    });
    if (error) return setMsg({ kind: 'error', text: error.hint ?? error.message });
    setMsg({ kind: 'success', text: `${r.profiles?.public_code ?? ''} ${approve ? 'verified ✓' : 'marked as not matching'}` });
    setCode(''); setRows((x) => x.filter((y) => y.id !== r.id));
  }

  const typed = code.replace(/\D/g, '');
  const shown = typed ? rows.filter((r) => r.code.startsWith(typed)) : rows;

  return (
    <>
      <PageTitle title="Phone checks"
        sub="Type the code from the WhatsApp message. Verify only if the code matches AND the sender's number ends with the same 4 digits." />
      {tabs}
      <OwnHiddenNote count={hidden} />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        <Field label="Code received on WhatsApp" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6}
          placeholder="e.g. 482913" testID="code-search" />
      </Panel>
      {shown.length === 0 ? (
        <EmptyState icon="call-outline" text={typed ? 'No waiting request has this code. Ask the member to open the verify page again and resend.' : 'No phone checks waiting.'} />
      ) : (
        <View style={{ gap: space(3) }}>
          {shown.map((r) => {
            const exact = typed.length === 6 && r.code === typed;
            return (
              <View key={r.id} style={[styles.row, exact && styles.rowExact]}>
                <View style={{ flex: 1, minWidth: 200, gap: 4 }}>
                  <Text style={styles.code}>{r.code}</Text>
                  <Text style={styles.name} onPress={() => router.push(`/admin/member/${r.profile_id}`)}>
                    {r.profiles?.first_name} · {r.profiles?.public_code}
                  </Text>
                  <Text style={styles.sub}>Number on profile: <Text style={styles.phone}>{maskedPhone(r.phone_digits)}</Text></Text>
                  <Text style={styles.sub}>Requested {new Date(r.created_at).toLocaleString()}</Text>
                </View>
                <Row>
                  <Button title="Verified" onPress={() => decide(r, true)} disabled={!exact} />
                  <Button title="Doesn't match" variant="secondary" onPress={() => decide(r, false)} />
                </Row>
              </View>
            );
          })}
          {!typed && rows.length > 0 && <Text style={styles.sub}>Type the full 6-digit code above to enable the Verified button.</Text>}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), backgroundColor: '#fff',
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4) },
  rowExact: { borderWidth: 2, borderColor: colors.success },
  code: { fontSize: 24, fontWeight: '800', letterSpacing: 4, color: colors.primary },
  name: { fontSize: 15, fontWeight: '700', color: colors.primary, textDecorationLine: 'underline' },
  sub: { fontSize: 13.5, color: colors.muted },
  phone: { fontWeight: '700', color: colors.text },
});

// Waiting list, or what was decided recently (with Undo).
export default function Page() {
  const [tab, setTab] = useState<'waiting' | 'done'>('waiting');
  const tabs = <WaitingDone value={tab} onChange={setTab} />;
  if (tab === 'waiting') return <PhoneChecks tabs={tabs} />;
  return (
    <>
      <PageTitle title="Phone checks" sub="Decided recently, newest first. Undo puts an item back in the waiting list." />
      {tabs}
      <DoneList kind="phones" />
    </>
  );
}
