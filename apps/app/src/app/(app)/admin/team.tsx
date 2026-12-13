import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { adminError, PageTitle, Panel } from '../../../components/admin';
import { when } from '../../../components/adminDone';
import { Tag } from '../../../components/kit';
import { Check } from '../../../components/shopAdminUi';
import { Banner, Button, ChipSelect, Field, Row } from '../../../components/ui';
import { loadStaffPerms } from '../../../lib/staffPerms';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Role = 'super_admin' | 'verifier' | 'matchmaker' | 'accountant';
type Perms = Record<string, boolean>;
type Staff = {
  user_id: string; name: string; role: Role; is_active: boolean; created_at: string; email: string | null; last_login: string | null;
  defaults: Perms; saved: Perms; perms: Perms;
  activity: { profiles_approved: number; profiles_returned: number; photos: number; checks: number; payments: number; numbers_viewed: number; rishta_actions: number };
};

const ROLES: { value: Role; label: string; does: string }[] = [
  { value: 'super_admin', label: 'Super admin', does: 'Everything, including numbers, payments, settings and the team' },
  { value: 'verifier', label: 'Verifier', does: 'Approves profiles, photos, CNIC and phone checks' },
  { value: 'matchmaker', label: 'Matchmaker', does: 'Suggests matches, rishtas, meetings and messages, adds WhatsApp / office clients' },
  { value: 'accountant', label: 'Accountant', does: 'Approves payments and plans' },
];
const roleLabel = (r: string) => ROLES.find((x) => x.value === r)?.label ?? r;
// Each area a role can have, in the order shown. The database checks the same ticks.
const AREAS: [string, string, string][] = [
  ['approve_profiles', 'Approve profiles', 'Approvals page'],
  ['review_photos', 'Check photos', 'Photo checks, set or delete photos'],
  ['review_checks', 'CNIC, interview and phone checks', 'Verifications and Phone checks'],
  ['edit_members', 'Edit members', 'Change details, suspend, pause, tick-many actions'],
  ['reveal_contacts', 'See private numbers', '“Reveal” on a member’s page'],
  ['rishtas', 'Rishtas and meetings', 'Introduce, move stages, arrange meetings'],
  ['messages', 'Send messages', 'Messages to members'],
  ['payments', 'Payments and plans', 'Approve payments, give plans, change prices'],
  ['reports', 'Reports', 'Charts with money and staff work'],
];

