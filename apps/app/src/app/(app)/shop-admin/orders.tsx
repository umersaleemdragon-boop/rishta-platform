import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KV, PageTitle, Panel, QueueItem, Split } from '../../../components/admin';
import { EmptyState } from '../../../components/kit';
import { a, Check, Chip, Chips, Col, Cols, H2, Muted } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { copyText } from '../../../lib/clipboard';
import { money } from '../../../lib/shop';
import {
  adminShopError, fillTemplate, itemName, MONEY_ACCOUNTS, NEXT, ORDER_COLUMNS, REASON_EN, REASONS, RETURN_KIND_EN, SOURCE_EN,
  STATUS_EN, useShopRole, waLink, type AdminOrder, type Template,
} from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

const TABS = ['pending', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned', 'all'] as const;
export type Courier = { code: string; name: string; is_active: boolean; tracking_url: string | null };
type Event = { id: number; status: string; note: string | null; created_at: string };
type Ret = { id: string; kind: string; reason_code: string; note: string | null; refund_pkr: number; return_courier_cost_pkr: number;
  exchange_order_id: string | null; created_at: string; shop_return_items: { order_item_id: string; qty: number; condition: string }[] };

export default function ShopOrders() {
  const role = useShopRole();
  const params = useLocalSearchParams<{ s?: string; q?: string }>();
  const [tab, setTab] = useState<string>(TABS.includes(params.s as never) ? String(params.s) : params.q ? 'all' : 'pending');
  const [q, setQ] = useState(params.q ? String(params.q) : '');
  const [rows, setRows] = useState<AdminOrder[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    let req = supabase.from('shop_orders').select(ORDER_COLUMNS).order('created_at', { ascending: ['pending', 'confirmed', 'packed'].includes(tab) });
    if (tab !== 'all') req = req.eq('status', tab);
    const s = q.trim().replace(/[%_,()]/g, '');
    if (s) req = req.or(`order_no.ilike.%${s}%,phone.ilike.%${s.replace(/\D/g, '') || s}%,customer_name.ilike.%${s}%,tracking_no.ilike.%${s}%,city.ilike.%${s}%`);
    const { data, error } = await req.limit(200);
    if (error) { setMsg({ kind: 'error', text: error.message }); return; }
    const list = (data ?? []) as unknown as AdminOrder[];
    setRows(list);
    setPicked((cur) => new Set([...cur].filter((id) => list.some((o) => o.id === id))));
    setSel((cur) => (cur && list.some((o) => o.id === cur) ? cur : list[0]?.id ?? null));
  }, [tab, q]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    supabase.from('shop_couriers').select('code,name,is_active,tracking_url').order('sort').then(({ data }) => setCouriers((data ?? []) as Courier[]));
    supabase.from('shop_message_templates').select('code,title,body_en,body_ur,sort').order('sort').then(({ data }) => setTemplates((data ?? []) as Template[]));
  }, []);

  const cur = rows.find((o) => o.id === sel) ?? null;
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = rows.length > 0 && rows.every((o) => picked.has(o.id));

  return (
    <>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: space(3), flexWrap: 'wrap' }}>
        <PageTitle title="Orders" sub="Call new customers to confirm before packing. Tick orders to work on many at once." />
        {role !== 'packer' && <View style={{ minWidth: 160 }}><Button title="+ New order" testID="new-order" onPress={() => router.push('/shop-admin/order')} /></View>}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
        {TABS.map((t) => <Chip key={t} on={tab === t} onPress={() => { setTab(t); setPicked(new Set()); }} label={t === 'all' ? 'All' : STATUS_EN[t].split(' —')[0]} testID={`tab-${t}`} />)}
      </ScrollView>
      <Field label="Search" placeholder="Order no., phone, name, city or tracking no." value={q} onChangeText={setQ} onSubmitEditing={load} returnKeyType="search" />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      {picked.size > 0 && (
        <BulkBar ids={[...picked]} orders={rows.filter((o) => picked.has(o.id))} role={role} couriers={couriers}
          onClear={() => setPicked(new Set())}
          onDone={(t, kind = 'success') => { setMsg({ kind, text: t }); load(); }} />
      )}
      {rows.length === 0 ? <EmptyState icon="receipt-outline" text="No orders here." /> : (
        <Split
          left={<>
            <Check on={allOn} label={allOn ? 'Unselect all' : `Select all ${rows.length}`} testID="pick-all"
              onPress={() => setPicked(allOn ? new Set() : new Set(rows.map((o) => o.id)))} />
            {rows.map((o) => (
              <View key={o.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space(2) }}>
                <Check on={picked.has(o.id)} onPress={() => toggle(o.id)} label={undefined} testID={`pick-${o.order_no}`} />
                <View style={{ flex: 1 }}>
                  <QueueItem selected={o.id === sel} onPress={() => setSel(o.id)} title={`${o.order_no} · ${o.customer_name}`}
                    sub={`${o.city} · ${money(o.total_pkr)} · ${o.shop_order_items?.reduce((n, i) => n + i.qty, 0) ?? 0} item(s)${o.source !== 'website' ? ` · ${SOURCE_EN[o.source] ?? o.source}` : ''}`}
                    flag={o.status === 'delivered' && o.payment_method === 'cod' && o.payment_status === 'unpaid' ? 'Courier has not paid yet' : null}
                    right={new Date(o.created_at).toLocaleDateString('en-PK', { day: 'numeric', month: 'short' })} />
                </View>
              </View>
            ))}
          </>}
          right={cur ? <OrderPanel key={cur.id + cur.updated_at} o={cur} role={role} couriers={couriers} templates={templates}
            onDone={(t) => { setMsg({ kind: 'success', text: t }); load(); }}
            onError={(t) => setMsg({ kind: 'error', text: t })} /> : null}
        />
      )}
    </>
  );
}

