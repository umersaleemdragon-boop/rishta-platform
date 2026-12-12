import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { a, Chip, Chips, Col, Cols, H2, Muted } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { activeVariants, money, PRODUCT_COLUMNS, variantLabel, type ShopProduct } from '../../../lib/shop';
import { adminShopError, isDate, pkDate } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Line = { key: string; product_id: string; variant_id: string | null; qty: string; cost: string };
type Sup = { id: string; name: string; is_active: boolean };
const num = (s: string) => s.replace(/[^\d]/g, '');
const dec = (s: string) => s.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');

// New or changed purchase order. ?id= edits one; ?add=pid:vid:qty,... starts with those products (from the stock page).
export default function PurchaseForm() {
  const params = useLocalSearchParams<{ id?: string; add?: string; supplier?: string }>();
  const editId = params.id ? String(params.id) : null;
  const [products, setProducts] = useState<ShopProduct[]>([]);
  const [costs, setCosts] = useState<Record<string, number>>({});
  const [sups, setSups] = useState<Sup[]>([]);
  const [supplier, setSupplier] = useState<string | null>(params.supplier ? String(params.supplier) : null);
  const [lines, setLines] = useState<Line[]>([]);
  const [status, setStatus] = useState<'draft' | 'ordered'>('ordered');
  const [on, setOn] = useState(pkDate());
  const [expected, setExpected] = useState('');
  const [freight, setFreight] = useState('');
  const [other, setOther] = useState('');
  const [note, setNote] = useState('');
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [poNo, setPoNo] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      supabase.from('shop_products').select(PRODUCT_COLUMNS).order('name_en').limit(1000),
      supabase.from('shop_product_costs').select('product_id,avg_unit_cost'),
      supabase.from('shop_suppliers').select('id,name,is_active').order('name'),
    ]).then(([p, c, s]) => {
      const ps = (p.data ?? []) as unknown as ShopProduct[];
      const cs = Object.fromEntries(((c.data ?? []) as { product_id: string; avg_unit_cost: number }[]).map((x) => [x.product_id, Number(x.avg_unit_cost)]));
      setProducts(ps); setCosts(cs); setSups((s.data ?? []) as Sup[]);
      if (!editId && params.add) {
        const ids = new Set(ps.map((x) => x.id));
        setLines(String(params.add).split(',').map((t, i) => {
          const [pid, vid, q] = t.split(':');
          return { key: `a${i}`, product_id: pid, variant_id: vid || null, qty: num(q ?? '') || '1', cost: cs[pid] ? String(Math.round(cs[pid])) : '' };
        }).filter((l) => ids.has(l.product_id)));
      }
    });
  }, [editId, params.add]);

  useEffect(() => {
    if (!editId) return;
    Promise.all([
      supabase.from('shop_purchase_orders').select('*').eq('id', editId).maybeSingle(),
      supabase.from('shop_po_items').select('id,product_id,variant_id,qty,unit_cost').eq('po_id', editId),
    ]).then(([p, i]) => {
      const po = p.data as { po_no: string; supplier_id: string; status: string; ordered_on: string; expected_on: string | null; freight_pkr: number; other_pkr: number; note: string | null } | null;
      if (!po) return;
      setPoNo(po.po_no); setSupplier(po.supplier_id); setStatus(po.status === 'draft' ? 'draft' : 'ordered'); setOn(po.ordered_on);
      setExpected(po.expected_on ?? ''); setFreight(po.freight_pkr ? String(po.freight_pkr) : ''); setOther(po.other_pkr ? String(po.other_pkr) : ''); setNote(po.note ?? '');
      setLines(((i.data ?? []) as { id: string; product_id: string; variant_id: string | null; qty: number; unit_cost: number }[])
        .map((x) => ({ key: x.id, product_id: x.product_id, variant_id: x.variant_id, qty: String(x.qty), cost: String(Number(x.unit_cost)) })));
    });
  }, [editId]);

  const byId = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])), [products]);
  const matches = useMemo(() => {
    const s = find.trim().toLowerCase();
    if (s.length < 2) return [];
    return products.filter((p) => p.name_en.toLowerCase().includes(s) || (p.sku ?? '').toLowerCase().includes(s)).slice(0, 8);
  }, [find, products]);
  const goods = lines.reduce((n, l) => n + (Number(l.qty) || 0) * (Number(l.cost) || 0), 0);
  const extra = (Number(freight) || 0) + (Number(other) || 0);
  const setLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  function add(p: ShopProduct) {
    const vs = activeVariants(p);
    setLines((ls) => [...ls, { key: `${p.id}-${Date.now()}`, product_id: p.id, variant_id: vs.length === 1 ? vs[0].id : null, qty: '1',
      cost: costs[p.id] ? String(Math.round(costs[p.id])) : '' }]);
    setFind('');
  }

  async function save() {
    if (busy) return;
    setMsg(null);
    if (!supplier) { setMsg('Choose the supplier.'); return; }
    if (lines.length === 0) { setMsg('Add at least one product.'); return; }
    const noOpt = lines.find((l) => (byId[l.product_id]?.shop_variants?.length ?? 0) > 0 && !l.variant_id);
    if (noOpt) { setMsg(`Choose the option (size / colour) for ${byId[noOpt.product_id]?.name_en}.`); return; }
    if (lines.some((l) => !(Number(l.qty) > 0) || l.cost === '')) { setMsg('Write the quantity and the buying price for every product.'); return; }
    if (!isDate(on) || (expected && !isDate(expected))) { setMsg('Write dates like 2026-12-20.'); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_admin_save_po', {
      p_id: editId, p_supplier: supplier, p_status: status, p_ordered_on: on, p_expected_on: expected || null,
      p_freight_pkr: Number(freight) || 0, p_other_pkr: Number(other) || 0, p_note: note.trim() || null,
      p_items: lines.map((l) => ({ product_id: l.product_id, variant_id: l.variant_id, qty: Number(l.qty), unit_cost: String(Number(l.cost)) })),
    });
    setBusy(false);
    if (error) { setMsg(adminShopError(error.message, error.hint)); return; }
    const r = data as { id: string; po_no: string };
    router.replace(`/shop-admin/purchases?po=${r.id}` as never);
  }

  const activeSups = sups.filter((s) => s.is_active || s.id === supplier);
  return (
    <>
      <Button variant="ghost" title="← Purchases" onPress={() => router.push('/shop-admin/purchases' as never)} />
      <PageTitle title={poNo ? `Change ${poNo}` : 'New purchase order'} sub="What you are buying from a supplier. Stock goes up only when the goods arrive." />
      {msg && <Banner kind="error">{msg}</Banner>}
      <Panel>
        <H2>Supplier</H2>
        {activeSups.length === 0 ? (
          <Muted>No suppliers yet. <Text style={a.link} onPress={() => router.push('/shop-admin/purchases?tab=suppliers' as never)}>Add a supplier first.</Text></Muted>
        ) : (
          <Chips>{activeSups.map((s) => <Chip key={s.id} label={s.name} on={supplier === s.id} onPress={() => setSupplier(s.id)} testID={`po-sup-${s.name}`} />)}</Chips>
        )}
        <Chips label="Status">
          <Chip label="Ordered" on={status === 'ordered'} onPress={() => setStatus('ordered')} />
          <Chip label="Draft (not sent yet)" on={status === 'draft'} onPress={() => setStatus('draft')} />
        </Chips>
        <Cols>
          <Col><Field label="Order date" required value={on} onChangeText={setOn} /></Col>
          <Col><Field label="Expected arrival" value={expected} onChangeText={setExpected} placeholder="YYYY-MM-DD" /></Col>
        </Cols>
      </Panel>
      <Panel>
        <H2>Products</H2>
        <Field label="Find a product" placeholder="Type a name or code" value={find} onChangeText={setFind} testID="po-find" />
        {matches.map((p) => (
          <Pressable key={p.id} onPress={() => add(p)} style={st.match} accessibilityRole="button" testID={`po-add-${p.slug}`}>
            <Text style={{ flex: 1, color: colors.text, fontWeight: '600' }}>{p.name_en}{p.sku ? ` · ${p.sku}` : ''}</Text>
            <Text style={a.muted}>stock {p.stock}{costs[p.id] ? ` · cost ${money(Math.round(costs[p.id]))}` : ''}</Text>
          </Pressable>
        ))}
        {lines.length === 0 ? <Muted>No products yet.</Muted> : lines.map((l) => {
          const p = byId[l.product_id];
          const vs = p ? [...(p.shop_variants ?? [])].sort((x, y) => x.sort - y.sort) : [];
          return (
            <View key={l.key} style={st.line}>
              <Row style={{ justifyContent: 'space-between', gap: space(2) }}>
                <Text style={{ fontWeight: '700', color: colors.text, flex: 1 }}>{p?.name_en ?? 'Product'}</Text>
                <Text style={a.link} onPress={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>Remove</Text>
              </Row>
              {vs.length > 0 && (
                <Chips label={[p?.option1_name, p?.option2_name].filter(Boolean).join(' / ') || 'Option'}>
                  {vs.map((x) => <Chip key={x.id} label={`${variantLabel(x)} (${x.stock})`} on={l.variant_id === x.id} onPress={() => setLine(l.key, { variant_id: x.id })} />)}
                </Chips>
              )}
              <Cols>
                <Col><Field label="Quantity" value={l.qty} onChangeText={(t) => setLine(l.key, { qty: num(t) })} keyboardType="number-pad" testID={`po-qty-${p?.slug}`} /></Col>
                <Col><Field label="Buying price each (Rs)" value={l.cost} onChangeText={(t) => setLine(l.key, { cost: dec(t) })} keyboardType="decimal-pad" testID={`po-cost-${p?.slug}`} /></Col>
              </Cols>
              <Text style={a.muted}>Line total {money((Number(l.qty) || 0) * (Number(l.cost) || 0))}</Text>
            </View>
          );
        })}
      </Panel>
      <Panel>
        <H2>Extra costs</H2>
        <Cols>
          <Col><Field label="Freight / transport (Rs)" value={freight} onChangeText={(t) => setFreight(num(t))} keyboardType="number-pad" testID="po-freight" /></Col>
          <Col><Field label="Other costs (Rs)" help="Loading, packing, customs…" value={other} onChangeText={(t) => setOther(num(t))} keyboardType="number-pad" /></Col>
        </Cols>
        <Field label="Note" value={note} onChangeText={setNote} maxLength={500} />
        <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>Goods {money(goods)} + extra {money(extra)} = {money(goods + extra)}</Text>
        <Muted>The extra costs are shared over the products by value, so each piece's true cost (and your profit) is right.</Muted>
        <View style={{ maxWidth: 260 }}><Button title={poNo ? 'Save purchase order' : 'Create purchase order'} loading={busy} onPress={save} testID="po-save" /></View>
      </Panel>
    </>
  );
}

const st = StyleSheet.create({
  match: { flexDirection: 'row', alignItems: 'center', gap: space(2), padding: space(2.5), borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  line: { gap: space(2), padding: space(3), borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
});
