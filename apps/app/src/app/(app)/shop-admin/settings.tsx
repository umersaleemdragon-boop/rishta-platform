import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Banner, Button, Field } from '../../../components/ui';
import { PAYMENT_METHODS, slugify, type ShopCategory, type ShopSettings } from '../../../lib/shop';
import { useShopRole, type Template } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, space } from '../../../lib/theme';

type Courier = { code: string; name: string; tracking_url: string | null; is_active: boolean; sort: number };

export default function ShopSettingsPage() {
  const owner = useShopRole() === 'owner';
  const [s, setS] = useState<ShopSettings | null>(null);
  const [tpls, setTpls] = useState<Template[]>([]);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [cats, setCats] = useState<ShopCategory[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [newCat, setNewCat] = useState({ en: '', ur: '' });
  const [newCourier, setNewCourier] = useState('');

  const load = useCallback(async () => {
    const [a, b, c, d] = await Promise.all([
      supabase.from('shop_settings').select('*').maybeSingle(),
      supabase.from('shop_couriers').select('*').order('sort'),
      supabase.from('shop_categories').select('*').order('sort'),
      supabase.from('shop_message_templates').select('code,title,body_en,body_ur,sort').order('sort'),
    ]);
    setS(a.data as ShopSettings); setCouriers((b.data ?? []) as Courier[]); setCats((c.data ?? []) as ShopCategory[]);
    setTpls((d.data ?? []) as Template[]);
  }, []);
  useEffect(() => { load(); }, [load]);
  const ok = (text: string) => { setMsg({ kind: 'success', text }); load(); };
  const fail = (text: string) => setMsg({ kind: 'error', text });

  async function saveSettings() {
    if (!s) return;
    const { error } = await supabase.from('shop_settings').update({
      is_open: s.is_open, shipping_fee_pkr: Number(s.shipping_fee_pkr) || 0,
      free_shipping_over_pkr: s.free_shipping_over_pkr ? Number(s.free_shipping_over_pkr) : null,
      cod_enabled: s.cod_enabled, cod_fee_pkr: Number(s.cod_fee_pkr) || 0, whatsapp: s.whatsapp?.trim() || null,
      notice_en: s.notice_en?.trim() || null, notice_ur: s.notice_ur?.trim() || null, low_stock_at: Number(s.low_stock_at) || 0,
      business_name: s.business_name?.trim() || 'Zaujyn Shop', business_phone: s.business_phone?.trim() || null,
      business_address: s.business_address?.trim() || null, invoice_note: s.invoice_note?.trim() || null,
      updated_at: new Date().toISOString(),
    }).eq('id', true);
    if (error) fail(error.message.includes('check') ? 'Check the numbers and the WhatsApp number.' : error.message); else ok('Shop settings saved.');
  }
  async function saveTpl(t: Template) {
    if (t.title.trim().length < 2 || t.body_en.trim().length < 2) { fail('Write a title and the English message.'); return; }
    const { error } = await supabase.from('shop_message_templates')
      .update({ title: t.title.trim(), body_en: t.body_en.trim(), body_ur: t.body_ur?.trim() || null, updated_at: new Date().toISOString() }).eq('code', t.code);
    if (error) fail(error.message); else ok(`“${t.title}” saved.`);
  }
  async function saveCourier(c: Courier) {
    const url = c.tracking_url?.trim() || null;
    if (url && !/^https:\/\/\S+\{n\}/.test(url)) { fail('Tracking link must start with https:// and contain {n} where the tracking number goes.'); return; }
    const { error } = await supabase.from('shop_couriers').update({ name: c.name.trim(), tracking_url: url, is_active: c.is_active }).eq('code', c.code);
    if (error) fail(error.message); else ok(`${c.name} saved.`);
  }
  async function addCourier() {
    const name = newCourier.trim();
    if (name.length < 2) return;
    const { error } = await supabase.from('shop_couriers').insert({ code: slugify(name).replace(/-/g, '_').slice(0, 30), name, sort: couriers.length + 1 });
    if (error) fail(error.message); else { setNewCourier(''); ok(`${name} added.`); }
  }
  async function saveCat(c: ShopCategory) {
    const { error } = await supabase.from('shop_categories').update({ name_en: c.name_en.trim(), name_ur: c.name_ur?.trim() || null, is_active: c.is_active }).eq('id', c.id);
    if (error) fail(error.message); else ok(`${c.name_en} saved.`);
  }
  async function addCat() {
    if (newCat.en.trim().length < 2) return;
    const { error } = await supabase.from('shop_categories').insert({ slug: slugify(newCat.en), name_en: newCat.en.trim(), name_ur: newCat.ur.trim() || null, sort: cats.length + 1 });
    if (error) fail(error.message.includes('duplicate') ? 'This category already exists.' : error.message); else { setNewCat({ en: '', ur: '' }); ok('Category added.'); }
  }

  if (!s) return <PageTitle title="Shop settings" />;
  const upd = <K extends keyof ShopSettings>(k: K, v: ShopSettings[K]) => setS({ ...s, [k]: v });
  const templates = (
    <Panel>
      <Text style={styles.h2}>WhatsApp messages</Text>
      <Text style={styles.muted}>Ready messages for the order page. These words are filled in for each order: {'{name} {order_no} {total} {items} {courier} {tracking} {tracking_url}'}</Text>
      {tpls.map((t, i) => (
        <View key={t.code} style={styles.rowBox}>
          <Field label="Button name" value={t.title} onChangeText={(v) => setTpls(tpls.map((x, j) => (j === i ? { ...x, title: v } : x)))} />
          <Field label="Message (English)" multiline value={t.body_en} onChangeText={(v) => setTpls(tpls.map((x, j) => (j === i ? { ...x, body_en: v } : x)))} />
          <Field label="Message (Urdu)" multiline value={t.body_ur ?? ''} onChangeText={(v) => setTpls(tpls.map((x, j) => (j === i ? { ...x, body_ur: v } : x)))} />
          <View style={{ alignItems: 'flex-end' }}><Button variant="secondary" title="Save message" onPress={() => saveTpl(tpls[i])} /></View>
        </View>
      ))}
    </Panel>
  );
  if (!owner) {
    return (<><PageTitle title="Shop settings" />{msg && <Banner kind={msg.kind}>{msg.text}</Banner>}{templates}</>);
  }
  return (
    <>
      <PageTitle title="Shop settings" />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        <Text style={styles.h2}>Invoice details</Text>
        <Text style={styles.muted}>Printed on invoices and packing slips.</Text>
        <View style={styles.two}>
          <View style={styles.col}><Field label="Shop name" value={s.business_name ?? ''} onChangeText={(t) => upd('business_name', t)} /></View>
          <View style={styles.col}><Field label="Shop phone" value={s.business_phone ?? ''} onChangeText={(t) => upd('business_phone', t)} keyboardType="phone-pad" /></View>
        </View>
        <Field label="Shop address" value={s.business_address ?? ''} onChangeText={(t) => upd('business_address', t)} />
        <Field label="Note at the bottom of the invoice" help="For example your return policy" multiline value={s.invoice_note ?? ''} onChangeText={(t) => upd('invoice_note', t)} />
        <Button title="Save shop settings" onPress={saveSettings} />
      </Panel>
      <Panel>
        <Text style={styles.h2}>Orders and delivery</Text>
        <Toggle label="Shop is taking orders" value={s.is_open} onChange={(v) => upd('is_open', v)} />
        <View style={styles.two}>
          <View style={styles.col}><Field label="Delivery charge (Rs)" value={String(s.shipping_fee_pkr ?? '')} onChangeText={(t) => upd('shipping_fee_pkr', Number(t.replace(/\D/g, '')) as never)} keyboardType="number-pad" /></View>
          <View style={styles.col}><Field label="Free delivery over (Rs)" help="Leave empty for never" value={s.free_shipping_over_pkr ? String(s.free_shipping_over_pkr) : ''} onChangeText={(t) => upd('free_shipping_over_pkr', (t.replace(/\D/g, '') ? Number(t.replace(/\D/g, '')) : null) as never)} keyboardType="number-pad" /></View>
          <View style={styles.col}><Field label="Low stock warning at" value={String(s.low_stock_at)} onChangeText={(t) => upd('low_stock_at', Number(t.replace(/\D/g, '')) as never)} keyboardType="number-pad" /></View>
        </View>
        <Field label="Shop WhatsApp number" value={s.whatsapp ?? ''} onChangeText={(t) => upd('whatsapp', t)} keyboardType="phone-pad" />
        <Field label="Notice at the top of the shop (English)" help="For example: Eid orders close on 5 April" value={s.notice_en ?? ''} onChangeText={(t) => upd('notice_en', t)} />
        <Field label="Notice (Urdu)" value={s.notice_ur ?? ''} onChangeText={(t) => upd('notice_ur', t)} />
      </Panel>
      <Panel>
        <Text style={styles.h2}>Payment methods</Text>
        <Toggle label="Cash on delivery" value={s.cod_enabled} onChange={(v) => upd('cod_enabled', v)} />
        <Field label="Extra charge for cash on delivery (Rs)" value={String(s.cod_fee_pkr ?? 0)} onChangeText={(t) => upd('cod_fee_pkr', Number(t.replace(/\D/g, '')) as never)} keyboardType="number-pad" />
        {PAYMENT_METHODS.filter((m) => m.code !== 'cod').map((m) => (
          <View key={m.code} style={styles.method}>
            <Text style={{ flex: 1, fontWeight: '600', color: colors.text }}>{m.en}</Text>
            <Text style={styles.soon}>{s[m.flag] ? 'On' : 'Coming soon'}</Text>
          </View>
        ))}
        <Text style={styles.muted}>Online payments are switched on by the developer after a payment company account is approved and connected securely. Customers see them greyed out until then.</Text>
        <Button title="Save shop settings" onPress={saveSettings} testID="settings-save" />
      </Panel>
      <Panel>
        <Text style={styles.h2}>Couriers</Text>
        <Text style={styles.muted}>Tracking link: copy the courier's tracking page address and put {'{n}'} where the tracking number goes. Customers then get a “Track parcel” button.</Text>
        {couriers.map((c, i) => (
          <View key={c.code} style={styles.rowBox}>
            <View style={styles.two}>
              <View style={styles.col}><Field label="Name" value={c.name} onChangeText={(t) => setCouriers(couriers.map((x, j) => (j === i ? { ...x, name: t } : x)))} /></View>
              <View style={[styles.col, { flexGrow: 3 }]}><Field label="Tracking link" placeholder="https://…{n}" autoCapitalize="none" value={c.tracking_url ?? ''} onChangeText={(t) => setCouriers(couriers.map((x, j) => (j === i ? { ...x, tracking_url: t } : x)))} /></View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
              <Toggle label="In use" value={c.is_active} onChange={(v) => setCouriers(couriers.map((x, j) => (j === i ? { ...x, is_active: v } : x)))} />
              <View style={{ flex: 1 }} />
              <Button variant="secondary" title="Save" onPress={() => saveCourier(couriers[i])} />
            </View>
          </View>
        ))}
        <View style={styles.two}>
          <View style={[styles.col, { flexGrow: 3 }]}><Field label="Add a courier" value={newCourier} onChangeText={setNewCourier} /></View>
          <View style={[styles.col, { justifyContent: 'flex-end' }]}><Button variant="secondary" title="Add" onPress={addCourier} /></View>
        </View>
      </Panel>
      <Panel>
        <Text style={styles.h2}>Categories</Text>
        {cats.map((c, i) => (
          <View key={c.id} style={styles.rowBox}>
            <View style={styles.two}>
              <View style={styles.col}><Field label="English" value={c.name_en} onChangeText={(t) => setCats(cats.map((x, j) => (j === i ? { ...x, name_en: t } : x)))} /></View>
              <View style={styles.col}><Field label="Urdu" value={c.name_ur ?? ''} onChangeText={(t) => setCats(cats.map((x, j) => (j === i ? { ...x, name_ur: t } : x)))} /></View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
              <Toggle label="Shown in shop" value={c.is_active} onChange={(v) => setCats(cats.map((x, j) => (j === i ? { ...x, is_active: v } : x)))} />
              <View style={{ flex: 1 }} />
              <Button variant="secondary" title="Save" onPress={() => saveCat(cats[i])} />
            </View>
          </View>
        ))}
        <View style={styles.two}>
          <View style={styles.col}><Field label="New category (English)" value={newCat.en} onChangeText={(t) => setNewCat({ ...newCat, en: t })} /></View>
          <View style={styles.col}><Field label="Urdu" value={newCat.ur} onChangeText={(t) => setNewCat({ ...newCat, ur: t })} /></View>
          <View style={[styles.col, { justifyContent: 'flex-end' }]}><Button variant="secondary" title="Add category" onPress={addCat} /></View>
        </View>
      </Panel>
      {templates}
    </>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
      <Text style={{ fontSize: 15, color: colors.text, fontWeight: '600' }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  h2: { fontSize: 17, fontWeight: '800', color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  two: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  col: { flexGrow: 1, flexBasis: 180 },
  method: { flexDirection: 'row', alignItems: 'center', paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border, opacity: 0.6 },
  soon: { fontSize: 12, fontWeight: '700', color: colors.muted, backgroundColor: colors.chip, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, overflow: 'hidden' },
  rowBox: { gap: space(2), borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space(3) },
});
