import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { a, Check, Chip, Chips, Col, Cols, H2, Muted, Stat, Stats } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { money } from '../../../lib/shop';
import { adminShopError, isDate, pkDate } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

// Cash on delivery: the courier collects the money and pays us later, minus their charges.
type Owed = { courier: string; name: string; delivered_orders: number; delivered_pkr: number; in_transit_orders: number; in_transit_pkr: number; oldest: string | null };
type Ord = { id: string; order_no: string; customer_name: string; city: string; total_pkr: number; status: string; tracking_no: string | null;
  courier_cost_pkr: number | null; shipped_at: string | null; delivered_at: string | null };
type Settlement = { id: string; courier: string; reference: string | null; received_on: string; account: string; cod_total_pkr: number;
  charges_pkr: number; other_deductions_pkr: number; net_received_pkr: number; note: string | null };
const ACCOUNTS = [['bank', 'Bank'], ['cash', 'Cash'], ['easypaisa', 'Easypaisa'], ['jazzcash', 'JazzCash'], ['other', 'Other']] as const;

export default function CourierPayments() {
  const [owed, setOwed] = useState<Owed[]>([]);
  const [courier, setCourier] = useState<string | null>(null);
  const [orders, setOrders] = useState<Ord[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [hist, setHist] = useState<Settlement[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [day, setDay] = useState(pkDate());
  const [account, setAccount] = useState('bank');
  const [ref, setRef] = useState('');
  const [charges, setCharges] = useState('');
  const [other, setOther] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [o, h, c] = await Promise.all([
      supabase.rpc('shop_admin_courier_owed'),
      supabase.from('shop_settlements').select('*').order('received_on', { ascending: false }).limit(50),
      supabase.from('shop_couriers').select('code,name'),
    ]);
    if (o.error) { setMsg({ kind: 'error', text: adminShopError(o.error.message) }); return; }
    const list = (o.data ?? []) as Owed[];
    setOwed(list); setHist((h.data ?? []) as Settlement[]);
    setNames(Object.fromEntries(((c.data ?? []) as { code: string; name: string }[]).map((x) => [x.code, x.name])));
    setCourier((cur) => cur ?? list[0]?.courier ?? null);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  useEffect(() => {
    if (!courier) { setOrders([]); return; }
    supabase.from('shop_orders').select('id,order_no,customer_name,city,total_pkr,status,tracking_no,courier_cost_pkr,shipped_at,delivered_at')
      .eq('courier', courier).eq('payment_method', 'cod').eq('payment_status', 'unpaid').in('status', ['shipped', 'delivered'])
      .order('shipped_at').limit(500)
      .then(({ data }) => {
        const list = (data ?? []) as Ord[];
        setOrders(list);
        setPicked(new Set(list.filter((x) => x.status === 'delivered').map((x) => x.id)));
      });
  }, [courier, hist.length]);

  const chosen = orders.filter((o) => picked.has(o.id));
  const cod = chosen.reduce((n, o) => n + o.total_pkr, 0);
  const net = cod - (Number(charges) || 0) - (Number(other) || 0);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function save() {
    if (busy) return;
    if (!courier || chosen.length === 0) { setMsg({ kind: 'error', text: 'Tick the orders this payment covers.' }); return; }
    if (!isDate(day)) { setMsg({ kind: 'error', text: 'Write the date as YYYY-MM-DD.' }); return; }
    if (net < 0) { setMsg({ kind: 'error', text: 'Charges are more than the cash collected.' }); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_admin_create_settlement', {
      p_courier: courier, p_received_on: day, p_account: account, p_orders: chosen.map((o) => ({ order_id: o.id })),
      p_charges_pkr: Number(charges) || 0, p_other_deductions_pkr: Number(other) || 0, p_reference: ref.trim() || null, p_note: note.trim() || null,
    });
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message, error.hint) }); return; }
    const r = data as { orders: number; net_received_pkr: number };
    setRef(''); setCharges(''); setOther(''); setNote('');
    setMsg({ kind: 'success', text: `Saved: ${r.orders} order(s) marked paid · ${money(r.net_received_pkr)} received.` });
    load();
  }

  const totalDelivered = owed.reduce((n, o) => n + o.delivered_pkr, 0);
  const totalTransit = owed.reduce((n, o) => n + o.in_transit_pkr, 0);
  return (
    <>
      <PageTitle title="Courier payments" sub="When a courier pays you for cash-on-delivery parcels, record it here. The orders are then marked paid and their courier charges go into your accounts." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Stats>
        <Stat label="Delivered, not paid to us yet" value={money(totalDelivered)} tone={totalDelivered ? 'bad' : undefined} />
        <Stat label="Parcels still on the way" value={money(totalTransit)} />
      </Stats>
      <Panel>
        <H2>Cash with each courier</H2>
        {owed.length === 0 ? <Muted>No courier owes you money.</Muted> : owed.map((o) => (
          <Pressable key={o.courier} onPress={() => setCourier(o.courier)} style={[styles.owed, courier === o.courier && styles.owedOn]} accessibilityRole="button" testID={`owed-${o.courier}`}>
            <Text style={{ flex: 1, fontWeight: '700', color: colors.text }}>{o.name}</Text>
            <Text style={{ color: colors.text }}>Delivered {o.delivered_orders} · <Text style={{ fontWeight: '800' }}>{money(o.delivered_pkr)}</Text></Text>
            <Text style={a.muted}>On the way {o.in_transit_orders} · {money(o.in_transit_pkr)}</Text>
          </Pressable>
        ))}
      </Panel>
      {courier && (
        <Panel>
          <H2>Record a payment from {names[courier] ?? courier}</H2>
          <Muted>Tick the orders in the courier's payment sheet. Delivered orders are ticked for you; parcels still marked “on the way” are marked delivered too.</Muted>
          <Check on={orders.length > 0 && chosen.length === orders.length} label={`Select all ${orders.length}`}
            onPress={() => setPicked(chosen.length === orders.length ? new Set() : new Set(orders.map((o) => o.id)))} />
          {orders.map((o) => (
            <View key={o.id} style={styles.ord}>
              <Check on={picked.has(o.id)} onPress={() => toggle(o.id)} testID={`set-${o.order_no}`} />
              <Pressable style={{ flex: 1 }} onPress={() => router.push(`/shop-admin/orders?q=${o.order_no}` as never)}>
                <Text style={{ color: colors.text }}>{o.order_no} · {o.customer_name} · {o.city}{o.tracking_no ? ` · ${o.tracking_no}` : ''}</Text>
                <Text style={a.muted}>{o.status === 'delivered' ? 'Delivered' : 'On the way'}{o.shipped_at ? ` · sent ${new Date(o.shipped_at).toLocaleDateString('en-PK', { day: 'numeric', month: 'short' })}` : ''}</Text>
              </Pressable>
              <Text style={{ fontWeight: '700' }}>{money(o.total_pkr)}</Text>
            </View>
          ))}
          <Cols>
            <Col><Field label="Date received (YYYY-MM-DD)" value={day} onChangeText={setDay} /></Col>
            <Col><Field label="Courier's payment / sheet number" value={ref} onChangeText={setRef} /></Col>
          </Cols>
          <Chips label="Received in">{ACCOUNTS.map(([k, l]) => <Chip key={k} label={l} on={account === k} onPress={() => setAccount(k)} />)}</Chips>
          <Cols>
            <Col><Field label="Delivery charges they cut (Rs)" help="Shared out over the ticked orders" value={charges} onChangeText={(t) => setCharges(t.replace(/\D/g, ''))} keyboardType="number-pad" testID="set-charges" /></Col>
            <Col><Field label="Other cuts (tax, fuel…) (Rs)" help="Saved as a courier expense" value={other} onChangeText={(t) => setOther(t.replace(/\D/g, ''))} keyboardType="number-pad" /></Col>
          </Cols>
          <Field label="Note" value={note} onChangeText={setNote} />
          <View style={styles.sum}>
            <Text style={a.muted}>{chosen.length} order(s) · cash collected {money(cod)} − charges {money(Number(charges) || 0)} − other {money(Number(other) || 0)}</Text>
            <Text style={[styles.net, net < 0 && { color: colors.danger }]}>Should arrive: {money(net)}</Text>
            <Muted>Check this matches the money that reached your account.</Muted>
          </View>
          <Button title="Save payment" loading={busy} onPress={save} testID="set-save" />
        </Panel>
      )}
      <Panel>
        <H2>Payments received</H2>
        {hist.length === 0 ? <Muted>None yet.</Muted> : hist.map((h) => (
          <Row key={h.id} style={styles.hist}>
            <Text style={{ flex: 1, color: colors.text }}>{h.received_on} · {names[h.courier] ?? h.courier}{h.reference ? ` · ${h.reference}` : ''} · {ACCOUNTS.find(([k]) => k === h.account)?.[1] ?? h.account}</Text>
            <Text style={a.muted}>cash {money(h.cod_total_pkr)} − {money(h.charges_pkr + h.other_deductions_pkr)}</Text>
            <Text style={{ fontWeight: '800', minWidth: 100, textAlign: 'right' }}>{money(h.net_received_pkr)}</Text>
          </Row>
        ))}
      </Panel>
    </>
  );
}

const styles = StyleSheet.create({
  owed: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3), alignItems: 'center', padding: space(3), borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  owedOn: { borderColor: colors.primary, borderWidth: 2 },
  ord: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border },
  sum: { backgroundColor: '#FAF8F4', borderRadius: radius.md, padding: space(3), gap: 4 },
  net: { fontSize: 18, fontWeight: '800', color: colors.text },
  hist: { gap: space(3), paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border, flexWrap: 'wrap' },
});
