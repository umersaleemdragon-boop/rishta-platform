import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { PageTitle, Panel } from '../../../components/admin';
import { Banner, Button, Field } from '../../../components/ui';
import { normalizeAnyMobile } from '../../../lib/phone';
import { supabase } from '../../../lib/supabase';

type Contact = { name: string; phone: string; whatsapp: string; address: string; office_hours: string };
const EMPTY: Contact = { name: '', phone: '', whatsapp: '', address: '', office_hours: '' };

// Super admin only (the database refuses everyone else).
export default function Settings() {
  const [c, setC] = useState<Contact>(EMPTY);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.from('app_settings').select('value').eq('key', 'bureau_contact').maybeSingle();
    setC({ ...EMPTY, ...((data?.value ?? {}) as Partial<Contact>) });
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const set = (k: keyof Contact) => (v: string) => setC((x) => ({ ...x, [k]: v }));

  async function save() {
    const wa = c.whatsapp.trim() ? normalizeAnyMobile(c.whatsapp) : '';
    if (wa === null) return setMsg({ kind: 'error', text: 'WhatsApp number is not valid. Example: 0300 1234567' });
    const ph = c.phone.trim() ? normalizeAnyMobile(c.phone) : '';
    if (ph === null) return setMsg({ kind: 'error', text: 'Office phone is not valid.' });
    setBusy(true); setMsg(null);
    const value = { ...c, name: c.name.trim() || 'Zaujyn', whatsapp: wa, phone: ph, address: c.address.trim(), office_hours: c.office_hours.trim() };
    const { data, error } = await supabase.from('app_settings').update({ value }).eq('key', 'bureau_contact').select('key');
    setBusy(false);
    if (error || !data?.length) return setMsg({ kind: 'error', text: error?.message ?? 'Only the super admin can change these settings.' });
    setC(value); setMsg({ kind: 'success', text: 'Saved.' });
  }

  return (
    <>
      <PageTitle title="Bureau settings" sub="Shown to members in the app. The WhatsApp number receives mobile number checks." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        <Field label="Bureau name" value={c.name} onChangeText={set('name')} maxLength={80} />
        <Field label="WhatsApp number (for member verification)" value={c.whatsapp} onChangeText={set('whatsapp')}
          keyboardType="phone-pad" placeholder="0300 1234567" maxLength={20} testID="bureau-whatsapp"
          help="Members will send their verification codes to this WhatsApp number." />
        <Field label="Office phone" value={c.phone} onChangeText={set('phone')} keyboardType="phone-pad" maxLength={20} />
        <Field label="Office address" value={c.address} onChangeText={set('address')} maxLength={300} multiline />
        <Field label="Office hours" value={c.office_hours} onChangeText={set('office_hours')} placeholder="Mon–Sat, 11am – 7pm" maxLength={120} />
        <Button title="Save" onPress={save} loading={busy} testID="save-settings" />
      </Panel>
    </>
  );
}
