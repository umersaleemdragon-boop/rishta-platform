import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Tag } from '../../../components/kit';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type B = { bureau_id: string; code: string; name: string; city: string | null; phone: string | null; whatsapp: string | null;
  address: string | null; status: string; is_platform: boolean; owner_email: string | null; owner_name: string | null; owner_cnic: string | null; logins: number; profiles_total: number; profiles_active: number; created_at: string };

const EMPTY = { name: '', city: '', phone: '', whatsapp: '', address: '', email: '' };

// Partner bureaus (pilot, free, invite-only). Super admin only (the database refuses others).
export default function Bureaus() {
  const [rows, setRows] = useState<B[]>([]);
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_list_bureaus');
    if (error) setMsg({ kind: 'error', text: error.hint || error.message });
    setRows((data ?? []) as B[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function create() {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('admin_create_bureau', { p_name: f.name, p_city: f.city, p_phone: f.phone,
      p_whatsapp: f.whatsapp, p_address: f.address, p_owner_email: f.email.trim() });
    setBusy(false);
    if (error) return setMsg({ kind: 'error', text: error.hint || error.message });
    setMsg({ kind: 'success', text: `${f.name} created. ${f.email.trim()} can now sign in and will see the bureau section.` });
    setF(EMPTY); load();
  }

  async function setStatus(b: B, status: 'active' | 'suspended' | 'rejected') {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('admin_set_bureau_status', { p_bureau: b.bureau_id, p_status: status, p_note: null });
    setBusy(false);
    if (error) return setMsg({ kind: 'error', text: error.hint || error.message });
    if (status === 'active' && b.status === 'pending') setMsg({ kind: 'success', text: `${b.name} approved. The owner has been notified.` });
    load();
  }
  const pending = rows.filter((b) => b.status === 'pending');
  const others = rows.filter((b) => b.status !== 'pending');
  const cnic = (c: string | null) => (c && c.length === 13 ? `${c.slice(0, 5)}-${c.slice(5, 12)}-${c.slice(12)}` : c);

  const set = (k: keyof typeof EMPTY) => (v: string) => setF({ ...f, [k]: v });

  return (
    <>
      <PageTitle title="Bureaus" sub="Bureaus register themselves at zaujyn.com/bureau-signup. Approve them here. Tap a bureau's name to open its page." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}

      <Text style={styles.h2}>Waiting for approval ({pending.length})</Text>
      {pending.length === 0 && <Text style={styles.sub}>No new registrations.</Text>}
      {pending.map((b) => (
        <Panel key={b.bureau_id}>
          <Text style={[styles.name, styles.link]} onPress={() => router.push(`/admin/bureau/${b.bureau_id}`)} accessibilityRole="link">{b.name}</Text>
          <Text style={styles.sub} selectable>{[b.city, b.address].filter(Boolean).join(' · ')}</Text>
          <Text style={styles.sub} selectable>Phone {b.phone}{b.whatsapp ? ` · WhatsApp ${b.whatsapp}` : ''}</Text>
          <Text style={styles.sub} selectable>Owner {b.owner_name} · CNIC {cnic(b.owner_cnic)} · {b.owner_email}</Text>
          <Text style={styles.sub}>Registered {new Date(b.created_at).toLocaleString()} · {b.profiles_total} profiles added so far</Text>
          <Text style={styles.sub}>Before approving: call the office number and check the bureau is real.</Text>
          <Row>
            <Button title="Approve" onPress={() => setStatus(b, 'active')} disabled={busy} />
            <Button title="Reject" variant="ghost" onPress={() => setStatus(b, 'rejected')} disabled={busy} />
          </Row>
        </Panel>
      ))}

      <Panel>
        <Text style={styles.h2}>Add a bureau yourself (goes live at once)</Text>
        <Text style={styles.sub}>For bureaus you sign up in person. The owner must sign up on zaujyn.com first with this email (and must not have their own member profile on that login).</Text>
        <Field label="Bureau name" required value={f.name} onChangeText={set('name')} maxLength={120} />
        <Row>
          <View style={styles.half}><Field label="City" value={f.city} onChangeText={set('city')} maxLength={60} /></View>
          <View style={styles.half}><Field label="Office phone" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" maxLength={20} /></View>
          <View style={styles.half}><Field label="WhatsApp" value={f.whatsapp} onChangeText={set('whatsapp')} keyboardType="phone-pad" maxLength={20} /></View>
        </Row>
        <Field label="Address" value={f.address} onChangeText={set('address')} maxLength={300} />
        <Field label="Owner's login email" required value={f.email} onChangeText={set('email')} keyboardType="email-address"
          autoCapitalize="none" autoCorrect={false} placeholder="owner@gmail.com" />
        <Button title="Create bureau" onPress={create} loading={busy} disabled={f.name.trim().length < 2 || !f.email.includes('@')} />
      </Panel>

      <Text style={styles.h2}>All bureaus</Text>
      <View style={{ gap: space(2) }}>
        {others.map((b) => (
          <View key={b.bureau_id} style={[styles.row, b.status !== 'active' && { opacity: 0.6 }]}>
            <View style={{ flex: 1, minWidth: 220, gap: 2 }}>
              <Text style={[styles.name, styles.link]} onPress={() => router.push(`/admin/bureau/${b.bureau_id}`)} accessibilityRole="link" testID="bureau-link">{b.name}</Text>
              <Text style={styles.sub} selectable>{[b.code, b.city, b.phone, b.owner_name, b.owner_email].filter(Boolean).join(' · ')}</Text>
              <Text style={styles.sub}>{b.profiles_active} live / {b.profiles_total} profiles · {b.logins} login{b.logins === 1 ? '' : 's'}</Text>
            </View>
            <Row>
              {b.is_platform && <Tag label="Zaujyn office" tone="gold" />}
              <Tag label={b.status} tone={b.status === 'active' ? 'green' : b.status === 'rejected' ? 'grey' : 'red'} />
            </Row>
            <Button title="Open" variant="ghost" onPress={() => router.push(`/admin/bureau/${b.bureau_id}`)} />
            {!b.is_platform && b.status !== 'rejected' && (b.status === 'active'
              ? <Button title="Suspend" variant="ghost" disabled={busy} onPress={() => setStatus(b, 'suspended')} />
              : <Button title="Re-activate" variant="ghost" disabled={busy} onPress={() => setStatus(b, 'active')} />)}
          </View>
        ))}
      </View>
      <Text style={styles.sub}>Suspending hides the bureau's profiles from everyone and blocks its logins. Nothing is deleted.</Text>
    </>
  );
}

const styles = StyleSheet.create({
  h2: { fontSize: 17, fontWeight: '800', color: colors.primary },
  sub: { fontSize: 13.5, color: colors.muted },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  link: { color: colors.primary, textDecorationLine: 'underline' },
  half: { flexGrow: 1, flexBasis: 160 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), backgroundColor: '#fff',
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4) },
});
