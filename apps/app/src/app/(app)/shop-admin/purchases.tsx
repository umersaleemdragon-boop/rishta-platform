import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { a, Check, Chip, Chips, Col, Cols, H2, Muted, Stat, Stats } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { money } from '../../../lib/shop';
import { adminShopError, isDate, pkDate } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

export type Supplier = { id: string; name: string; phone: string | null; city: string | null; address: string | null; notes: string | null;
  is_active: boolean; bought_pkr: number; paid_pkr: number; owed_pkr: number; open_pos: number };
type Po = { id: string; po_no: string; status: string; ordered_on: string; expected_on: string | null; freight_pkr: number; other_pkr: number;
  note: string | null; supplier_id: string; supplier: string; pieces: number; received: number; total_pkr: number; received_value_pkr: number; paid_pkr: number };
type PoItem = { id: string; product_id: string; variant_id: string | null; qty: number; received_qty: number; unit_cost: number;
  shop_products: { name_en: string } | null; shop_variants: { option1: string; option2: string | null } | null };
type Pay = { id: string; paid_on: string; amount_pkr: number; account: string; reference: string | null; note: string | null; po_id: string | null };

export const PO_STATUS: Record<string, string> = { draft: 'Draft', ordered: 'Ordered', part_received: 'Part arrived', received: 'All arrived', cancelled: 'Cancelled' };
const num = (s: string) => s.replace(/[^\d]/g, '');
const SUP_ACCOUNTS = [{ code: 'bank', label: 'Bank' }, { code: 'cash', label: 'Cash' }, { code: 'easypaisa', label: 'Easypaisa' }, { code: 'jazzcash', label: 'JazzCash' }, { code: 'other', label: 'Other' }];
type SForm = { id: string | null; name: string; phone: string; city: string; address: string; notes: string; active: boolean };
const blankS: SForm = { id: null, name: '', phone: '', city: '', address: '', notes: '', active: true };

