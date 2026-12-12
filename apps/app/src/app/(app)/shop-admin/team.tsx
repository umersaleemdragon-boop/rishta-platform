import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Banner, Button, Field } from '../../../components/ui';
import { Check } from '../../../components/shopAdminUi';
import { adminShopError, PERMS, type ShopPerm } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Member = { user_id: string; role: string; display_name: string; email: string | null; is_active: boolean; perms: ShopPerm[] };
const ROLES = [
  { code: 'manager', label: 'Manager', help: 'Products, photos, stock counts and orders. You choose below if they may change prices, make discount codes or see reports.' },
  { code: 'packer', label: 'Packer', help: 'Orders only: pack, hand to courier, add tracking numbers.' },
  { code: 'accountant', label: 'Accountant', help: 'Accounts, cash book, expenses and reports with costs and profit. Cannot change products or orders.' },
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
    if (error) { setMsg({ kind: 'error', text: error.hint && !/^[a-z_]+$/.test(error.hint) ? error.hint : adminShopError(error.message, error.hint) }); return; }
    setEmail('');
    setMsg({ kind: 'success', text: r ? `${e} is now ${r}.` : `${e} removed from the shop team.` });
    load();
  }

  async function togglePerm(m: Member, p: ShopPerm) {
    const next = m.perms.includes(p) ? m.perms.filter((x) => x !== p) : [...m.perms, p];
    setList((l) => l.map((x) => (x.user_id === m.user_id ? { ...x, perms: next } : x)));
    const { error } = await supabase.rpc('shop_set_staff_perms', { p_user: m.user_id, p_perms: next });
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message, error.hint) }); load(); }
    else setMsg({ kind: 'success', text: `Saved rights for ${m.display_name}.` });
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
          <View key={m.user_id} style={styles.member}>
            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: colors.text }}>{m.display_name}</Text>
                <Text style={styles.muted}>{m.email} · {m.role}</Text>
              </View>
              {m.email && <Text style={{ color: colors.danger, fontWeight: '600' }} onPress={() => setStaff(m.email!, null)}>Remove</Text>}
            </View>
            {m.role === 'manager' && (
              <View style={{ gap: 6 }}>
                <Text style={[styles.muted, { fontWeight: '700' }]}>What this manager may also do</Text>
                {PERMS.map((p) => (
                  <View key={p.code} style={{ gap: 0 }}>
                    <Check on={m.perms.includes(p.code)} onPress={() => togglePerm(m, p.code)} label={p.label} testID={`perm-${m.user_id}-${p.code}`} />
                    <Text style={[styles.muted, { marginLeft: 30 }]}>{p.help}</Text>
                  </View>
                ))}
              </View>
            )}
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
  member: { gap: space(2), paddingVertical: space(3), borderTopWidth: 1, borderTopColor: colors.border },
  row2: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
});
