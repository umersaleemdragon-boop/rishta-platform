import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Tag } from '../../../components/kit';
import { Banner, Button, ChipSelect, Field, Row } from '../../../components/ui';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Role = 'super_admin' | 'verifier' | 'matchmaker' | 'accountant';
type Staff = { user_id: string; role: Role; display_name: string; is_active: boolean; created_at: string;
  app_users: { email: string | null; phone: string | null } | null };

const ROLES: { value: Role; label: string; does: string }[] = [
  { value: 'super_admin', label: 'Super admin', does: 'Everything, including numbers, payments, settings and the team' },
  { value: 'verifier', label: 'Verifier', does: 'Approves profiles, photos, CNIC and phone checks' },
  { value: 'matchmaker', label: 'Matchmaker', does: 'Suggests matches, adds WhatsApp / office clients' },
  { value: 'accountant', label: 'Accountant', does: 'Approves payments and plans' },
];
const roleLabel = (r: string) => ROLES.find((x) => x.value === r)?.label ?? r;

// Super admin only (the database refuses everyone else).
export default function Team() {
  const [rows, setRows] = useState<Staff[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role | null>('verifier');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('staff_members')
      .select('user_id,role,display_name,is_active,created_at,app_users(email,phone)').order('created_at');
    if (error) setMsg({ kind: 'error', text: error.message });
    setRows((data ?? []) as unknown as Staff[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function setStaff(addr: string, r: Role, active: boolean) {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('admin_set_staff', { p_email: addr.trim(), p_role: r, p_active: active });
    setBusy(false);
    if (error) return setMsg({ kind: 'error', text: error.hint || error.message });
    setMsg({ kind: 'success', text: active ? `${addr.trim()} is now ${roleLabel(r)}.` : `Access removed for ${addr.trim()}.` });
    setEmail(''); load();
  }

  return (
    <>
      <PageTitle title="Team" sub="Give staff access to people who work with you. They must sign up on zaujyn.com first." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}

      <Panel>
        <Text style={styles.h2}>Add or change a team member</Text>
        <Field label="Their login email" value={email} onChangeText={setEmail} keyboardType="email-address"
          autoCapitalize="none" autoCorrect={false} placeholder="name@gmail.com" testID="staff-email" />
        <ChipSelect label="Role" value={role} onChange={(v) => setRole(v as Role | null)} options={ROLES.map((r) => ({ value: r.value, label: r.label }))} />
        {role && <Text style={styles.sub}>{ROLES.find((r) => r.value === role)?.does}</Text>}
        {role === 'super_admin' && <Banner kind="error">A super admin can see every member's numbers and change everything, including removing other admins. Only give this to people you fully trust.</Banner>}
        <Button title="Give access" onPress={() => role && setStaff(email, role, true)} loading={busy}
          disabled={!role || !email.includes('@')} testID="give-access" />
      </Panel>

      <Text style={styles.h2}>Current team</Text>
      <View style={{ gap: space(2) }}>
        {rows.map((s) => {
          const addr = s.app_users?.email ?? '';
          return (
            <View key={s.user_id} style={[styles.row, !s.is_active && { opacity: 0.6 }]}>
              <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
                <Text style={styles.name}>{s.display_name}</Text>
                <Text style={styles.sub} selectable>{addr || (s.app_users?.phone ? `+${s.app_users.phone}` : '—')}</Text>
              </View>
              <Row>
                <Tag label={roleLabel(s.role)} tone={s.role === 'super_admin' ? 'gold' : 'navy'} />
                {!s.is_active && <Tag label="access removed" tone="red" />}
              </Row>
              {addr ? (
                s.is_active
                  ? <Button title="Remove access" variant="ghost" onPress={() => setStaff(addr, s.role, false)} />
                  : <Button title="Restore" variant="ghost" onPress={() => setStaff(addr, s.role, true)} />
              ) : null}
            </View>
          );
        })}
      </View>
      <Text style={styles.sub}>To change someone's role, enter their email above with the new role. You can't change your own access.</Text>
    </>
  );
}

const styles = StyleSheet.create({
  h2: { fontSize: 17, fontWeight: '800', color: colors.primary },
  sub: { fontSize: 13.5, color: colors.muted },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), backgroundColor: '#fff',
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4) },
});