export default function Purchases() {
  const params = useLocalSearchParams<{ po?: string; tab?: string }>();
  const [tab, setTab] = useState<'pos' | 'suppliers'>(params.tab === 'suppliers' ? 'suppliers' : 'pos');
  const [pos, setPos] = useState<Po[]>([]);
  const [sups, setSups] = useState<Supplier[]>([]);
  const [openOnly, setOpenOnly] = useState(false);
  const [sel, setSel] = useState<string | null>(params.po ? String(params.po) : null);
  const [items, setItems] = useState<PoItem[]>([]);
  const [got, setGot] = useState<Record<string, string>>({});
  const [sf, setSf] = useState<SForm>(blankS);
  const [pay, setPay] = useState<{ supplier: string | null; po: string | null; amount: string; on: string; account: string; ref: string }>(
    { supplier: null, po: null, amount: '', on: pkDate(), account: 'bank', ref: '' });
  const [pays, setPays] = useState<Pay[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([supabase.rpc('shop_admin_pos', { p_supplier: null, p_open_only: openOnly }), supabase.rpc('shop_admin_suppliers')]);
    if (p.error) { setMsg({ kind: 'error', text: adminShopError(p.error.message) }); return; }
    setPos((p.data ?? []) as Po[]); setSups((s.data ?? []) as Supplier[]);
  }, [openOnly]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const loadItems = useCallback(async (id: string) => {
    const { data } = await supabase.from('shop_po_items').select('id,product_id,variant_id,qty,received_qty,unit_cost,shop_products(name_en),shop_variants(option1,option2)').eq('po_id', id);
    setItems((data ?? []) as unknown as PoItem[]); setGot({});
  }, []);
  useFocusEffect(useCallback(() => { if (sel) loadItems(sel); }, [sel, loadItems]));
  const loadPays = useCallback(async (supplier: string) => {
    const { data } = await supabase.from('shop_supplier_payments').select('id,paid_on,amount_pkr,account,reference,note,po_id').eq('supplier_id', supplier).order('paid_on', { ascending: false }).limit(50);
    setPays((data ?? []) as Pay[]);
  }, []);

  const po = pos.find((x) => x.id === sel) ?? null;
  const ok = (text: string) => { setMsg({ kind: 'success', text }); load(); if (sel) loadItems(sel); };
  const fail = (e: { message: string; hint?: string | null }) => setMsg({ kind: 'error', text: adminShopError(e.message, e.hint) });

  async function receive(all: boolean) {
    if (!po || busy) return;
    const lines = items.map((i) => ({ item_id: i.id, qty: all ? i.qty - i.received_qty : Number(got[i.id] || 0) })).filter((l) => l.qty > 0);
    if (lines.length === 0) { setMsg({ kind: 'error', text: 'Write how many pieces arrived.' }); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_admin_receive_po', { p_po: po.id, p_items: lines, p_note: null });
    setBusy(false);
    if (error) { fail(error); return; }
    const r = data as { status: string; value_pkr: number };
    ok(`${lines.reduce((n, l) => n + l.qty, 0)} piece(s) added to stock. ${PO_STATUS[r.status]}. Value so far ${money(r.value_pkr)}.`);
  }
  async function cancelPo() {
    if (!po || busy) return;
    if (typeof window !== 'undefined' && !window.confirm(`Cancel ${po.po_no}?`)) return;
    setBusy(true);
    const { error } = await supabase.rpc('shop_admin_cancel_po', { p_po: po.id });
    setBusy(false);
    if (error) fail(error); else ok(`${po.po_no} cancelled.`);
  }
  async function savePay() {
    if (busy || !pay.supplier) return;
    if (!(Number(pay.amount) > 0) || !isDate(pay.on)) { setMsg({ kind: 'error', text: 'Write the amount and the date (YYYY-MM-DD).' }); return; }
    setBusy(true);
    const { error } = await supabase.rpc('shop_admin_pay_supplier', { p_supplier: pay.supplier, p_amount_pkr: Number(pay.amount), p_paid_on: pay.on,
      p_account: pay.account, p_po: pay.po, p_reference: pay.ref.trim() || null, p_note: null });
    setBusy(false);
    if (error) { fail(error); return; }
    const sName = sups.find((s) => s.id === pay.supplier)?.name ?? 'Supplier';
    setPay({ ...pay, amount: '', ref: '' }); ok(`${money(Number(pay.amount))} paid to ${sName}.`); loadPays(pay.supplier);
  }
  async function saveSupplier() {
    if (busy) return;
    if (sf.name.trim().length < 2) { setMsg({ kind: 'error', text: 'Write the supplier’s name.' }); return; }
    if (sf.phone && !/^[0-9+ -]{7,20}$/.test(sf.phone.trim())) { setMsg({ kind: 'error', text: 'Check the phone number.' }); return; }
    const row = { name: sf.name.trim(), phone: sf.phone.trim() || null, city: sf.city.trim() || null, address: sf.address.trim() || null,
      notes: sf.notes.trim() || null, is_active: sf.active };
    setBusy(true);
    const { error } = sf.id ? await supabase.from('shop_suppliers').update(row).eq('id', sf.id) : await supabase.from('shop_suppliers').insert(row);
    setBusy(false);
    if (error) { fail(error); return; }
    setSf(blankS); ok(`${row.name} saved.`);
  }

  const owedAll = sups.reduce((n, s) => n + Math.max(0, s.owed_pkr), 0);
  const onOrder = pos.filter((p) => ['ordered', 'part_received'].includes(p.status)).reduce((n, p) => n + p.total_pkr - p.received_value_pkr, 0);
  const paySupplier = sups.find((s) => s.id === pay.supplier) ?? null;
  const payBox = paySupplier && (
    <Panel>
      <H2>Pay {paySupplier.name}</H2>
      <Muted>Owed now: {money(paySupplier.owed_pkr)}{pay.po ? ` · for ${pos.find((p) => p.id === pay.po)?.po_no ?? ''}` : ''}</Muted>
      <Cols>
        <Col><Field label="Amount (Rs)" required value={pay.amount} onChangeText={(v) => setPay({ ...pay, amount: num(v) })} keyboardType="number-pad" testID="pay-amount" /></Col>
        <Col><Field label="Date" required value={pay.on} onChangeText={(v) => setPay({ ...pay, on: v })} /></Col>
        <Col><Field label="Reference" value={pay.ref} onChangeText={(v) => setPay({ ...pay, ref: v })} maxLength={80} /></Col>
      </Cols>
      <Chips label="Paid from">{SUP_ACCOUNTS.map((m) => <Chip key={m.code} label={m.label} on={pay.account === m.code} onPress={() => setPay({ ...pay, account: m.code })} />)}</Chips>
      <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
        <View style={{ minWidth: 180 }}><Button title="Save payment" loading={busy} onPress={savePay} testID="pay-save" /></View>
        <View style={{ minWidth: 120 }}><Button variant="secondary" title="Close" onPress={() => setPay({ ...pay, supplier: null, po: null })} /></View>
      </Row>
      {pays.length > 0 && <><H2>Earlier payments</H2>{pays.map((p) => (
        <Text key={p.id} style={a.muted}>{p.paid_on} · {money(p.amount_pkr)} · {SUP_ACCOUNTS.find((m) => m.code === p.account)?.label ?? p.account}{p.reference ? ` · ${p.reference}` : ''}</Text>))}</>}
    </Panel>
  );

  return (
    <>
      <PageTitle title="Purchases" sub="What you buy from suppliers: orders, arrivals, payments and what you still owe." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Stats>
        <Stat label="You owe suppliers" value={money(owedAll)} tone={owedAll > 0 ? 'bad' : undefined} />
        <Stat label="Still to arrive" value={money(onOrder)} />
        <Stat label="Open purchase orders" value={String(pos.filter((p) => ['draft', 'ordered', 'part_received'].includes(p.status)).length)} />
      </Stats>
      <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
        <Chip label="Purchase orders" on={tab === 'pos'} onPress={() => setTab('pos')} testID="tab-pos" />
        <Chip label="Suppliers" on={tab === 'suppliers'} onPress={() => setTab('suppliers')} testID="tab-suppliers" />
        <View style={{ flex: 1 }} />
        <View style={{ minWidth: 200 }}><Button title="+ New purchase order" onPress={() => router.push('/shop-admin/purchase' as never)} testID="po-new" /></View>
      </Row>
      {payBox}

      {tab === 'pos' && (
        <>
          {po && (
            <Panel>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: space(2) }}>
                <H2>{po.po_no} · {po.supplier}</H2>
                <Text style={a.link} onPress={() => setSel(null)}>Close</Text>
              </Row>
              <Muted>{PO_STATUS[po.status]} · ordered {po.ordered_on}{po.expected_on ? ` · expected ${po.expected_on}` : ''} · freight {money(po.freight_pkr)}{po.other_pkr ? ` · other ${money(po.other_pkr)}` : ''}{po.note ? ` · ${po.note}` : ''}</Muted>
              {items.map((i) => {
                const left = i.qty - i.received_qty;
                return (
                  <View key={i.id} style={st.item}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '700', color: colors.text }}>{i.shop_products?.name_en ?? 'Product'}{i.shop_variants ? ` (${[i.shop_variants.option1, i.shop_variants.option2].filter(Boolean).join(' / ')})` : ''}</Text>
                      <Text style={a.muted}>{i.qty} × {money(Number(i.unit_cost))} · arrived {i.received_qty}{left > 0 ? ` · ${left} to come` : ' ✓'}</Text>
                    </View>
                    {left > 0 && ['draft', 'ordered', 'part_received'].includes(po.status) && (
                      <View style={{ width: 110 }}><Field label="Arrived now" value={got[i.id] ?? ''} onChangeText={(v) => setGot({ ...got, [i.id]: num(v) })} keyboardType="number-pad" testID={`got-${i.id}`} /></View>
                    )}
                  </View>
                );
              })}
              <Text style={{ color: colors.text }}>Total {money(po.total_pkr)} · arrived worth {money(po.received_value_pkr)} · paid {money(po.paid_pkr)}</Text>
              <Muted>Freight and other costs are shared over the products by value, so each piece's cost includes its share.</Muted>
              <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
                {['draft', 'ordered', 'part_received'].includes(po.status) && (
                  <>
                    <View style={{ minWidth: 170 }}><Button title="Add arrived to stock" loading={busy} onPress={() => receive(false)} testID="po-receive" /></View>
                    <View style={{ minWidth: 150 }}><Button variant="secondary" title="Everything arrived" loading={busy} onPress={() => receive(true)} testID="po-receive-all" /></View>
                  </>
                )}
                {po.status !== 'cancelled' && <View style={{ minWidth: 120 }}><Button variant="secondary" title="Pay" onPress={() => { setPay({ ...pay, supplier: po.supplier_id, po: po.id, amount: String(Math.max(0, po.received_value_pkr - po.paid_pkr) || '') }); loadPays(po.supplier_id); }} testID="po-pay" /></View>}
                {['draft', 'ordered'].includes(po.status) && items.every((i) => i.received_qty === 0) && (
                  <>
                    <View style={{ minWidth: 120 }}><Button variant="secondary" title="Change" onPress={() => router.push(`/shop-admin/purchase?id=${po.id}` as never)} /></View>
                    <View style={{ minWidth: 120 }}><Button variant="danger" title="Cancel order" onPress={cancelPo} /></View>
                  </>
                )}
              </Row>
            </Panel>
          )}
          <Panel>
            <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: space(2) }}>
              <H2>Purchase orders</H2>
              <Check on={openOnly} onPress={() => setOpenOnly(!openOnly)} label="Only open ones" />
            </Row>
            {pos.length === 0 ? <Muted>No purchase orders yet. Add a supplier, then make a purchase order.</Muted> : pos.map((p) => (
              <View key={p.id} style={[st.row, sel === p.id && st.rowOn]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontWeight: '800', color: colors.text }} onPress={() => setSel(p.id)} testID={`po-${p.po_no}`}>{p.po_no} · {p.supplier}</Text>
                  <Text style={a.muted}>{p.ordered_on} · {p.received}/{p.pieces} pieces arrived</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ fontWeight: '700', color: colors.text }}>{money(p.total_pkr)}</Text>
                  <Text style={[st.badge, p.status === 'received' ? st.good : p.status === 'cancelled' ? st.off : st.wait]}>{PO_STATUS[p.status]}</Text>
                </View>
              </View>
            ))}
          </Panel>
        </>
      )}

      {tab === 'suppliers' && (
        <>
          <Panel>
            <H2>Suppliers</H2>
            {sups.length === 0 ? <Muted>No suppliers yet.</Muted> : sups.map((s) => (
              <View key={s.id} style={[st.row, !s.is_active && { opacity: 0.6 }]} testID={`sup-${s.name}`}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontWeight: '800', color: colors.text }}>{s.name}{s.is_active ? '' : ' (not in use)'}</Text>
                  <Text style={a.muted}>{[s.city, s.phone].filter(Boolean).join(' · ') || '—'} · bought {money(s.bought_pkr)} · paid {money(s.paid_pkr)}{s.open_pos ? ` · ${s.open_pos} open order(s)` : ''}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text style={{ fontWeight: '800', color: s.owed_pkr > 0 ? colors.danger : colors.success }}>{s.owed_pkr > 0 ? `Owe ${money(s.owed_pkr)}` : 'Nothing owed'}</Text>
                  <Row style={{ gap: space(3) }}>
                    <Text style={a.link} onPress={() => { setPay({ ...pay, supplier: s.id, po: null, amount: s.owed_pkr > 0 ? String(s.owed_pkr) : '' }); loadPays(s.id); }} testID={`sup-pay-${s.name}`}>Pay</Text>
                    <Text style={a.link} onPress={() => setSf({ id: s.id, name: s.name, phone: s.phone ?? '', city: s.city ?? '', address: s.address ?? '', notes: s.notes ?? '', active: s.is_active })}>Change</Text>
                  </Row>
                </View>
              </View>
            ))}
          </Panel>
          <Panel>
            <H2>{sf.id ? `Change ${sf.name}` : 'New supplier'}</H2>
            <Cols>
              <Col><Field label="Name" required value={sf.name} onChangeText={(v) => setSf({ ...sf, name: v })} maxLength={80} testID="s-name" /></Col>
              <Col><Field label="Phone" value={sf.phone} onChangeText={(v) => setSf({ ...sf, phone: v })} keyboardType="phone-pad" /></Col>
              <Col><Field label="City" value={sf.city} onChangeText={(v) => setSf({ ...sf, city: v })} maxLength={60} /></Col>
            </Cols>
            <Field label="Address" value={sf.address} onChangeText={(v) => setSf({ ...sf, address: v })} maxLength={300} />
            <Field label="Notes" multiline value={sf.notes} onChangeText={(v) => setSf({ ...sf, notes: v })} maxLength={1000} />
            <Check on={sf.active} onPress={() => setSf({ ...sf, active: !sf.active })} label="Still buying from this supplier" />
            <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
              <View style={{ minWidth: 180 }}><Button title={sf.id ? 'Save supplier' : 'Add supplier'} loading={busy} onPress={saveSupplier} testID="s-save" /></View>
              {sf.id && <View style={{ minWidth: 140 }}><Button variant="secondary" title="New supplier instead" onPress={() => setSf(blankS)} /></View>}
            </Row>
          </Panel>
        </>
      )}
    </>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3), borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  rowOn: { borderColor: colors.primary, borderWidth: 2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(2), borderBottomWidth: 1, borderBottomColor: colors.border },
  badge: { fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  good: { backgroundColor: colors.successBg, color: colors.success },
  wait: { backgroundColor: colors.infoBg, color: colors.info },
  off: { backgroundColor: '#EEE', color: colors.muted },
});
