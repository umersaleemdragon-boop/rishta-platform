import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { adminError, PageTitle, Panel } from '../../../components/admin';
import { Tag } from '../../../components/kit';
import { Check, Chip, Chips } from '../../../components/shopAdminUi';
import { Banner, Button, Field } from '../../../components/ui';
import { forgetLookups } from '../../../lib/lookups';
import { colors, space } from '../../../lib/theme';
import { normalizeAnyMobile } from '../../../lib/phone';
import { supabase } from '../../../lib/supabase';

type DelReq = { id: string; created_at: string; data: { email?: string | null; phone?: string | null; profiles?: number; reason?: string } };
type Contact = { name: string; phone: string; whatsapp: string; address: string; office_hours: string };
const EMPTY: Contact = { name: '', phone: '', whatsapp: '', address: '', office_hours: '' };

// Super admin only (the database refuses everyone else).
export default function Settings() {
  const [c, setC] = useState<Contact>(EMPTY);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dels, setDels] = useState<DelReq[]>([]);

  const load = useCallback(async () => {
    const { data } = await supabase.from('app_settings').select('value').eq('key', 'bureau_contact').maybeSingle();
    setC({ ...EMPTY, ...((data?.value ?? {}) as Partial<Contact>) });
    const { data: d } = await supabase.from('notifications').select('id,created_at,data')
      .is('user_id', null).eq('type', 'account_deletion_requested').is('read_at', null).order('created_at');
    setDels((d ?? []) as DelReq[]);
  }, []);
  async function markDone(id: string) {
    const { error } = await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id);
    if (error) setMsg({ kind: 'error', text: error.message }); else setDels((x) => x.filter((y) => y.id !== id));
  }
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

      <PlansBox />
      <RulesBox />
      <ListsBox />

      <PageTitle title="Account deletion requests"
        sub="The member's profiles are already hidden from everyone. Within 30 days: delete their login in Supabase → Authentication → Users, then mark it done here." />
      <Panel>
        {dels.length === 0 ? <Text style={{ color: '#5F6368' }}>No open requests.</Text> : dels.map((r) => (
          <View key={r.id} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: '#EFEBE3', paddingVertical: 10 }}>
            <View style={{ flex: 1, minWidth: 220 }}>
              <Text style={{ fontWeight: '700' }} selectable>{r.data.email || (r.data.phone ? `+${r.data.phone}` : 'unknown login')}</Text>
              <Text style={{ color: '#5F6368' }}>{new Date(r.created_at).toLocaleDateString()} · {r.data.profiles ?? 0} profile(s){r.data.reason ? ` · “${r.data.reason}”` : ''}</Text>
            </View>
            <Button title="Mark done" variant="secondary" onPress={() => markDone(r.id)} />
          </View>
        ))}
      </Panel>
    </>
  );
}

// ------------------------------------------------------------------ plans ----
type Plan = { id: string; rank: number; name_en: string; name_ur: string | null; price_pkr: number; duration_days: number;
  daily_interest_limit: number; is_active: boolean; is_addon: boolean };