// Super admin only (the database refuses everyone else).
export default function Team() {
  const [rows, setRows] = useState<Staff[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role | null>('verifier');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_staff_overview', { p_days: 30 });
    if (error) setMsg({ kind: 'error', text: adminError(error.message, error.hint) });
    setRows((data ?? []) as Staff[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function setStaff(addr: string, r: Role, active: boolean) {
    setBusy('staff'); setMsg(null);
    const { error } = await supabase.rpc('admin_set_staff', { p_email: addr.trim(), p_role: r, p_active: active });
    setBusy(null);
    if (error) return setMsg({ kind: 'error', text: error.hint || error.message });
    setMsg({ kind: 'success', text: active ? `${addr.trim()} is now ${roleLabel(r)}.` : `Access removed for ${addr.trim()}.` });
    setEmail(''); load();
  }

  async function toggle(s: Staff, key: string) {
    setBusy(s.user_id + key); setMsg(null);
    const on = !s.perms[key];
    const { error } = await supabase.rpc('admin_set_staff_permissions', { p_user: s.user_id, p_perms: { [key]: on } });
    setBusy(null);
    if (error) return setMsg({ kind: 'error', text: adminError(error.message, error.hint) });
    setRows((list) => list.map((x) => (x.user_id === s.user_id ? { ...x, perms: { ...x.perms, [key]: on } } : x)));
    loadStaffPerms(true);
  }

  return (
    <>
      <PageTitle title="Team" sub="Give staff access, choose exactly what each person can do, and see what they did in the last 30 days." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}

      <Panel>
        <Text style={styles.h2}>Add or change a team member</Text>
        <Field label="Their login email" value={email} onChangeText={setEmail} keyboardType="email-address"
          autoCapitalize="none" autoCorrect={false} placeholder="name@gmail.com" testID="staff-email" />
        <ChipSelect label="Role" value={role} onChange={(v) => setRole(v as Role | null)} options={ROLES.map((r) => ({ value: r.value, label: r.label }))} />
        {role && <Text style={styles.sub}>{ROLES.find((r) => r.value === role)?.does}</Text>}
        {role === 'super_admin' && <Banner kind="error">A super admin can see every member's numbers and change everything, including removing other admins. Only give this to people you fully trust.</Banner>}
        <Button title="Give access" onPress={() => role && setStaff(email, role, true)} loading={busy === 'staff'}
          disabled={!role || !email.includes('@')} testID="give-access" />
      </Panel>

      <Text style={styles.h2}>Current team</Text>
      <View style={{ gap: space(3) }}>
        {rows.map((s) => {
          const areas = AREAS.filter(([k]) => k in s.defaults);
          const a = s.activity;
          return (
            <View key={s.user_id} style={[styles.card, !s.is_active && { opacity: 0.6 }]} testID={`staff-${s.name}`}>
              <View style={styles.head}>
                <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
                  <Text style={styles.name}>{s.name}</Text>
                  <Text style={styles.sub} selectable>{s.email || '—'}</Text>
                  <Text style={styles.sub}>{s.last_login ? `Last login ${when(s.last_login)}` : 'Never logged in'} · staff since {when(s.created_at)}</Text>
                </View>
                <Row>
                  <Tag label={roleLabel(s.role)} tone={s.role === 'super_admin' ? 'gold' : 'navy'} />
                  {!s.is_active && <Tag label="access removed" tone="red" />}
                </Row>
                {s.email ? (
                  s.is_active
                    ? <Button title="Remove access" variant="ghost" onPress={() => setStaff(s.email as string, s.role, false)} />
                    : <Button title="Restore" variant="ghost" onPress={() => setStaff(s.email as string, s.role, true)} />
                ) : null}
              </View>

              <View style={styles.stats}>
                {[
                  ['Approved', a.profiles_approved], ['Sent back', a.profiles_returned], ['Photos', a.photos], ['Checks', a.checks],
                  ['Payments', a.payments], ['Rishta actions', a.rishta_actions], ['Numbers opened', a.numbers_viewed],
                ].map(([l, n]) => (
                  <View key={l as string} style={styles.stat}><Text style={styles.statN}>{n as number}</Text><Text style={styles.statL}>{l as string}</Text></View>
                ))}
              </View>

              {s.is_active && (s.role === 'super_admin' ? (
                <Text style={styles.sub}>Super admins can do everything.</Text>
              ) : (
                <View style={{ gap: 6 }}>
                  <Text style={styles.label}>What {s.name} can do</Text>
                  <View style={styles.areas}>
                    {areas.map(([k, l, h]) => (
                      <View key={k} style={styles.area}>
                        <Check on={!!s.perms[k]} onPress={() => busy === null && toggle(s, k)} label={l} testID={`perm-${s.name}-${k}`} />
                        <Text style={styles.hint}>{h}{s.defaults[k] !== !!s.perms[k] ? (s.perms[k] ? ' · turned on by you' : ' · turned off by you') : ''}</Text>
                      </View>
                    ))}
                  </View>
                  <Text style={styles.hint}>Other areas need a different role. Changes apply straight away (the person may need to refresh to update their menu).</Text>
                </View>
              ))}
            </View>
          );
        })}
      </View>
      <Text style={styles.sub}>To change someone's role, enter their email above with the new role. You can't change your own access.</Text>
      <Text style={[styles.sub, { color: colors.primary, fontWeight: '700' }]} onPress={() => router.push('/admin/reports')}>See each person's work for any dates on the Reports page →</Text>
    </>
  );
}

const styles = StyleSheet.create({
  h2: { fontSize: 17, fontWeight: '800', color: colors.primary },
  sub: { fontSize: 13.5, color: colors.muted },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  label: { fontSize: 13.5, fontWeight: '700', color: colors.text },
  hint: { fontSize: 12, color: colors.muted, marginLeft: 30 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4), gap: space(3) },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3) },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  stat: { minWidth: 86, paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.md, backgroundColor: '#F4F2ED' },
  statN: { fontSize: 17, fontWeight: '800', color: colors.text, fontVariant: ['tabular-nums'] },
  statL: { fontSize: 11.5, color: colors.muted },
  areas: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  area: { flexBasis: 260, flexGrow: 1, gap: 2 },
});
