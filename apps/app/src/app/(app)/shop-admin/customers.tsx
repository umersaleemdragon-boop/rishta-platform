import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { KV, PageTitle, Panel, QueueItem, Split } from '../../../components/admin';
import { EmptyState } from '../../../components/kit';
import { a, Check, Chip, Chips, H2, Muted, Stat, Stats } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { money } from '../../../lib/shop';
import { adminShopError, SOURCE_EN, STATUS_EN, waLink } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, space } from '../../../lib/theme';

type CustRow = {
  id: string; phone: string; name: string; city: string | null; tags: string[]; is_blocked: boolean; marketing_opt_in?: boolean; block_reason: string | null;
  notes: string | null; created_at: string; orders: number; delivered: number; returned: number; cancelled: number; open: number;
  spent_pkr: number; last_order_at: string | null;
};
type Ord = { id: string; order_no: string; status: string; total_pkr: number; created_at: string; city: string; source: string };
const FILTERS = [['all', 'All'], ['repeat', 'Repeat buyers'], ['risky', 'Returns / cancels'], ['blocked', 'Blocked']] as const;
const QUICK_TAGS = ['VIP', 'Wholesale', 'Fake order', 'Late payer', 'Family'];

export default function ShopCustomers() {
  const params = useLocalSearchParams<{ id?: string }>();
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<CustRow[]>([]);
  const [total, setTotal] = useState(0);
  const [sel, setSel] = useState<string | null>(params.id ? String(params.id) : null);
  const [extra, setExtra] = useState<CustRow | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('shop_admin_customers', { p_search: q.trim() || null, p_filter: filter, p_limit: 100, p_offset: 0 });
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
    const r = data as { total: number; rows: CustRow[] };
    setRows(r.rows); setTotal(r.total);
    setSel((cur) => cur ?? r.rows[0]?.id ?? null);
  }, [q, filter]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  // a customer opened from an order may not be in the current list
  useEffect(() => {
    if (!sel || rows.some((r) => r.id === sel)) { setExtra(null); return; }
    supabase.from('shop_customers').select('*').eq('id', sel).maybeSingle().then(({ data }) => {
      const c = data as CustRow | null;
      setExtra(c ? { ...c, orders: 0, delivered: 0, returned: 0, cancelled: 0, open: 0, spent_pkr: 0, last_order_at: null } : null);
    });
  }, [sel, rows]);
  const cur = rows.find((r) => r.id === sel) ?? extra;

  return (
    <>
      <PageTitle title="Customers" sub="Everyone who ordered, by mobile number. Block numbers that place fake orders." />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
        {FILTERS.map(([k, l]) => <Chip key={k} label={l} on={filter === k} onPress={() => setFilter(k)} testID={`cf-${k}`} />)}
      </View>
      <Field label="Search" placeholder="Name, mobile number, city or tag" value={q} onChangeText={setQ} onSubmitEditing={load} returnKeyType="search" testID="c-search" />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Muted>{total} customer(s)</Muted>
      {rows.length === 0 && !cur ? <EmptyState icon="people-outline" text="No customers here." /> : (
        <Split
          left={rows.map((c) => (
            <QueueItem key={c.id} selected={c.id === sel} onPress={() => setSel(c.id)} title={`${c.name}${c.is_blocked ? ' · BLOCKED' : ''}`}
              sub={`${c.phone}${c.city ? ` · ${c.city}` : ''} · ${c.orders} order(s) · ${money(c.spent_pkr)}`}
              flag={c.returned ? `${c.returned} returned` : c.cancelled >= 2 ? `${c.cancelled} cancelled` : null}
              right={c.tags.length ? c.tags.join(', ') : undefined} />
          ))}
          right={cur ? <CustomerPanel key={cur.id} c={cur} onSaved={(t) => { setMsg({ kind: 'success', text: t }); load(); }}
            onError={(t) => setMsg({ kind: 'error', text: t })} /> : null}
        />
      )}
    </>
  );
}