function BulkBar({ ids, orders, role, couriers, onClear, onDone }: {
  ids: string[]; orders: AdminOrder[]; role: string; couriers: Courier[]; onClear: () => void;
  onDone: (t: string, kind?: 'success' | 'error') => void;
}) {
  const [courier, setCourier] = useState('');
  const [busy, setBusy] = useState(false);
  const steps = role === 'packer' ? ['packed', 'shipped'] : ['confirmed', 'packed', 'shipped'];
  async function run(status: string) {
    if (busy) return;
    if (status === 'shipped' && !courier && orders.some((o) => !o.courier)) { onDone('Choose the courier for these parcels first.', 'error'); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_admin_bulk_update', { p_orders: ids, p_status: status, p_courier: courier || null });
    setBusy(false);
    if (error) { onDone(adminShopError(error.message, error.hint), 'error'); return; }
    const r = data as { done: number; failed: { order_no: string; error: string; hint: string | null }[] };
    const fails = r.failed.map((f) => `${f.order_no}: ${adminShopError(f.error, f.hint)}`).join(' · ');
    onDone(`${STATUS_EN[status]}: ${r.done} order(s) done.${fails ? ` Not done — ${fails}` : ''}`, r.failed.length ? 'error' : 'success');
  }
  const print = (kind: string) => router.push(`/shop-admin/print?kind=${kind}&ids=${ids.join(',')}` as never);
  return (
    <Panel style={{ borderColor: colors.primary, borderWidth: 2 }}>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: space(2) }}>
        <Text style={{ fontWeight: '800', fontSize: 16, color: colors.text }}>{ids.length} order(s) selected</Text>
        <Text style={a.link} onPress={onClear}>Clear</Text>
      </Row>
      <Chips label="Courier (for “Hand to courier”)">
        {couriers.filter((c) => c.is_active).map((c) => <Chip key={c.code} label={c.name} on={courier === c.code} onPress={() => setCourier(courier === c.code ? '' : c.code)} testID={`bulk-courier-${c.code}`} />)}
      </Chips>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
        {steps.map((st) => (
          <View key={st} style={{ minWidth: 150, flexGrow: 1 }}>
            <Button title={{ confirmed: 'Mark confirmed', packed: 'Mark packed', shipped: 'Hand to courier' }[st] ?? st} loading={busy}
              onPress={() => run(st)} testID={`bulk-${st}`} />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
        <View style={{ minWidth: 140, flexGrow: 1 }}><Button variant="secondary" title="Print invoices" onPress={() => print('invoice')} testID="bulk-print-invoice" /></View>
        <View style={{ minWidth: 140, flexGrow: 1 }}><Button variant="secondary" title="Print packing slips" onPress={() => print('slip')} /></View>
        <View style={{ minWidth: 140, flexGrow: 1 }}><Button variant="secondary" title="Print address labels" onPress={() => print('label')} testID="bulk-print-label" /></View>
      </View>
    </Panel>
  );
}

function OrderPanel({ o, role, couriers, templates, onDone, onError }: {
  o: AdminOrder; role: string; couriers: Courier[]; templates: Template[]; onDone: (t: string) => void; onError: (t: string) => void;
}) {
  const [courier, setCourier] = useState(o.courier ?? '');
  const [tracking, setTracking] = useState(o.tracking_no ?? '');
  const [cost, setCost] = useState(o.courier_cost_pkr != null ? String(o.courier_cost_pkr) : '');
  const [note, setNote] = useState(o.staff_note ?? '');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lang, setLang] = useState<'en' | 'ur'>('en');
  const [returning, setReturning] = useState<string | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [rets, setRets] = useState<Ret[]>([]);
  const staff = role !== 'packer';

  useEffect(() => {
    supabase.from('shop_order_events').select('id,status,note,created_at').eq('order_id', o.id).order('created_at')
      .then(({ data }) => setEvents((data ?? []) as Event[]));
    if (staff) {
      supabase.from('shop_returns').select('id,kind,reason_code,note,refund_pkr,return_courier_cost_pkr,exchange_order_id,created_at,shop_return_items(order_item_id,qty,condition)')
        .eq('order_id', o.id).order('created_at').then(({ data }) => setRets((data ?? []) as unknown as Ret[]));
    }
  }, [o.id, staff]);

  async function update(status: string | null) {
    if (busy) return;
    const next = NEXT[o.status]?.find((n) => n.to === status);
    if (next?.danger && confirming !== status) { setConfirming(status); return; }
    setBusy(true);
    const { error } = await supabase.rpc('shop_admin_update_order', {
      p_order: o.id, p_status: status, p_courier: courier || null, p_tracking: tracking.trim() || null,
      p_courier_cost: staff && cost.trim() ? Math.round(Number(cost)) : null,
      p_staff_note: note.trim() !== (o.staff_note ?? '') ? note.trim() : null,
      p_reason: reason.trim() || null, p_restock: true,
    });
    setBusy(false); setConfirming(null);
    if (error) { onError(adminShopError(error.message, error.hint)); return; }
    onDone(status ? `${o.order_no}: ${STATUS_EN[status]}` : `${o.order_no} saved.`);
  }

  const slip = `${o.customer_name}\n${o.address}\n${o.city}\n${o.phone}${o.phone_alt ? ' / ' + o.phone_alt : ''}\n${o.order_no} · ${o.payment_method === 'cod' && o.payment_status === 'unpaid' ? `COD ${money(o.total_pkr)}` : 'Paid'}`;
  const editable = staff && ['pending', 'confirmed', 'packed'].includes(o.status);
  const owed = o.status === 'delivered' && o.payment_method === 'cod' && o.payment_status === 'unpaid';

  return (
    <Panel>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space(2), flexWrap: 'wrap' }}>
        <Text style={styles.no}>{o.order_no}</Text>
        <Text style={styles.status}>{STATUS_EN[o.status]}</Text>
      </View>
      <KV k="Customer" v={<Row style={{ gap: space(3), flexWrap: 'wrap' }}>
        <Text style={{ color: colors.text, fontSize: 14 }}>{o.customer_name}</Text>
        {staff && o.customer_id ? <Text style={styles.link} onPress={() => router.push(`/shop-admin/customers?id=${o.customer_id}` as never)}>History</Text> : null}
      </Row>} />
      <KV k="Mobile" v={<Row style={{ gap: space(3), flexWrap: 'wrap' }}>
        <Text style={styles.link} onPress={() => Linking.openURL(`tel:${o.phone}`)}>{o.phone}</Text>
        <Text style={styles.link} onPress={() => Linking.openURL(waLink(o.phone))}>WhatsApp</Text>
        {o.phone_alt ? <Text style={styles.link} onPress={() => Linking.openURL(`tel:${o.phone_alt}`)}>{o.phone_alt}</Text> : null}
      </Row>} />
      <KV k="Address" v={`${o.address}, ${o.city}`} />
      <KV k="Customer note" v={o.customer_note} />
      <KV k="Came from" v={SOURCE_EN[o.source] ?? o.source} />
      <KV k="Payment" v={`${o.payment_method === 'cod' ? 'Cash on delivery' : o.payment_method} · ${owed ? 'courier has not paid us yet' : o.payment_status}`} />
      <KV k="Placed" v={new Date(o.created_at).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' })} />
      {o.cancel_reason ? <KV k="Reason" v={o.cancel_reason} /> : null}
      <View style={styles.items}>
        {(o.shop_order_items ?? []).map((i) => (
          <View key={i.id} style={{ flexDirection: 'row', gap: space(3) }}>
            <Text style={{ flex: 1, color: colors.text }}>{itemName(i)}{i.sku ? ` (${i.sku})` : ''} × {i.qty}
              {i.returned_qty ? <Text style={{ color: colors.danger, fontWeight: '700' }}>  · {i.returned_qty} returned</Text> : null}</Text>
            <Text style={{ fontWeight: '600' }}>{money(i.unit_price_pkr * i.qty)}</Text>
          </View>
        ))}
        <Text style={styles.muted}>Items {money(o.subtotal_pkr)} · Delivery {money(o.shipping_pkr)}{o.cod_fee_pkr ? ` · COD ${money(o.cod_fee_pkr)}` : ''}{o.discount_pkr ? ` · Discount −${money(o.discount_pkr)}` : ''}</Text>
        <Text style={styles.total}>Total {money(o.total_pkr)}</Text>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
        {editable && <View style={styles.btn}><Button variant="secondary" title="Edit order" testID="edit-order" onPress={() => router.push(`/shop-admin/order?id=${o.id}` as never)} /></View>}
        <View style={styles.btn}><Button variant="secondary" title="Print invoice" onPress={() => router.push(`/shop-admin/print?kind=invoice&ids=${o.id}` as never)} /></View>
        <View style={styles.btn}><Button variant="secondary" title="Print label" onPress={() => router.push(`/shop-admin/print?kind=label&ids=${o.id}` as never)} /></View>
        <View style={styles.btn}><Button variant="secondary" title="Copy address" onPress={async () => { if (await copyText(slip)) onDone('Address copied.'); }} /></View>
      </View>

      {templates.length > 0 && (
        <View style={styles.sub}>
          <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: space(2) }}>
            <Text style={styles.label}>WhatsApp message</Text>
            <Row style={{ gap: space(2) }}>
              <Chip label="English" on={lang === 'en'} onPress={() => setLang('en')} />
              <Chip label="اردو" on={lang === 'ur'} onPress={() => setLang('ur')} />
            </Row>
          </Row>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
            {templates.map((t) => (
              <Chip key={t.code} label={t.title} testID={`wa-${t.code}`} onPress={() => {
                const body = (lang === 'ur' && t.body_ur) || t.body_en;
                Linking.openURL(waLink(o.phone, fillTemplate(body, o, couriers)));
              }} />
            ))}
          </View>
        </View>
      )}

      {['confirmed', 'packed', 'shipped'].includes(o.status) && (
        <View style={{ gap: space(2) }}>
          <Chips label="Courier">
            {couriers.filter((c) => c.is_active).map((c) => <Chip key={c.code} label={c.name} on={courier === c.code} onPress={() => setCourier(c.code)} />)}
          </Chips>
          <Field label="Tracking number" value={tracking} onChangeText={setTracking} autoCapitalize="characters" />
          {staff && <Field label="Courier charge we pay (Rs)" value={cost} onChangeText={(v) => setCost(v.replace(/\D/g, ''))} keyboardType="number-pad" />}
        </View>
      )}
      {['delivered', 'returned'].includes(o.status) && staff && (
        <Field label="Courier charge we paid (Rs)" value={cost} onChangeText={(v) => setCost(v.replace(/\D/g, ''))} keyboardType="number-pad" />
      )}
      <Field label="Staff note (not shown to customer)" value={note} onChangeText={setNote} multiline />
      {(NEXT[o.status] ?? []).some((n) => n.danger) && staff && (
        <Field label="Reason (for cancel)" value={reason} onChangeText={setReason} />
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
        {(NEXT[o.status] ?? []).filter((n) => staff || ['packed', 'shipped'].includes(n.to)).map((n) => (
          <View key={n.to} style={{ minWidth: 180, flexGrow: 1 }}>
            <Button variant={n.danger ? 'danger' : 'primary'} loading={busy} testID={`order-${n.to}`}
              title={confirming === n.to ? `Tap again: ${n.label}` : n.label} onPress={() => update(n.to)} />
          </View>
        ))}
        <View style={{ minWidth: 140, flexGrow: 1 }}><Button variant="secondary" title="Save details" loading={busy} onPress={() => update(null)} /></View>
      </View>
      {owed && <Text style={styles.muted}>Cash is with {couriers.find((c) => c.code === o.courier)?.name ?? 'the courier'}. When they pay you, record it in Courier payments.</Text>}

      {staff && o.status === 'shipped' && !returning && (
        <Button variant="danger" title="Parcel came back (not delivered)" testID="rto" onPress={() => setReturning('rto')} />
      )}
      {staff && o.status === 'delivered' && !returning && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
          <View style={styles.btn}><Button variant="secondary" title="Customer return" testID="customer-return" onPress={() => setReturning('customer_return')} /></View>
          <View style={styles.btn}><Button variant="secondary" title="Exchange" testID="exchange" onPress={() => setReturning('exchange')} /></View>
        </View>
      )}
      {returning && <ReturnForm o={o} kind={returning} owner={role === 'owner'} onCancel={() => setReturning(null)}
        onError={onError} onDone={(t) => { setReturning(null); onDone(t); }} />}

      {rets.length > 0 && (
        <View style={styles.sub}>
          <Text style={styles.label}>Returns</Text>
          {rets.map((r) => (
            <View key={r.id} style={{ gap: 2 }}>
              <Text style={{ color: colors.text, fontSize: 13.5 }}>
                {new Date(r.created_at).toLocaleDateString('en-PK', { day: 'numeric', month: 'short' })} · {RETURN_KIND_EN[r.kind]} · {REASON_EN[r.reason_code]}
                {r.refund_pkr ? ` · refund ${money(r.refund_pkr)}` : ''}{r.return_courier_cost_pkr ? ` · return courier ${money(r.return_courier_cost_pkr)}` : ''}
              </Text>
              <Text style={styles.muted}>{r.shop_return_items.map((ri) => {
                const it = o.shop_order_items?.find((x) => x.id === ri.order_item_id);
                return `${it ? itemName(it) : 'Item'} × ${ri.qty} (${ri.condition === 'restock' ? 'back in stock' : 'damaged'})`;
              }).join(', ')}{r.note ? ` · ${r.note}` : ''}</Text>
              {r.kind === 'exchange' && !r.exchange_order_id && (
                <Text style={styles.link} onPress={() => router.push(`/shop-admin/order?exchange=${o.id}` as never)}>Create the replacement order</Text>
              )}
            </View>
          ))}
        </View>
      )}

      {events.length > 0 && (
        <View style={styles.sub}>
          <Text style={styles.label}>History</Text>
          {events.map((e) => (
            <Text key={e.id} style={styles.muted}>
              {new Date(e.created_at).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · {
                STATUS_EN[e.status]?.split(' —')[0] ?? { edited: 'Edited', paid: 'Courier paid us', part_returned: 'Part returned' }[e.status] ?? e.status}{e.note ? ` · ${e.note}` : ''}
            </Text>
          ))}
        </View>
      )}
    </Panel>
  );
}

