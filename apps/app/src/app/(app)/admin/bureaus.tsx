import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Tag } from '../../../components/kit';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type B = { bureau_id: string; code: string; name: string; city: string | null; phone: string | null; whatsapp: string | null;
  status: string; is_platform: boolean; owner_email: string | null; logins: number; profiles_total: number; profiles_active: number; created_at: string };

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

  async function setStatus(b: B, status: 'active' | 'suspended') {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('admin_set_bureau_status', { p_bureau: b.bureau_id, p_status: status });
    setBusy(false);
    if (error) return setMsg({ kind: 'error', text: error.hint || error.message });
    load();
  }

  const set = (k: keyof typeof EMPTY) => (v: string) => setF({ ...f, [k]: v });

  return (
    <>
      <PageTitle title="Bureaus" sub="Partner bureaus get their own login to manage clients and contact other bureaus. They never see or contact individual members." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}

      <Panel>
        <Text style={styles.h2}>Add a bureau</Text>
        <Text style={styles.sub}>The owner must sign up on zaujyn.com first with this email (and must not have their own member profile on that login).</Text>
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
        {rows.map((b) => (
          <View key={b.bureau_id} style={[styles.row, b.status !== 'active' && { opacity: 0.6 }]}>
            <View style={{ flex: 1, minWidth: 220, gap: 2 }}>
              <Text style={styles.name}>{b.name}</Text>
              <Text style={styles.sub} selectable>{[b.code, b.city, b.phone, b.owner_email].filter(Boolean).join(' · ')}</Text>
              <Text style={styles.sub}>{b.profiles_active} live / {b.profiles_total} profiles · {b.logins} login{b.logins === 1 ? '' : 's'}</Text>
            </View>
            <Row>
              {b.is_platform && <Tag label="Zaujyn office" tone="gold" />}
              <Tag label={b.status} tone={b.status === 'active' ? 'green' : 'red'} />
            </Row>
            {!b.is_platform && (b.status === 'active'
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
  half: { flexGrow: 1, flexBasis: 160 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), backgroundColor: '#fff',
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4) },
});