function CustomerPanel({ c, onSaved, onError }: { c: CustRow; onSaved: (t: string) => void; onError: (t: string) => void }) {
  const [orders, setOrders] = useState<Ord[]>([]);
  const [name, setName] = useState(c.name);
  const [notes, setNotes] = useState(c.notes ?? '');
  const [tags, setTags] = useState<string[]>(c.tags ?? []);
  const [newTag, setNewTag] = useState('');
  const [blocked, setBlocked] = useState(c.is_blocked);
  const [reason, setReason] = useState(c.block_reason ?? '');
  const [optIn, setOptIn] = useState(!!c.marketing_opt_in);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    supabase.from('shop_orders').select('id,order_no,status,total_pkr,created_at,city,source').eq('customer_id', c.id)
      .order('created_at', { ascending: false }).limit(100).then(({ data }) => setOrders((data ?? []) as Ord[]));
  }, [c.id]);

  const delivered = orders.filter((o) => o.status === 'delivered');
  const returned = orders.filter((o) => o.status === 'returned').length;
  const sent = orders.filter((o) => ['shipped', 'delivered', 'returned'].includes(o.status)).length;
  const spent = delivered.reduce((n, o) => n + o.total_pkr, 0);

  async function save() {
    if (busy) return;
    if (name.trim().length < 1) { onError('Write the name.'); return; }
    setBusy(true);
    const { error } = await supabase.from('shop_customers').update({
      name: name.trim(), notes: notes.trim() || null, tags, is_blocked: blocked, block_reason: blocked ? reason.trim() || null : null,
      marketing_opt_in: optIn, updated_at: new Date().toISOString(),
    }).eq('id', c.id);
    setBusy(false);
    if (error) { onError(adminShopError(error.message)); return; }
    onSaved(`${name.trim()} saved.`);
  }
  const toggleTag = (t: string) => setTags((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t].slice(0, 20)));

  return (
    <Panel>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: space(2) }}>
        <Text style={styles.name}>{c.name}</Text>
        {c.is_blocked && <Text style={styles.blocked}>Blocked</Text>}
      </Row>
      <KV k="Mobile" v={<Row style={{ gap: space(3), flexWrap: 'wrap' }}>
        <Text style={a.link} onPress={() => Linking.openURL(`tel:${c.phone}`)}>{c.phone}</Text>
        <Text style={a.link} onPress={() => Linking.openURL(waLink(c.phone))}>WhatsApp</Text>
      </Row>} />
      <KV k="City" v={c.city} />
      <KV k="Customer since" v={new Date(c.created_at).toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' })} />
      <Stats>
        <Stat label="Orders" value={String(orders.length)} />
        <Stat label="Spent (delivered)" value={money(spent)} />
        <Stat label="Return rate" value={sent ? `${Math.round((returned / sent) * 100)}%` : '—'} tone={returned ? 'bad' : undefined} sub={`${returned} of ${sent} sent`} />
      </Stats>
      <Button variant="secondary" title="+ New order for this customer" onPress={() => router.push(`/shop-admin/order?customer=${c.id}` as never)} />

      <H2>Orders</H2>
      {orders.length === 0 ? <Muted>No orders yet.</Muted> : orders.map((o) => (
        <Pressable key={o.id} style={styles.ord} onPress={() => router.push(`/shop-admin/orders?q=${o.order_no}` as never)} accessibilityRole="link">
          <Text style={{ flex: 1, color: colors.text }}>{o.order_no} · {new Date(o.created_at).toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: '2-digit' })}{o.source !== 'website' ? ` · ${SOURCE_EN[o.source] ?? o.source}` : ''}</Text>
          <Text style={{ color: o.status === 'returned' || o.status === 'cancelled' ? colors.danger : colors.text, fontWeight: '600' }}>{STATUS_EN[o.status]?.split(' —')[0]}</Text>
          <Text style={{ fontWeight: '700', minWidth: 90, textAlign: 'right' }}>{money(o.total_pkr)}</Text>
        </Pressable>
      ))}

      <H2>Notes and tags</H2>
      <Field label="Name" value={name} onChangeText={setName} />
      <Field label="Notes (only staff see these)" value={notes} onChangeText={setNotes} multiline testID="c-notes" />
      <Chips label="Tags">
        {[...new Set([...QUICK_TAGS, ...tags])].map((t) => <Chip key={t} label={t} on={tags.includes(t)} onPress={() => toggleTag(t)} />)}
      </Chips>
      <Row style={{ gap: space(2), alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}><Field label="New tag" value={newTag} onChangeText={setNewTag} /></View>
        <Button variant="secondary" title="Add tag" onPress={() => { const t = newTag.trim().slice(0, 30); if (t) { toggleTag(t); setNewTag(''); } }} />
      </Row>
      <Check on={optIn} onPress={() => setOptIn(!optIn)} label="Agreed to get WhatsApp offers" testID="c-optin" />
      <View style={styles.block}>
        <Chips label="Website orders from this number">
          <Chip label="Allowed" on={!blocked} onPress={() => setBlocked(false)} />
          <Chip label="Blocked" tone="danger" on={blocked} onPress={() => setBlocked(true)} testID="c-block" />
        </Chips>
        {blocked && <Field label="Why blocked?" value={reason} onChangeText={setReason} placeholder="For example: refused 2 parcels" />}
        <Muted>Blocked numbers cannot order on the website. Staff can still add an order for them.</Muted>
      </View>
      <Button title="Save customer" loading={busy} onPress={save} testID="c-save" />
    </Panel>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 20, fontWeight: '800', color: colors.primary },
  blocked: { fontSize: 13, fontWeight: '800', color: '#fff', backgroundColor: colors.danger, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden' },
  ord: { flexDirection: 'row', gap: space(3), paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border, alignItems: 'center' },
  block: { gap: space(2), borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space(3) },
});
