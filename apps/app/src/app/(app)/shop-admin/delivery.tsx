import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { a, Check, Col, Cols, H2, Muted } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { money, type ShopSettings } from '../../../lib/shop';
import { adminShopError, deliveryFor, type Zone } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type ZForm = { id: string | null; name: string; cities: string; fee: string; free: string; cod: string; codAllowed: boolean; perKg: string;
  daysEn: string; daysUr: string; active: boolean };
const blank: ZForm = { id: null, name: '', cities: '', fee: '', free: '', cod: '', codAllowed: true, perKg: '', daysEn: '', daysUr: '', active: true };
const num = (s: string) => s.replace(/[^\d]/g, '');
const optNum = (s: string) => (s.trim() === '' ? null : Number(s));
type Defaults = { fee: string; free: string; cod: string; perKg: string };

export default function Delivery() {
  const [s, setS] = useState<ShopSettings | null>(null);
  const [d, setD] = useState<Defaults>({ fee: '', free: '', cod: '', perKg: '' });
  const [zones, setZones] = useState<Zone[]>([]);
  const [f, setF] = useState<ZForm>(blank);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [tCity, setTCity] = useState('');
  const [tSub, setTSub] = useState('3000');
  const [tKg, setTKg] = useState('1');

  const load = useCallback(async () => {
    const [a1, b1] = await Promise.all([
      supabase.from('shop_settings').select('*').maybeSingle(),
      supabase.from('shop_delivery_zones').select('*').order('sort').order('created_at'),
    ]);
    if (b1.error) { setMsg({ kind: 'error', text: adminShopError(b1.error.message) }); return; }
    const st = a1.data as ShopSettings | null;
    setS(st);
    if (st) setD({ fee: String(st.shipping_fee_pkr ?? 0), free: st.free_shipping_over_pkr ? String(st.free_shipping_over_pkr) : '',
      cod: String(st.cod_fee_pkr ?? 0), perKg: String(st.per_kg_pkr ?? 0) });
    setZones((b1.data ?? []) as Zone[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function saveDefaults() {
    if (busy) return;
    setBusy(true);
    const { error } = await supabase.from('shop_settings').update({
      shipping_fee_pkr: Number(d.fee) || 0, free_shipping_over_pkr: d.free ? Number(d.free) : null,
      cod_fee_pkr: Number(d.cod) || 0, per_kg_pkr: Number(d.perKg) || 0, updated_at: new Date().toISOString(),
    }).eq('id', true);
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
    setMsg({ kind: 'success', text: 'Delivery charges saved.' }); load();
  }

  const set = <K extends keyof ZForm>(k: K) => (v: ZForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const edit = (z: Zone) => setF({ id: z.id, name: z.name, cities: z.cities.join(', '), fee: String(z.fee_pkr), free: z.free_over_pkr ? String(z.free_over_pkr) : '',
    cod: z.cod_fee_pkr == null ? '' : String(z.cod_fee_pkr), codAllowed: z.cod_allowed, perKg: z.per_kg_pkr == null ? '' : String(z.per_kg_pkr),
    daysEn: z.days_en ?? '', daysUr: z.days_ur ?? '', active: z.is_active });

  async function saveZone() {
    if (busy) return;
    setMsg(null);
    const seen = new Set<string>();
    const cities = f.cities.split(/[,\n،]/).map((c) => c.trim().replace(/\s+/g, ' ')).filter((c) => {
      const k = c.toLowerCase(); if (!c || seen.has(k)) return false; seen.add(k); return true;
    });
    if (f.name.trim().length < 2) { setMsg({ kind: 'error', text: 'Give the area a name, for example "Lahore" or "Far areas".' }); return; }
    if (cities.length === 0) { setMsg({ kind: 'error', text: 'Write at least one city, separated by commas.' }); return; }
    if (f.fee === '') { setMsg({ kind: 'error', text: 'Write the delivery charge for this area (0 for free).' }); return; }
    const row = { name: f.name.trim(), cities, fee_pkr: Number(f.fee), free_over_pkr: f.free ? Number(f.free) : null,
      cod_fee_pkr: optNum(f.cod), cod_allowed: f.codAllowed, per_kg_pkr: optNum(f.perKg),
      days_en: f.daysEn.trim() || null, days_ur: f.daysUr.trim() || null, is_active: f.active };
    setBusy(true);
    const { error } = f.id ? await supabase.from('shop_delivery_zones').update(row).eq('id', f.id)
      : await supabase.from('shop_delivery_zones').insert({ ...row, sort: zones.length + 1 });
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
    setMsg({ kind: 'success', text: `${row.name} saved.` }); setF(blank); load();
  }
  async function removeZone(z: Zone) {
    if (busy) return;
    if (typeof window !== 'undefined' && !window.confirm(`Delete the area "${z.name}"? Its cities will use the normal delivery charge.`)) return;
    setBusy(true);
    const { error } = await supabase.from('shop_delivery_zones').delete().eq('id', z.id);
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
    if (f.id === z.id) setF(blank);
    setMsg({ kind: 'success', text: `${z.name} deleted.` }); load();
  }

  const defaults = { shipping_fee_pkr: Number(d.fee) || 0, free_shipping_over_pkr: d.free ? Number(d.free) : null, cod_fee_pkr: Number(d.cod) || 0, per_kg_pkr: Number(d.perKg) || 0 };
  const tried = tCity.trim() ? deliveryFor(zones, defaults, tCity, Number(tSub) || 0, Math.round((Number(tKg) || 0) * 1000)) : null;

  return (
    <>
      <PageTitle title="Delivery charges" sub="What customers pay for delivery, by city and parcel weight. The checkout works it out by itself." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      {s && (
        <Panel>
          <H2>Normal charges (all other cities)</H2>
          <Cols>
            <Col><Field label="Delivery charge (Rs)" required value={d.fee} onChangeText={(v) => setD({ ...d, fee: num(v) })} keyboardType="number-pad" testID="dd-fee" /></Col>
            <Col><Field label="Free delivery over (Rs)" help="Empty = never" value={d.free} onChangeText={(v) => setD({ ...d, free: num(v) })} keyboardType="number-pad" /></Col>
            <Col><Field label="Cash on delivery charge (Rs)" value={d.cod} onChangeText={(v) => setD({ ...d, cod: num(v) })} keyboardType="number-pad" /></Col>
            <Col><Field label="Each extra kg over 1 kg (Rs)" value={d.perKg} onChangeText={(v) => setD({ ...d, perKg: num(v) })} keyboardType="number-pad" testID="dd-kg" /></Col>
          </Cols>
          <Muted>Parcel weight comes from each product's weight. Products without a weight count as nothing.</Muted>
          <View style={{ maxWidth: 240 }}><Button title="Save charges" loading={busy} onPress={saveDefaults} testID="dd-save" /></View>
        </Panel>
      )}

      <Panel>
        <H2>Areas with their own charge ({zones.length})</H2>
        <Muted>A city in an area uses that area's charge. If a city is in two areas, the higher one in this list wins.</Muted>
        {zones.length === 0 ? <Muted>No areas yet. Every city uses the normal charge.</Muted> : zones.map((z) => (
          <View key={z.id} style={[st.zone, f.id === z.id && st.zoneOn, !z.is_active && { opacity: 0.6 }]} testID={`zone-${z.name}`}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '800', color: colors.text }}>{z.name}{z.is_active ? '' : ' (off)'}</Text>
              <Text style={a.muted} numberOfLines={2}>{z.cities.join(', ')}</Text>
              <Text style={{ color: colors.text, fontSize: 13.5 }}>
                {money(z.fee_pkr)}{z.free_over_pkr ? ` · free over ${money(z.free_over_pkr)}` : ''}{z.per_kg_pkr != null ? ` · ${money(z.per_kg_pkr)}/extra kg` : ''}
                {z.cod_allowed ? (z.cod_fee_pkr != null ? ` · COD charge ${money(z.cod_fee_pkr)}` : '') : ' · no cash on delivery'}
                {z.days_en ? ` · ${z.days_en}` : ''}
              </Text>
            </View>
            <View style={{ gap: space(2), alignItems: 'flex-end' }}>
              <Text style={a.link} onPress={() => edit(z)}>Change</Text>
              <Text style={[a.link, { color: colors.danger }]} onPress={() => removeZone(z)}>Delete</Text>
            </View>
          </View>
        ))}
      </Panel>

      <Panel>
        <H2>{f.id ? `Change area: ${f.name}` : 'New area'}</H2>
        <Cols>
          <Col><Field label="Area name" required value={f.name} onChangeText={set('name')} placeholder="Lahore" maxLength={60} testID="z-name" /></Col>
          <Col grow={3}><Field label="Cities (separate with commas)" required value={f.cities} onChangeText={set('cities')} placeholder="Lahore, Kasur, Sheikhupura" multiline testID="z-cities" /></Col>
        </Cols>
        <Cols>
          <Col><Field label="Delivery charge (Rs)" required value={f.fee} onChangeText={(v) => set('fee')(num(v))} keyboardType="number-pad" testID="z-fee" /></Col>
          <Col><Field label="Free delivery over (Rs)" help="Empty = never" value={f.free} onChangeText={(v) => set('free')(num(v))} keyboardType="number-pad" /></Col>
          <Col><Field label="Each extra kg (Rs)" help="Empty = normal" value={f.perKg} onChangeText={(v) => set('perKg')(num(v))} keyboardType="number-pad" /></Col>
          <Col><Field label="COD charge (Rs)" help="Empty = normal" value={f.cod} onChangeText={(v) => set('cod')(num(v))} keyboardType="number-pad" /></Col>
        </Cols>
        <Cols>
          <Col><Field label="Delivery time (English)" value={f.daysEn} onChangeText={set('daysEn')} placeholder="2–3 days" maxLength={60} /></Col>
          <Col><Field label="Delivery time (Urdu)" value={f.daysUr} onChangeText={set('daysUr')} placeholder="2 سے 3 دن" maxLength={60} /></Col>
        </Cols>
        <Check on={f.codAllowed} onPress={() => set('codAllowed')(!f.codAllowed)} label="Cash on delivery available here" testID="z-cod" />
        <Check on={f.active} onPress={() => set('active')(!f.active)} label="Area is in use" />
        <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
          <View style={{ minWidth: 180 }}><Button title={f.id ? 'Save area' : 'Add area'} loading={busy} onPress={saveZone} testID="z-save" /></View>
          {f.id && <View style={{ minWidth: 140 }}><Button variant="secondary" title="New area instead" onPress={() => setF(blank)} /></View>}
        </Row>
      </Panel>

      <Panel>
        <H2>Try it</H2>
        <Cols>
          <Col><Field label="City" value={tCity} onChangeText={setTCity} placeholder="Multan" testID="t-city" /></Col>
          <Col><Field label="Items total (Rs)" value={tSub} onChangeText={(v) => setTSub(num(v))} keyboardType="number-pad" /></Col>
          <Col><Field label="Parcel weight (kg)" value={tKg} onChangeText={(v) => setTKg(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" testID="t-kg" /></Col>
        </Cols>
        {tried && (
          <Text style={st.result} testID="t-result">
            {tried.zone ? `Area: ${tried.zone}. ` : 'Normal charges. '}
            Delivery {tried.fee === 0 ? 'FREE' : money(tried.fee)}
            {tried.cod_allowed ? (tried.cod_fee ? ` + ${money(tried.cod_fee)} for cash on delivery` : '') : ' · cash on delivery NOT available'}
          </Text>
        )}
      </Panel>
    </>
  );
}

const st = StyleSheet.create({
  zone: { flexDirection: 'row', gap: space(3), padding: space(3), borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  zoneOn: { borderColor: colors.primary, borderWidth: 2 },
  result: { fontSize: 15, fontWeight: '700', color: colors.primary, backgroundColor: colors.infoBg, padding: space(3), borderRadius: radius.md },
});
