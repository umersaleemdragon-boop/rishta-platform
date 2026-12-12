import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { a, Check, Chip, Chips, Col, Cols, H2, Muted } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { money, type ShopCategory } from '../../../lib/shop';
import { adminShopError, dayEndExclusive, dayStart, isDate, pkDate, toDay } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Code = {
  id: string; code: string; kind: 'percent' | 'fixed' | 'free_shipping'; value: number; max_discount_pkr: number | null; min_order_pkr: number;
  starts_at: string | null; ends_at: string | null; max_uses: number | null; once_per_phone: boolean; is_active: boolean; note: string | null;
  uses: number; given_pkr: number; sales_pkr: number;
};
type Form = { id: string | null; code: string; kind: Code['kind']; value: string; max: string; min: string; from: string; to: string;
  uses: string; once: boolean; active: boolean; note: string };
type OnSale = { id: string; name_en: string; sale_percent: number; sale_starts_at: string | null; sale_ends_at: string | null; category_id: string | null };
const blank: Form = { id: null, code: '', kind: 'percent', value: '', max: '', min: '', from: '', to: '', uses: '', once: true, active: true, note: '' };
const num = (s: string) => s.replace(/[^\d]/g, '');
const KIND_EN = { percent: '% off', fixed: 'Rs off', free_shipping: 'Free delivery' } as const;

export const describeCode = (c: Pick<Code, 'kind' | 'value' | 'max_discount_pkr' | 'min_order_pkr'>) =>
  (c.kind === 'percent' ? `${c.value}% off${c.max_discount_pkr ? ` (up to ${money(c.max_discount_pkr)})` : ''}`
    : c.kind === 'fixed' ? `${money(c.value)} off` : 'Free delivery')
  + (c.min_order_pkr ? ` · orders of ${money(c.min_order_pkr)}+` : '');

