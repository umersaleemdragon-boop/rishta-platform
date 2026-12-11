import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Banner, Button, Field } from '../../../components/ui';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Member = { user_id: string; role: string; display_name: string; email: string | null; is_active: boolean };
const ROLES = [
  { code: 'manager', label: 'Manager', help: 'Products, photos, prices, stock counts and orders. Cannot see buying costs or accounts.' },
  { code: 'packer', label: 'Packer', help: 'Orders only: pack, hand to courier, add tracking numbers.' },
  { code: 'owner', label: 'Owner', help: 'Everything, including costs, profit, accounts and the team.' },
];

// The shop team is separate from the rishta staff. Team members log in with their own Zaujyn account.
export default function ShopTeam() {
  const [list, setList] = useState<Member[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('packer');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('shop_admin_staff');
    setList((data ?? []) as Member[]);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function setStaff(e: string, r: string | null) {
    if (busy || !e.trim()) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('shop_set_staff', { p_email: e.trim(), p_role: r });
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: error.hint || error.message }); return; }
    setEmail('');
    setMsg({ kind: 'success', text: r ? `${e} is now ${r}.` : `${e} removed from the shop team.` });
    load();
  }

  return (
    <>
      <PageTitle title="Shop team" sub="You (the main admin) are always the shop owner. Add helpers by the email they log in to Zaujyn with." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        <Field label="Their login email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
        {ROLES.map((r) => (
          <Pressable key={r.code} onPress={() => setRole(r.code)} style={[styles.role, role === r.code && styles.roleOn]}>
            <Text style={styles.roleTitle}>{r.label}</Text>
            <Text style={styles.muted}>{r.help}</Text>
          </Pressable>
        ))}
        <Button title="Add to shop team" loading={busy} onPress={() => setStaff(email, role)} />
      </Panel>
      <Panel>
        <Text style={styles.h2}>Team</Text>
        {list.length === 0 ? <Text style={styles.muted}>No helpers yet.</Text> : list.map((m) => (
          <View key={m.user_id} style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: colors.text }}>{m.display_name}</Text>
              <Text style={styles.muted}>{m.email} · {m.role}</Text>
            </View>
            {m.email && <Text style={{ color: colors.danger, fontWeight: '600' }} onPress={() => setStaff(m.email!, null)}>Remove</Text>}
          </View>
        ))}
      </Panel>
    </>
  );
}

const styles = StyleSheet.create({
  h2: { fontSize: 17, fontWeight: '800', color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  role: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3), gap: 2 },
  roleOn: { borderColor: colors.primary, backgroundColor: '#E8EEF5' },
  roleTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border },
});