function PlansBox() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [edit, setEdit] = useState<Record<string, Record<string, string | boolean>>>({});
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from('plans').select('*').order('rank');
    setPlans((data ?? []) as Plan[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const val = (p: Plan, k: string, d: string | boolean) => (edit[p.id]?.[k] ?? d);
  const set = (p: Plan, k: string, v: string | boolean) => setEdit((e) => ({ ...e, [p.id]: { ...e[p.id], [k]: v } }));
  async function save(p: Plan) {
    const n = (k: string, d: number) => Number(String(val(p, k, String(d))).replace(/[^0-9]/g, ''));
    setMsg(null);
    const { error } = await supabase.rpc('admin_update_plan', {
      p_plan: p.id, p_price: n('price', p.price_pkr), p_days: n('days', p.duration_days), p_daily_limit: n('limit', p.daily_interest_limit),
      p_active: val(p, 'active', p.is_active) as boolean, p_name_en: String(val(p, 'name', p.name_en)), p_name_ur: String(val(p, 'name_ur', p.name_ur ?? '')),
    });
    if (error) { setMsg({ kind: 'error', text: adminError(error.message, error.hint) }); return; }
    setMsg({ kind: 'success', text: `${String(val(p, 'name', p.name_en))} saved. New payments use the new price; plans already bought do not change.` });
    setEdit((e) => { const c = { ...e }; delete c[p.id]; return c; }); load();
  }
  return (
    <>
      <PageTitle title="Plans and prices" sub="Shown on the Upgrade page. Changing a price does not change plans members have already bought." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        {plans.map((p) => (
          <View key={p.id} style={st.planRow} testID={`plan-${p.id}`}>
            <View style={{ flexBasis: 170, flexGrow: 1 }}><Field label={`Name (${p.id})`} value={String(val(p, 'name', p.name_en))} onChangeText={(t) => set(p, 'name', t)} maxLength={40} /></View>
            <View style={{ flexBasis: 150, flexGrow: 1 }}><Field label="Name in Urdu" value={String(val(p, 'name_ur', p.name_ur ?? ''))} onChangeText={(t) => set(p, 'name_ur', t)} maxLength={40} /></View>
            <View style={{ flexBasis: 110 }}><Field label="Price (Rs)" value={String(val(p, 'price', String(p.price_pkr)))} onChangeText={(t) => set(p, 'price', t)} keyboardType="number-pad" editable={p.id !== 'free'} testID={`price-${p.id}`} /></View>
            <View style={{ flexBasis: 90 }}><Field label="Days" value={String(val(p, 'days', String(p.duration_days)))} onChangeText={(t) => set(p, 'days', t)} keyboardType="number-pad" editable={p.id !== 'free'} /></View>
            <View style={{ flexBasis: 120 }}><Field label="Interests a day" value={String(val(p, 'limit', String(p.daily_interest_limit)))} onChangeText={(t) => set(p, 'limit', t)} keyboardType="number-pad" /></View>
            <View style={{ justifyContent: 'flex-end', gap: 8, paddingBottom: 6 }}>
              {p.id !== 'free' && <Check on={val(p, 'active', p.is_active) as boolean} onPress={() => set(p, 'active', !(val(p, 'active', p.is_active) as boolean))} label="On sale" />}
              {p.is_addon && <Tag label="add-on service" tone="grey" />}
            </View>
            <View style={{ justifyContent: 'flex-end', paddingBottom: 4 }}>
              <Button title="Save" variant={edit[p.id] ? 'primary' : 'secondary'} disabled={!edit[p.id]} onPress={() => save(p)} testID={`save-plan-${p.id}`} />
            </View>
          </View>
        ))}
      </Panel>
    </>
  );
}

// ---------------------------------------------------------- photo + safety ----
function RulesBox() {
  const [maxPhotos, setMaxPhotos] = useState('6');
  const [alert, setAlert] = useState('15');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  useFocusEffect(useCallback(() => {
    supabase.from('app_settings').select('key,value').in('key', ['photo_rules', 'safety']).then(({ data }) => {
      for (const r of (data ?? []) as { key: string; value: Record<string, number> }[]) {
        if (r.key === 'photo_rules') setMaxPhotos(String(r.value.max_photos ?? 6));
        if (r.key === 'safety') setAlert(String(r.value.number_view_alert ?? 15));
      }
    });
  }, []));
  async function save(key: string, value: object, ok: string) {
    setMsg(null);
    const { error } = await supabase.rpc('admin_save_setting', { p_key: key, p_value: value });
    setMsg(error ? { kind: 'error', text: adminError(error.message, error.hint) } : { kind: 'success', text: ok });
  }
  return (
    <>
      <PageTitle title="Photo and safety rules" />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        <View style={st.planRow}>
          <View style={{ flexBasis: 220, flexGrow: 1 }}>
            <Field label="Photos allowed per profile (1–12)" value={maxPhotos} onChangeText={setMaxPhotos} keyboardType="number-pad" testID="max-photos"
              help="Rejected photos do not count. Profiles that already have more keep them." />
          </View>
          <View style={{ justifyContent: 'flex-end', paddingBottom: 26 }}>
            <Button title="Save" variant="secondary" testID="save-max-photos"
              onPress={() => save('photo_rules', { max_photos: Number(maxPhotos) }, `Members can now add up to ${maxPhotos} photos per profile.`)} />
          </View>
          <View style={{ flexBasis: 220, flexGrow: 1 }}>
            <Field label="Safety alert: numbers opened in one day (2–30)" value={alert} onChangeText={setAlert} keyboardType="number-pad" testID="view-alert"
              help="Members who open this many numbers in a day are listed on the Safety page. Premium members can open up to 30 a day." />
          </View>
          <View style={{ justifyContent: 'flex-end', paddingBottom: 26 }}>
            <Button title="Save" variant="secondary" testID="save-view-alert"
              onPress={() => save('safety', { number_view_alert: Number(alert) }, `Members opening ${alert} or more numbers a day will be listed on the Safety page.`)} />
          </View>
        </View>
      </Panel>
    </>
  );
}

// ------------------------------------------------------------- lists ----
type Lookup = { category: string; value: string; label_en: string; label_ur: string | null; sort_order: number; is_active: boolean };
const CATS: [string, string][] = [['city', 'Cities'], ['caste', 'Castes'], ['sect', 'Sects'], ['mother_tongue', 'Languages'], ['country', 'Countries']];
function ListsBox() {
  const [cat, setCat] = useState('city');
  const [rows, setRows] = useState<Lookup[]>([]);
  const [usage, setUsage] = useState<Record<string, number>>({});
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Lookup | null>(null);
  const [add, setAdd] = useState({ en: '', ur: '', sort: '100' });
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const load = useCallback(async (c = cat) => {
    const [{ data }, u] = await Promise.all([
      supabase.from('lookups').select('category,value,label_en,label_ur,sort_order,is_active').eq('category', c).order('sort_order').order('label_en'),
      supabase.rpc('admin_lookup_usage', { p_category: c }),
    ]);
    setRows((data ?? []) as Lookup[]); setUsage((u.data ?? {}) as Record<string, number>);
  }, [cat]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? rows.filter((r) => r.label_en.toLowerCase().includes(t) || (r.label_ur ?? '').includes(t) || r.value.includes(t)) : rows;
  }, [rows, q]);
  const catLabel = CATS.find(([k]) => k === cat)?.[1].toLowerCase() ?? '';

  async function save(r: { value: string | null; en: string; ur: string; sort: string; active: boolean }) {
    setMsg(null);
    const { data, error } = await supabase.rpc('admin_save_lookup', { p_category: cat, p_value: r.value, p_label_en: r.en, p_label_ur: r.ur || null,
      p_sort: Number(r.sort.replace(/[^0-9]/g, '') || '100'), p_active: r.active });
    if (error) { setMsg({ kind: 'error', text: adminError(error.message, error.hint) }); return false; }
    forgetLookups();
    setMsg({ kind: 'success', text: r.value ? `${r.en} saved.` : `${r.en} added to the ${catLabel} list (code: ${data as string}).` });
    load(); return true;
  }
  return (
    <>
      <PageTitle title="Lists" sub="The choices members and staff pick from. Items are switched off, not deleted, so profiles that use them keep working." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        <Chips label="List">
          {CATS.map(([k, l]) => <Chip key={k} label={l} on={cat === k} onPress={() => { setCat(k); setEdit(null); setQ(''); load(k); }} />)}
        </Chips>
        <View style={st.planRow}>
          <View style={{ flexBasis: 200, flexGrow: 2 }}><Field label={`Add to ${catLabel}: English name`} value={add.en} onChangeText={(t) => setAdd({ ...add, en: t })} maxLength={60} testID="lookup-en" /></View>
          <View style={{ flexBasis: 160, flexGrow: 1 }}><Field label="Urdu name" value={add.ur} onChangeText={(t) => setAdd({ ...add, ur: t })} maxLength={60} /></View>
          <View style={{ flexBasis: 90 }}><Field label="Order" value={add.sort} onChangeText={(t) => setAdd({ ...add, sort: t })} keyboardType="number-pad" help="Lower comes first" /></View>
          <View style={{ justifyContent: 'flex-end', paddingBottom: 26 }}>
            <Button title="Add" disabled={add.en.trim().length < 2} testID="lookup-add"
              onPress={async () => { if (await save({ value: null, en: add.en, ur: add.ur, sort: add.sort, active: true })) setAdd({ en: '', ur: '', sort: '100' }); }} />
          </View>
        </View>
        <Field label="Search this list" value={q} onChangeText={setQ} placeholder="Type a name" testID="lookup-search" />
        <Text style={st.muted}>{shown.length} of {rows.length} · {rows.filter((r) => !r.is_active).length} switched off</Text>
        <View>
          {shown.slice(0, 200).map((r) => edit?.value === r.value ? (
            <View key={r.value} style={[st.planRow, st.item]}>
              <View style={{ flexBasis: 180, flexGrow: 2 }}><Field label="English name" value={edit.label_en} onChangeText={(t) => setEdit({ ...edit, label_en: t })} maxLength={60} /></View>
              <View style={{ flexBasis: 150, flexGrow: 1 }}><Field label="Urdu name" value={edit.label_ur ?? ''} onChangeText={(t) => setEdit({ ...edit, label_ur: t })} maxLength={60} /></View>
              <View style={{ flexBasis: 80 }}><Field label="Order" value={String(edit.sort_order)} onChangeText={(t) => setEdit({ ...edit, sort_order: Number(t.replace(/[^0-9]/g, '') || '0') })} keyboardType="number-pad" /></View>
              <View style={{ justifyContent: 'flex-end', paddingBottom: 8 }}><Check on={edit.is_active} onPress={() => setEdit({ ...edit, is_active: !edit.is_active })} label="Shown" /></View>
              <View style={{ justifyContent: 'flex-end', paddingBottom: 4, flexDirection: 'row', gap: 6 }}>
                <Button title="Save" testID="lookup-save" onPress={async () => { if (await save({ value: edit.value, en: edit.label_en, ur: edit.label_ur ?? '', sort: String(edit.sort_order), active: edit.is_active })) setEdit(null); }} />
                <Button title="Cancel" variant="ghost" onPress={() => setEdit(null)} />
              </View>
            </View>
          ) : (
            <View key={r.value} style={[st.item, { flexDirection: 'row', alignItems: 'center', gap: space(3), flexWrap: 'wrap' }, !r.is_active && { opacity: 0.55 }]}>
              <Text style={{ flex: 1, minWidth: 160, fontSize: 14.5, color: colors.text }}>{r.label_en}{r.label_ur ? `  ·  ${r.label_ur}` : ''}</Text>
              <Text style={st.muted}>{usage[r.value] ?? 0} profile{(usage[r.value] ?? 0) === 1 ? '' : 's'}</Text>
              {!r.is_active && <Tag label="switched off" tone="grey" />}
              <Button title="Edit" variant="ghost" onPress={() => setEdit(r)} testID={`edit-${r.value}`} />
            </View>
          ))}
          {shown.length > 200 && <Text style={st.muted}>Showing the first 200. Search to find others.</Text>}
        </View>
      </Panel>
    </>
  );
}

const st = StyleSheet.create({
  planRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3), alignItems: 'flex-start' },
  item: { borderTopWidth: 1, borderTopColor: '#EFEBE3', paddingVertical: 6 },
  muted: { fontSize: 13, color: colors.muted },
});
