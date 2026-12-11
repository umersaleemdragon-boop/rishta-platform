import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KV, PageTitle, Panel, QueueItem, Split } from '../../../components/admin';
import { EmptyState } from '../../../components/kit';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { copyText } from '../../../lib/clipboard';
import { money } from '../../../lib/shop';
import { adminShopError, NEXT, ORDER_COLUMNS, STATUS_EN, useShopRole, type AdminOrder } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

const TABS = ['pending', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned', 'all'] as const;
type Courier = { code: string; name: string; is_active: boolean };
const wa = (p: string) => `https://wa.me/92${p.replace(/^0/, '')}`;

export default function ShopOrders() {
  const role = useShopRole();
  const params = useLocalSearchParams<{ s?: string }>();
  const [tab, setTab] = useState<string>(TABS.includes(params.s as never) ? String(params.s) : 'pending');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<AdminOrder[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    let req = supabase.from('shop_orders').select(ORDER_COLUMNS).order('created_at', { ascending: tab === 'pending' || tab === 'confirmed' || tab === 'packed' });
    if (tab !== 'all') req = req.eq('status', tab);
    const s = q.trim().replace(/[%_,()]/g, '');
    if (s) req = req.or(`order_no.ilike.%${s}%,phone.ilike.%${s.replace(/\D/g, '') || s}%,customer_name.ilike.%${s}%,tracking_no.ilike.%${s}%`);
    const { data, error } = await req.limit(200);
    if (error) { setMsg({ kind: 'error', text: error.message }); return; }
    const list = (data ?? []) as unknown as AdminOrder[];
    setRows(list);
    setSel((cur) => (cur && list.some((o) => o.id === cur) ? cur : list[0]?.id ?? null));
  }, [tab, q]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    supabase.from('shop_couriers').select('code,name,is_active').order('sort').then(({ data }) => setCouriers((data ?? []) as Courier[]));
  }, []);

  const cur = rows.find((o) => o.id === sel) ?? null;

  return (
    <>
      <PageTitle title="Orders" sub="New orders: call the customer to confirm before packing. Cash on delivery is marked paid when delivered." />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
        {TABS.map((t) => (
          <Pressable key={t} onPress={() => setTab(t)} style={[styles.tab, tab === t && styles.tabOn]}>
            <Text style={[styles.tabText, tab === t && { color: '#fff' }]}>{t === 'all' ? 'All' : STATUS_EN[t].split(' —')[0]}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <Field label="Search" placeholder="Order no., phone, name or tracking no." value={q} onChangeText={setQ} onSubmitEditing={load} returnKeyType="search" />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      {rows.length === 0 ? <EmptyState icon="receipt-outline" text="No orders here." /> : (
        <Split
          left={rows.map((o) => (
            <QueueItem key={o.id} selected={o.id === sel} onPress={() => setSel(o.id)} title={`${o.order_no} · ${o.customer_name}`}
              sub={`${o.city} · ${money(o.total_pkr)} · ${o.shop_order_items?.reduce((n, i) => n + i.qty, 0) ?? 0} item(s)`}
              right={new Date(o.created_at).toLocaleDateString('en-PK', { day: 'numeric', month: 'short' })} />
          ))}
          right={cur ? <OrderPanel key={cur.id} o={cur} role={role} couriers={couriers} onDone={(t) => { setMsg({ kind: 'success', text: t }); load(); }}
            onError={(t) => setMsg({ kind: 'error', text: t })} /> : null}
        />
      )}
    </>
  );
}

function OrderPanel({ o, role, couriers, onDone, onError }: {
  o: AdminOrder; role: string; couriers: Courier[]; onDone: (t: string) => void; onError: (t: string) => void;
}) {
  const [courier, setCourier] = useState(o.courier ?? '');
  const [tracking, setTracking] = useState(o.tracking_no ?? '');
  const [cost, setCost] = useState(o.courier_cost_pkr != null ? String(o.courier_cost_pkr) : '');
  const [note, setNote] = useState(o.staff_note ?? '');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function update(status: string | null) {
    if (busy) return;
    const next = NEXT[o.status]?.find((n) => n.to === status);
    if (next?.danger && confirming !== status) { setConfirming(status); return; }
    setBusy(true);
    const { error } = await supabase.rpc('shop_admin_update_order', {
      p_order: o.id, p_status: status, p_courier: courier || null, p_tracking: tracking.trim() || null,
      p_courier_cost: role !== 'packer' && cost.trim() ? Math.round(Number(cost)) : null,
      p_staff_note: note.trim() !== (o.staff_note ?? '') ? note.trim() : null,
      p_reason: reason.trim() || null, p_restock: true,
    });
    setBusy(false); setConfirming(null);
    if (error) { onError(adminShopError(error.hint || error.message)); return; }
    onDone(status ? `${o.order_no}: ${STATUS_EN[status]}` : `${o.order_no} saved.`);
  }

  const slip = `${o.customer_name}\n${o.address}\n${o.city}\n${o.phone}${o.phone_alt ? ' / ' + o.phone_alt : ''}\n${o.order_no} · ${o.payment_method === 'cod' ? `COD ${money(o.total_pkr)}` : 'Paid'}`;

  return (
    <Panel>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space(2), flexWrap: 'wrap' }}>
        <Text style={styles.no}>{o.order_no}</Text>
        <Text style={styles.status}>{STATUS_EN[o.status]}</Text>
      </View>
      <KV k="Customer" v={o.customer_name} />
      <KV k="Mobile" v={<Row style={{ gap: space(3), flexWrap: 'wrap' }}>
        <Text style={styles.link} onPress={() => Linking.openURL(`tel:${o.phone}`)}>{o.phone}</Text>
        <Text style={styles.link} onPress={() => Linking.openURL(wa(o.phone))}>WhatsApp</Text>
        {o.phone_alt ? <Text style={styles.link} onPress={() => Linking.openURL(`tel:${o.phone_alt}`)}>{o.phone_alt}</Text> : null}
      </Row>} />
      <KV k="Address" v={`${o.address}, ${o.city}`} />
      <KV k="Customer note" v={o.customer_note} />
      <KV k="Payment" v={`${o.payment_method === 'cod' ? 'Cash on delivery' : o.payment_method} · ${o.payment_status}`} />
      <KV k="Placed" v={new Date(o.created_at).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' })} />
      {o.cancel_reason ? <KV k="Reason" v={o.cancel_reason} /> : null}
      <View style={styles.items}>
        {(o.shop_order_items ?? []).map((i) => (
          <View key={i.id} style={{ flexDirection: 'row', gap: space(3) }}>
            <Text style={{ flex: 1, color: colors.text }}>{i.name}{i.sku ? ` (${i.sku})` : ''} × {i.qty}</Text>
            <Text style={{ fontWeight: '600' }}>{money(i.unit_price_pkr * i.qty)}</Text>
          </View>
        ))}
        <Text style={styles.muted}>Items {money(o.subtotal_pkr)} · Delivery {money(o.shipping_pkr)}{o.cod_fee_pkr ? ` · COD ${money(o.cod_fee_pkr)}` : ''}</Text>
        <Text style={styles.total}>Total {money(o.total_pkr)}</Text>
      </View>
      <Button variant="secondary" title="Copy address for courier slip" onPress={async () => { if (await copyText(slip)) onDone('Address copied.'); }} />

      {['confirmed', 'packed', 'shipped'].includes(o.status) && (
        <View style={{ gap: space(2) }}>
          <Text style={styles.label}>Courier</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
            {couriers.filter((c) => c.is_active).map((c) => (
              <Pressable key={c.code} onPress={() => setCourier(c.code)} style={[styles.tab, courier === c.code && styles.tabOn]}>
                <Text style={[styles.tabText, courier === c.code && { color: '#fff' }]}>{c.name}</Text>
              </Pressable>
            ))}
          </View>
          <Field label="Tracking number" value={tracking} onChangeText={setTracking} autoCapitalize="characters" />
          {role !== 'packer' && <Field label="Courier charge we pay (Rs)" value={cost} onChangeText={(v) => setCost(v.replace(/\D/g, ''))} keyboardType="number-pad" />}
        </View>
      )}
      {['delivered', 'returned'].includes(o.status) && role !== 'packer' && (
        <Field label="Courier charge we paid (Rs)" value={cost} onChangeText={(v) => setCost(v.replace(/\D/g, ''))} keyboardType="number-pad" />
      )}
      <Field label="Staff note (not shown to customer)" value={note} onChangeText={setNote} multiline />
      {(NEXT[o.status] ?? []).some((n) => n.danger) && role !== 'packer' && (
        <Field label="Reason (for cancel / return)" value={reason} onChangeText={setReason} />
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
        {(NEXT[o.status] ?? []).filter((n) => role !== 'packer' || ['packed', 'shipped'].includes(n.to)).map((n) => (
          <View key={n.to} style={{ minWidth: 180, flexGrow: 1 }}>
            <Button variant={n.danger ? 'danger' : 'primary'} loading={busy} testID={`order-${n.to}`}
              title={confirming === n.to ? `Tap again: ${n.label}` : n.label} onPress={() => update(n.to)} />
          </View>
        ))}
        <View style={{ minWidth: 140, flexGrow: 1 }}><Button variant="secondary" title="Save details" loading={busy} onPress={() => update(null)} /></View>
      </View>
      {o.status === 'returned' || o.status === 'cancelled' ? <Text style={styles.muted}>Stock was added back automatically.</Text> : null}
    </Panel>
  );
}

const styles = StyleSheet.create({
  tab: { paddingHorizontal: space(3.5), minHeight: 36, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff' },
  tabOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { fontSize: 13.5, fontWeight: '600', color: colors.primary },
  no: { fontSize: 20, fontWeight: '800', color: colors.primary },
  status: { fontSize: 13, fontWeight: '700', color: '#8A5A00', backgroundColor: '#FFF3D6', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden' },
  link: { color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' },
  items: { backgroundColor: '#FAF8F4', borderRadius: radius.md, padding: space(3), gap: space(1.5) },
  muted: { color: colors.muted, fontSize: 13 },
  total: { fontSize: 16, fontWeight: '800', color: colors.text },
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
});
