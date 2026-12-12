import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { a, Check, Chip, Col, Cols, H2, Muted, Stat, Stats } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { money } from '../../../lib/shop';
import { adminShopError, dayEndExclusive, dayStart, downloadCsv, isDate, parseCsv, pickTextFile, pkDate, STATUS_EN, toCsv, useShopRole } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

export type StockRow = {
  product_id: string; variant_id: string | null; name: string; slug: string; option: string | null; sku: string | null; is_listed: boolean;
  is_active: boolean; stock: number; reorder_level: number; sold_30: number; sold_90: number; last_sold_at: string | null;
  first_in_at: string | null; value_pkr: number | null; on_order: number;
};
type Tab = 'low' | 'slow' | 'count' | 'files';
const rowKey = (r: Pick<StockRow, 'product_id' | 'variant_id'>) => `${r.product_id}:${r.variant_id ?? ''}`;
const label = (r: StockRow) => (r.option ? `${r.name} (${r.option})` : r.name);
const days = (iso: string | null) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 86400000) : null);
// enough for about 6 weeks of sales, or twice the reorder level, minus what is in stock or already on order
export const suggestQty = (r: StockRow) => Math.max(1, Math.max(r.reorder_level * 2, Math.ceil(r.sold_30 * 1.5)) - r.stock - r.on_order);