function ReturnForm({ o, kind, owner, onCancel, onDone, onError }: {
  o: AdminOrder; kind: string; owner: boolean; onCancel: () => void; onDone: (t: string) => void; onError: (t: string) => void;
}) {
  const items = (o.shop_order_items ?? []).filter((i) => i.qty > i.returned_qty);
  const rto = kind === 'rto';
  const [reason, setReason] = useState(rto ? 'refused' : kind === 'exchange' ? 'size_issue' : 'quality');
  const [qty, setQty] = useState<Record<string, number>>(Object.fromEntries(items.map((i) => [i.id, rto ? i.qty - i.returned_qty : 0])));
  const [cond, setCond] = useState<Record<string, 'restock' | 'damaged'>>(Object.fromEntries(items.map((i) => [i.id, 'restock'])));
  const [courierCost, setCourierCost] = useState('');
  const [refund, setRefund] = useState('');
  const [method, setMethod] = useState('cash');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const back = items.filter((i) => (qty[i.id] ?? 0) > 0);
  const value = back.reduce((n, i) => n + i.unit_price_pkr * (qty[i.id] ?? 0), 0);
  const canRefund = owner && !rto && o.payment_status === 'paid';

  async function save() {
    if (busy) return;
    if (back.length === 0) { onError('Choose the items that came back.'); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_admin_record_return', {
      p_order: o.id, p_kind: kind, p_reason_code: reason, p_note: note.trim() || null,
      p_items: back.map((i) => ({ item_id: i.id, qty: qty[i.id], condition: cond[i.id] })),
      p_return_courier_cost: Number(courierCost) || 0,
      p_refund_pkr: canRefund ? Number(refund) || 0 : 0, p_refund_method: canRefund && Number(refund) > 0 ? method : null,
    });
    setBusy(false);
    if (error) { onError(adminShopError(error.message, error.hint)); return; }
    const r = data as { order_returned: boolean };
    if (kind === 'exchange') { router.push(`/shop-admin/order?exchange=${o.id}` as never); return; }
    onDone(`${o.order_no}: ${r.order_returned ? 'marked returned' : 'part return saved'}. Good items are back in stock.`);
  }

  return (
    <View style={[styles.sub, { gap: space(3) }]}>
      <H2>{RETURN_KIND_EN[kind]}</H2>
      {kind === 'exchange' && <Muted>Record what came back, then make the replacement order (it opens next).</Muted>}
      <Chips label="Why?">
        {REASONS.filter((r) => !rto || r.rto).map((r) => <Chip key={r.code} label={r.label} on={reason === r.code} onPress={() => setReason(r.code)} />)}
      </Chips>
      <Text style={styles.label}>{rto ? 'Items in the parcel' : 'Items coming back'}</Text>
      {items.map((i) => {
        const left = i.qty - i.returned_qty;
        const n = qty[i.id] ?? 0;
        return (
          <View key={i.id} style={styles.retItem}>
            <Text style={{ flex: 1, minWidth: 160, color: colors.text }}>{itemName(i)} <Text style={styles.muted}>(sold {left})</Text></Text>
            {!rto && (
              <Row style={{ gap: space(2) }}>
                <Chip label="−" onPress={() => setQty((x) => ({ ...x, [i.id]: Math.max(0, n - 1) }))} />
                <Text style={{ minWidth: 24, textAlign: 'center', fontWeight: '800' }} testID={`ret-qty-${i.id}`}>{n}</Text>
                <Chip label="+" testID={`ret-plus-${i.id}`} onPress={() => setQty((x) => ({ ...x, [i.id]: Math.min(left, n + 1) }))} />
              </Row>
            )}
            {n > 0 && (
              <Row style={{ gap: space(2) }}>
                <Chip label="Good — back in stock" on={cond[i.id] === 'restock'} onPress={() => setCond((x) => ({ ...x, [i.id]: 'restock' }))} />
                <Chip label="Damaged" tone="danger" on={cond[i.id] === 'damaged'} onPress={() => setCond((x) => ({ ...x, [i.id]: 'damaged' }))} />
              </Row>
            )}
          </View>
        );
      })}
      <Cols>
        <Col><Field label="Return courier charge we paid (Rs)" value={courierCost} onChangeText={(v) => setCourierCost(v.replace(/\D/g, ''))} keyboardType="number-pad" /></Col>
        {canRefund && <Col><Field label={`Refund to customer (Rs)${value ? ` — items worth ${money(value)}` : ''}`} value={refund} onChangeText={(v) => setRefund(v.replace(/\D/g, ''))} keyboardType="number-pad" testID="ret-refund" /></Col>}
      </Cols>
      {canRefund && Number(refund) > 0 && (
        <Chips label="Refund paid by">{MONEY_ACCOUNTS.map((m) => <Chip key={m.code} label={m.label} on={method === m.code} onPress={() => setMethod(m.code)} />)}</Chips>
      )}
      {!rto && !canRefund && o.payment_status !== 'paid' && <Muted>No refund: the courier has not paid us for this order yet.</Muted>}
      <Field label="Note" value={note} onChangeText={setNote} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
        <View style={styles.btn}><Button title={kind === 'exchange' ? 'Save and make replacement' : 'Save return'} loading={busy} onPress={save} testID="ret-save" /></View>
        <View style={styles.btn}><Button variant="ghost" title="Cancel" onPress={onCancel} /></View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  no: { fontSize: 20, fontWeight: '800', color: colors.primary },
  status: { fontSize: 13, fontWeight: '700', color: '#8A5A00', backgroundColor: '#FFF3D6', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden' },
  link: { color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' },
  items: { backgroundColor: '#FAF8F4', borderRadius: radius.md, padding: space(3), gap: space(1.5) },
  muted: { color: colors.muted, fontSize: 13 },
  total: { fontSize: 16, fontWeight: '800', color: colors.text },
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
  btn: { minWidth: 150, flexGrow: 1 },
  sub: { gap: space(2), borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space(3) },
  retItem: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border },
});