export default function Discounts() {
  const [codes, setCodes] = useState<Code[]>([]);
  const [f, setF] = useState<Form>(blank);
  const [sales, setSales] = useState<OnSale[]>([]);
  const [cats, setCats] = useState<ShopCategory[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  // timed sale form
  const [sCat, setSCat] = useState<string>('all');
  const [sPct, setSPct] = useState('');
  const [sFrom, setSFrom] = useState('');
  const [sTo, setSTo] = useState('');

  const load = useCallback(async () => {
    const [c, s, k] = await Promise.all([
      supabase.rpc('shop_admin_discounts'),
      supabase.from('shop_products').select('id,name_en,sale_percent,sale_starts_at,sale_ends_at,category_id').not('sale_percent', 'is', null).order('name_en').limit(500),
      supabase.from('shop_categories').select('*').order('sort'),
    ]);
    if (c.error) { setMsg({ kind: 'error', text: adminShopError(c.error.message) }); return; }
    setCodes((c.data ?? []) as Code[]); setSales((s.data ?? []) as OnSale[]); setCats((k.data ?? []) as ShopCategory[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const edit = (c: Code) => setF({ id: c.id, code: c.code, kind: c.kind, value: c.kind === 'free_shipping' ? '' : String(c.value),
    max: c.max_discount_pkr ? String(c.max_discount_pkr) : '', min: c.min_order_pkr ? String(c.min_order_pkr) : '',
    from: toDay(c.starts_at), to: toDay(c.ends_at, true), uses: c.max_uses ? String(c.max_uses) : '', once: c.once_per_phone, active: c.is_active, note: c.note ?? '' });

  async function saveCode() {
    if (busy) return;
    setMsg(null);
    const code = f.code.trim().toUpperCase();
    const value = Number(f.value) || 0;
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) { setMsg({ kind: 'error', text: 'The code must be 3–30 letters or numbers (no spaces), for example EID10.' }); return; }
    if (f.kind === 'percent' && (value < 1 || value > 90)) { setMsg({ kind: 'error', text: 'A % code must be between 1 and 90.' }); return; }
    if (f.kind === 'fixed' && value < 1) { setMsg({ kind: 'error', text: 'Write how many rupees off.' }); return; }
    if ((f.from && !isDate(f.from)) || (f.to && !isDate(f.to)) || (f.from && f.to && f.to < f.from)) {
      setMsg({ kind: 'error', text: 'Write dates like 2026-12-20, and the end on or after the start.' }); return;
    }
    const row = {
      kind: f.kind, value: f.kind === 'free_shipping' ? 0 : value, max_discount_pkr: f.kind === 'percent' && f.max ? Number(f.max) : null,
      min_order_pkr: Number(f.min) || 0, starts_at: f.from ? dayStart(f.from) : null, ends_at: f.to ? dayEndExclusive(f.to) : null,
      max_uses: f.uses ? Number(f.uses) : null, once_per_phone: f.once, is_active: f.active, note: f.note.trim() || null,
    };
    setBusy(true);
    const { error } = f.id ? await supabase.from('shop_discounts').update(row).eq('id', f.id)
      : await supabase.from('shop_discounts').insert({ ...row, code });
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: error.message.includes('duplicate') ? 'This code already exists.' : adminShopError(error.message) }); return; }
    setMsg({ kind: 'success', text: f.id ? `Code ${code} saved.` : `Code ${code} created. Customers type it at checkout.` });
    setF(blank); load();
  }

  async function startSale() {
    if (busy) return;
    setMsg(null);
    const pct = Number(sPct);
    if (!(pct >= 1 && pct <= 90)) { setMsg({ kind: 'error', text: 'Write the sale as 1 to 90 % off.' }); return; }
    if ((sFrom && !isDate(sFrom)) || (sTo && !isDate(sTo)) || (sFrom && sTo && sTo < sFrom)) {
      setMsg({ kind: 'error', text: 'Write dates like 2026-12-20, and the end on or after the start.' }); return;
    }
    setBusy(true);
    let req = supabase.from('shop_products').update({ sale_percent: pct, sale_starts_at: sFrom ? dayStart(sFrom) : null,
      sale_ends_at: sTo ? dayEndExclusive(sTo) : null, updated_at: new Date().toISOString() });
    req = sCat === 'all' ? req.eq('is_listed', true) : req.eq('category_id', sCat);
    const { error, data } = await req.select('id');
    const count = data?.length ?? 0;
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
    setMsg({ kind: 'success', text: `${pct}% off set on ${count ?? 0} product(s).` });
    setSPct(''); setSFrom(''); setSTo(''); load();
  }
  async function endSale(ids: string[]) {
    if (busy || ids.length === 0) return;
    setBusy(true);
    const { error } = await supabase.from('shop_products').update({ sale_percent: null, sale_starts_at: null, sale_ends_at: null, updated_at: new Date().toISOString() }).in('id', ids);
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
    setMsg({ kind: 'success', text: `Sale removed from ${ids.length} product(s).` }); load();
  }

  const now = Date.now();
  const saleState = (s: OnSale) => (s.sale_starts_at && Date.parse(s.sale_starts_at) > now ? `starts ${toDay(s.sale_starts_at)}`
    : s.sale_ends_at && Date.parse(s.sale_ends_at) <= now ? 'ended' : s.sale_ends_at ? `until ${toDay(s.sale_ends_at, true)}` : 'on now');
  const codeState = (c: Code) => (!c.is_active ? 'Off' : c.starts_at && Date.parse(c.starts_at) > now ? `Starts ${toDay(c.starts_at)}`
    : c.ends_at && Date.parse(c.ends_at) <= now ? 'Expired' : c.max_uses && c.uses >= c.max_uses ? 'Used up' : 'Active');

  return (
    <>
      <PageTitle title="Discounts & sales" sub="Discount codes customers type at checkout, and timed sales that lower prices in the shop." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        <H2>Discount codes</H2>
        {codes.length === 0 ? <Muted>No codes yet.</Muted> : codes.map((c) => (
          <Pressable key={c.id} onPress={() => edit(c)} style={[st.row, f.id === c.id && st.rowOn]} accessibilityRole="button" testID={`code-${c.code}`}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={st.code}>{c.code} <Text style={[st.badge, codeState(c) === 'Active' ? st.ok : st.off]}> {codeState(c)} </Text></Text>
              <Text style={a.muted}>{describeCode(c)}{c.ends_at ? ` · until ${toDay(c.ends_at, true)}` : ''}{c.max_uses ? ` · ${c.max_uses} uses max` : ''}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ fontWeight: '800', color: colors.text }}>{c.uses} use(s)</Text>
              <Text style={a.muted}>{money(c.given_pkr)} given · {money(c.sales_pkr)} sales</Text>
            </View>
          </Pressable>
        ))}
      </Panel>
      <Panel>
        <H2>{f.id ? `Change code ${f.code}` : 'New discount code'}</H2>
        <Cols>
          <Col><Field label="Code" required value={f.code} onChangeText={(v) => set('code')(v.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
            editable={!f.id} autoCapitalize="characters" placeholder="EID10" testID="d-code" /></Col>
          <Col><Chips label="Type">
            {(['percent', 'fixed', 'free_shipping'] as const).map((k) => <Chip key={k} label={KIND_EN[k]} on={f.kind === k} onPress={() => set('kind')(k)} testID={`d-kind-${k}`} />)}
          </Chips></Col>
        </Cols>
        {f.kind !== 'free_shipping' && (
          <Cols>
            <Col><Field label={f.kind === 'percent' ? '% off' : 'Rupees off'} required value={f.value} onChangeText={(v) => set('value')(num(v))} keyboardType="number-pad" testID="d-value" /></Col>
            {f.kind === 'percent' && <Col><Field label="Most discount (Rs)" help="Empty = no limit" value={f.max} onChangeText={(v) => set('max')(num(v))} keyboardType="number-pad" /></Col>}
          </Cols>
        )}
        <Cols>
          <Col><Field label="Smallest order (Rs)" value={f.min} onChangeText={(v) => set('min')(num(v))} keyboardType="number-pad" testID="d-min" /></Col>
          <Col><Field label="Starts (YYYY-MM-DD)" help="Empty = now" value={f.from} onChangeText={set('from')} placeholder={pkDate()} /></Col>
          <Col><Field label="Ends on (YYYY-MM-DD)" help="Empty = no end" value={f.to} onChangeText={set('to')} testID="d-to" /></Col>
          <Col><Field label="Total uses allowed" help="Empty = no limit" value={f.uses} onChangeText={(v) => set('uses')(num(v))} keyboardType="number-pad" /></Col>
        </Cols>
        <Check on={f.once} onPress={() => set('once')(!f.once)} label="Once per mobile number" />
        <Check on={f.active} onPress={() => set('active')(!f.active)} label="Code is switched on" />
        <Field label="Note (only staff see this)" value={f.note} onChangeText={set('note')} maxLength={300} />
        <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
          <View style={{ minWidth: 180 }}><Button title={f.id ? 'Save code' : 'Create code'} loading={busy} onPress={saveCode} testID="d-save" /></View>
          {f.id && <View style={{ minWidth: 140 }}><Button variant="secondary" title="New code instead" onPress={() => setF(blank)} /></View>}
        </Row>
      </Panel>

      <Panel>
        <H2>Timed sale</H2>
        <Muted>Lower prices by a percentage for a whole category or the whole shop. Customers see the old price crossed out.</Muted>
        <Chips label="Products">
          <Chip label="Whole shop" on={sCat === 'all'} onPress={() => setSCat('all')} testID="s-cat-all" />
          {cats.map((c) => <Chip key={c.id} label={c.name_en} on={sCat === c.id} onPress={() => setSCat(c.id)} testID={`s-cat-${c.slug}`} />)}
        </Chips>
        <Cols>
          <Col><Field label="% off" required value={sPct} onChangeText={(v) => setSPct(num(v))} keyboardType="number-pad" testID="s-pct" /></Col>
          <Col><Field label="Starts (YYYY-MM-DD)" help="Empty = now" value={sFrom} onChangeText={setSFrom} /></Col>
          <Col><Field label="Ends on (YYYY-MM-DD)" help="Empty = until you end it" value={sTo} onChangeText={setSTo} testID="s-to" /></Col>
        </Cols>
        <View style={{ maxWidth: 260 }}><Button title="Start sale" loading={busy} onPress={startSale} testID="s-save" /></View>
        <H2>Products with a sale ({sales.length})</H2>
        {sales.length === 0 ? <Muted>No sales.</Muted> : (
          <>
            {sales.map((s) => (
              <View key={s.id} style={st.saleRow}>
                <Text style={{ flex: 1, color: colors.text }}>{s.name_en}</Text>
                <Text style={{ fontWeight: '800', color: colors.danger }}>{s.sale_percent}% off</Text>
                <Text style={[a.muted, { width: 130, textAlign: 'right' }]}>{saleState(s)}</Text>
                <Text style={a.link} onPress={() => endSale([s.id])}>End</Text>
              </View>
            ))}
            <View style={{ maxWidth: 220 }}><Button variant="secondary" title="End all sales" onPress={() => endSale(sales.map((s) => s.id))} testID="s-end-all" /></View>
          </>
        )}
      </Panel>
    </>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3), borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  rowOn: { borderColor: colors.primary, borderWidth: 2 },
  code: { fontWeight: '800', fontSize: 16, color: colors.text, letterSpacing: 0.5 },
  badge: { fontSize: 12, fontWeight: '700', borderRadius: 6, overflow: 'hidden' },
  ok: { backgroundColor: '#E3F4EA', color: colors.success },
  off: { backgroundColor: '#EEE', color: colors.muted },
  saleRow: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(2), borderBottomWidth: 1, borderBottomColor: colors.border },
});