export default function Stock() {
  const owner = useShopRole() === 'owner';
  const [tab, setTab] = useState<Tab>('low');
  const [rows, setRows] = useState<StockRow[]>([]);
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [from, setFrom] = useState(pkDate(new Date(Date.now() - 30 * 86400000)));
  const [to, setTo] = useState(pkDate());
  const [paste, setPaste] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('shop_admin_stock_report');
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
    setRows((data ?? []) as StockRow[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const live = rows.filter((r) => r.is_listed && r.is_active);
  const low = useMemo(() => live.filter((r) => r.stock <= r.reorder_level).sort((x, y) => x.stock - y.stock), [live]);
  const dead = useMemo(() => rows.filter((r) => r.stock > 0 && r.sold_90 === 0 && (days(r.first_in_at) ?? 999) >= 30), [rows]);
  const slow = useMemo(() => rows.filter((r) => r.stock > 0 && r.sold_90 > 0 && r.sold_30 === 0), [rows]);
  const stockValue = rows.reduce((n, r) => n + (r.value_pkr ?? 0), 0);
  const deadValue = dead.reduce((n, r) => n + (r.value_pkr ?? 0), 0);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? rows.filter((r) => label(r).toLowerCase().includes(s) || (r.sku ?? '').toLowerCase().includes(s)) : rows;
  }, [rows, q]);

  function makePo() {
    const chosen = low.filter((r) => pick[rowKey(r)]);
    const list = (chosen.length ? chosen : low).map((r) => `${r.product_id}:${r.variant_id ?? ''}:${suggestQty(r)}`).slice(0, 100);
    if (list.length === 0) return;
    router.push(`/shop-admin/purchase?add=${encodeURIComponent(list.join(','))}` as never);
  }

  async function saveCount() {
    if (busy) return;
    const lines = rows.filter((r) => counted[rowKey(r)] !== undefined && counted[rowKey(r)] !== '' && Number(counted[rowKey(r)]) !== r.stock)
      .map((r) => ({ product_id: r.product_id, variant_id: r.variant_id, counted: Number(counted[rowKey(r)]) }));
    if (lines.length === 0) { setMsg({ kind: 'error', text: 'No differences to save. Write the counted number next to the products you counted.' }); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_admin_stock_count', { p_lines: lines, p_note: `Stock count ${pkDate()}` });
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message, error.hint) }); return; }
    const r = data as { changed: number; units: number };
    setCounted({}); setMsg({ kind: 'success', text: `Stock count saved: ${r.changed} product(s) corrected.` }); load();
  }

  async function exportProducts() {
    const { data } = await supabase.from('shop_products').select('id,sku,price_pkr,compare_at_pkr,shop_variants(id,sku,price_pkr,compare_at_pkr)').limit(2000);
    const price: Record<string, [number | null, number | null]> = {};
    for (const p of (data ?? []) as { id: string; price_pkr: number; compare_at_pkr: number | null; shop_variants: { id: string; price_pkr: number | null; compare_at_pkr: number | null }[] }[]) {
      price[`${p.id}:`] = [p.price_pkr, p.compare_at_pkr];
      for (const v of p.shop_variants ?? []) price[`${p.id}:${v.id}`] = [v.price_pkr ?? p.price_pkr, v.compare_at_pkr ?? p.compare_at_pkr];
    }
    const head = ['sku', 'product', 'option', 'listed', 'price', 'compare_at', 'stock', 'reorder_at', 'on_order', 'sold_30_days', 'sold_90_days', 'last_sold'];
    if (owner) head.push('stock_value');
    const out = rows.map((r) => {
      const [pr, cmp] = price[rowKey(r)] ?? [null, null];
      const line: unknown[] = [r.sku ?? '', r.name, r.option ?? '', r.is_listed && r.is_active ? 'yes' : 'no', pr ?? '', cmp ?? '', r.stock, r.reorder_level, r.on_order,
        r.sold_30, r.sold_90, r.last_sold_at ? pkDate(new Date(r.last_sold_at)) : ''];
      if (owner) line.push(r.value_pkr ?? 0);
      return line;
    });
    downloadCsv(`zaujyn-shop-products-${pkDate()}.csv`, toCsv(head, out));
  }
  async function exportOrders() {
    if (!isDate(from) || !isDate(to) || to < from) { setMsg({ kind: 'error', text: 'Write the dates like 2026-12-01, with the end on or after the start.' }); return; }
    setBusy(true);
    const { data, error } = await supabase.from('shop_orders')
      .select('order_no,created_at,status,source,customer_name,phone,city,address,payment_method,payment_status,subtotal_pkr,shipping_pkr,cod_fee_pkr,discount_pkr,discount_code,total_pkr,courier,tracking_no,shop_order_items(name,variant_name,sku,qty,unit_price_pkr)')
      .gte('created_at', dayStart(from)).lt('created_at', dayEndExclusive(to)).order('created_at').limit(5000);
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
    type O = { order_no: string; created_at: string; status: string; source: string; customer_name: string; phone: string; city: string; address: string;
      payment_method: string; payment_status: string; subtotal_pkr: number; shipping_pkr: number; cod_fee_pkr: number; discount_pkr: number;
      discount_code: string | null; total_pkr: number; courier: string | null; tracking_no: string | null;
      shop_order_items: { name: string; variant_name: string | null; sku: string | null; qty: number; unit_price_pkr: number }[] };
    const os = (data ?? []) as unknown as O[];
    const head = ['order_no', 'date', 'status', 'source', 'customer', 'phone', 'city', 'address', 'items', 'payment', 'paid', 'items_total', 'delivery', 'cod_charge', 'discount', 'discount_code', 'total', 'courier', 'tracking'];
    downloadCsv(`zaujyn-shop-orders-${from}-to-${to}.csv`, toCsv(head, os.map((o) => [o.order_no, pkDate(new Date(o.created_at)), STATUS_EN[o.status] ?? o.status, o.source,
      o.customer_name, o.phone, o.city, o.address,
      o.shop_order_items.map((i) => `${i.qty} x ${i.variant_name ? `${i.name} (${i.variant_name})` : i.name}`).join('; '),
      o.payment_method, o.payment_status, o.subtotal_pkr, o.shipping_pkr, o.cod_fee_pkr, o.discount_pkr, o.discount_code ?? '', o.total_pkr, o.courier ?? '', o.tracking_no ?? ''])));
    setMsg({ kind: 'success', text: `${os.length} order(s) downloaded.` });
  }
  async function importPrices(text: string) {
    if (busy) return;
    const t = parseCsv(text);
    if (t.length < 2) { setMsg({ kind: 'error', text: 'Paste a table with a heading row, for example: sku, price, compare_at, listed' }); return; }
    const head = t[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
    const ci = (...names: string[]) => head.findIndex((h) => names.includes(h));
    const iSku = ci('sku', 'code'); const iPrice = ci('price', 'price_pkr', 'sale_price'); const iCmp = ci('compare_at', 'compare_at_pkr', 'old_price');
    const iList = ci('listed', 'is_listed');
    if (iSku < 0 || (iPrice < 0 && iCmp < 0 && iList < 0)) { setMsg({ kind: 'error', text: 'The heading row needs a "sku" column and at least one of: price, compare_at, listed.' }); return; }
    const bad: number[] = [];
    const out = t.slice(1).map((r, n) => {
      const o: Record<string, unknown> = { sku: (r[iSku] ?? '').trim() };
      const pr = iPrice >= 0 ? (r[iPrice] ?? '').replace(/[,\s]|Rs\.?/gi, '') : '';
      const cmp = iCmp >= 0 ? (r[iCmp] ?? '').replace(/[,\s]|Rs\.?/gi, '') : null;
      const ls = iList >= 0 ? (r[iList] ?? '').trim().toLowerCase() : '';
      if (pr) { if (/^\d{1,8}$/.test(pr)) o.price_pkr = pr; else bad.push(n + 2); }
      if (cmp !== null) { if (/^\d{0,8}$/.test(cmp)) o.compare_at_pkr = cmp; else bad.push(n + 2); }
      if (ls) { if (['yes', 'no', 'true', 'false', '1', '0'].includes(ls)) o.is_listed = ['yes', 'true', '1'].includes(ls); else bad.push(n + 2); }
      if (!o.sku) bad.push(n + 2);
      return o;
    });
    if (bad.length) { setMsg({ kind: 'error', text: `Check row(s) ${[...new Set(bad)].slice(0, 10).join(', ')}: prices must be whole rupees, listed must be yes or no.` }); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_admin_import_prices', { p_rows: out });
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message, error.hint) }); return; }
    const r = data as { updated: number; not_found: string[] };
    setPaste('');
    setMsg({ kind: r.not_found.length ? 'error' : 'success', text: `${r.updated} product(s) updated.${r.not_found.length ? ` Codes not found: ${r.not_found.slice(0, 15).join(', ')}` : ''}` });
    load();
  }

  return (
    <>
      <PageTitle title="Stock" sub="What to buy again, what is not selling, stock counts, and spreadsheet files." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Stats>
        <Stat label="Low stock" value={String(low.length)} tone={low.length ? 'bad' : undefined} />
        <Stat label="Not selling (90 days)" value={String(dead.length)} sub={owner ? `${money(deadValue)} stuck` : undefined} />
        <Stat label="Pieces in stock" value={String(rows.reduce((n, r) => n + Math.max(0, r.stock), 0))} sub={owner ? `worth ${money(stockValue)} at cost` : undefined} />
      </Stats>
      <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
        <Chip label={`Buy again (${low.length})`} on={tab === 'low'} onPress={() => setTab('low')} testID="st-low" />
        <Chip label={`Not selling (${dead.length + slow.length})`} on={tab === 'slow'} onPress={() => setTab('slow')} testID="st-slow" />
        <Chip label="Stock count" on={tab === 'count'} onPress={() => setTab('count')} testID="st-count" />
        <Chip label="Files (CSV)" on={tab === 'files'} onPress={() => setTab('files')} testID="st-files" />
      </Row>

      {tab === 'low' && (
        <Panel>
          <H2>Low stock — buy again</H2>
          <Muted>Products at or below their reorder level. "Suggested" covers about 6 weeks of sales, minus what is already on order. Set each product's reorder level on its page.</Muted>
          {low.length === 0 ? <Muted>Nothing is low. 👍</Muted> : low.map((r) => (
            <View key={rowKey(r)} style={st.row}>
              {owner && <Check on={!!pick[rowKey(r)]} onPress={() => setPick({ ...pick, [rowKey(r)]: !pick[rowKey(r)] })} />}
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: colors.text }}>{label(r)}{r.sku ? ` · ${r.sku}` : ''}</Text>
                <Text style={a.muted}>Sold {r.sold_30} in 30 days · reorder at {r.reorder_level}{r.on_order ? ` · ${r.on_order} on order` : ''}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ fontWeight: '800', color: r.stock <= 0 ? colors.danger : colors.text }}>{r.stock <= 0 ? 'Sold out' : `${r.stock} left`}</Text>
                <Text style={a.muted}>Suggested {suggestQty(r)}</Text>
              </View>
            </View>
          ))}
          {owner && low.length > 0 && (
            <View style={{ maxWidth: 320 }}>
              <Button title={Object.values(pick).some(Boolean) ? 'Make purchase order for ticked' : 'Make purchase order for all'} onPress={makePo} testID="st-make-po" />
            </View>
          )}
        </Panel>
      )}

      {tab === 'slow' && (
        <Panel>
          <H2>Not selling</H2>
          <Muted>Money stuck in stock. Think about a sale (Discounts & sales page), a bundle, or not buying these again.</Muted>
          <Text style={st.h3}>No sales in 90 days ({dead.length})</Text>
          {dead.length === 0 ? <Muted>None.</Muted> : dead.map((r) => <SlowRow key={rowKey(r)} r={r} owner={owner} />)}
          <Text style={st.h3}>No sales in the last 30 days ({slow.length})</Text>
          {slow.length === 0 ? <Muted>None.</Muted> : slow.map((r) => <SlowRow key={rowKey(r)} r={r} owner={owner} />)}
        </Panel>
      )}

      {tab === 'count' && (
        <Panel>
          <H2>Stock count</H2>
          <Muted>Count what is really on the shelf and write it next to each product. Only the products you change are saved; the difference is recorded as a stock count.</Muted>
          <Field label="Find" value={q} onChangeText={setQ} placeholder="Name or code" testID="cnt-find" />
          {shown.map((r) => {
            const k = rowKey(r); const v = counted[k] ?? '';
            const diff = v !== '' ? Number(v) - r.stock : 0;
            return (
              <View key={k} style={st.row}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '600', color: colors.text }}>{label(r)}</Text>
                  <Text style={a.muted}>{r.sku ?? 'no code'} · system says {r.stock}{v !== '' && diff !== 0 ? ` · difference ${diff > 0 ? '+' : ''}${diff}` : ''}</Text>
                </View>
                <TextInput value={v} onChangeText={(t) => setCounted({ ...counted, [k]: t.replace(/[^\d]/g, '') })} keyboardType="number-pad"
                  placeholder={String(r.stock)} style={[st.count, v !== '' && diff !== 0 && { borderColor: colors.accent, borderWidth: 2 }]}
                  accessibilityLabel={`Counted ${label(r)}`} testID={`cnt-${r.slug}${r.option ? `-${r.option}` : ''}`} />
              </View>
            );
          })}
          <View style={{ maxWidth: 260 }}><Button title="Save stock count" loading={busy} onPress={saveCount} testID="cnt-save" /></View>
        </Panel>
      )}

      {tab === 'files' && (
        <>
          <Panel>
            <H2>Download</H2>
            <Muted>Files open in Excel or Google Sheets.</Muted>
            <View style={{ maxWidth: 320 }}><Button variant="secondary" title="Products and stock (CSV)" onPress={exportProducts} testID="csv-products" /></View>
            <Cols>
              <Col><Field label="Orders from" value={from} onChangeText={setFrom} /></Col>
              <Col><Field label="to" value={to} onChangeText={setTo} /></Col>
            </Cols>
            <View style={{ maxWidth: 320 }}><Button variant="secondary" title="Orders (CSV)" loading={busy} onPress={exportOrders} testID="csv-orders" /></View>
          </Panel>
          <Panel>
            <H2>Change prices from a spreadsheet</H2>
            <Muted>Columns: sku, price, compare_at (old price, empty to remove), listed (yes / no). Only the columns you include are changed. Products are found by their code (SKU), then option codes.</Muted>
            <Field label="Paste from Excel or Google Sheets" multiline value={paste} onChangeText={setPaste} placeholder={'sku,price,compare_at\nKUN-001,8500,9900'} testID="imp-paste" />
            <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
              <View style={{ minWidth: 180 }}><Button title="Update prices" loading={busy} onPress={() => importPrices(paste)} testID="imp-go" /></View>
              <View style={{ minWidth: 180 }}><Button variant="secondary" title="Choose a CSV file" onPress={async () => { const t = await pickTextFile(); if (t) importPrices(t); }} /></View>
            </Row>
          </Panel>
        </>
      )}
    </>
  );
}

function SlowRow({ r, owner }: { r: StockRow; owner: boolean }) {
  const d = days(r.last_sold_at);
  return (
    <View style={st.row}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '600', color: colors.text }}>{label(r)}</Text>
        <Text style={a.muted}>{d === null ? 'Never sold' : `Last sold ${d} day(s) ago`} · sold {r.sold_90} in 90 days</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ fontWeight: '700', color: colors.text }}>{r.stock} in stock</Text>
        {owner && r.value_pkr != null && <Text style={a.muted}>{money(r.value_pkr)}</Text>}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(2.5), borderBottomWidth: 1, borderBottomColor: colors.border },
  h3: { fontSize: 15, fontWeight: '800', color: colors.text, marginTop: space(2) },
  count: { width: 90, minHeight: 44, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: space(2), fontSize: 16, textAlign: 'center', backgroundColor: '#fff', color: colors.text },
});
