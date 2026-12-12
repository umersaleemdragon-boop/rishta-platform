import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Chip, Chips } from '../../../components/shopAdminUi';
import { Banner, Button } from '../../../components/ui';
import { downloadBlob, tableCsv, type Table } from '../../../lib/reportExport';
import { adminShopError, pkDate, REASON_EN, STATUS_EN } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Item = {
  id: string; at: string; actor_id: string | null; actor: string; action: string; entity_type: string | null; entity_id: string | null;
  area: string; details: Record<string, unknown> | null;
};
type Member = { user_id: string; display_name: string; role: string };

const AREAS: [string, string][] = [['orders', 'Orders'], ['products', 'Products'], ['stock', 'Stock'], ['money', 'Money'], ['customers', 'Customers'],
  ['purchases', 'Purchases'], ['discounts', 'Discounts'], ['settings', 'Settings'], ['team', 'Team']];
const THING: Record<string, string> = {
  shop_products: 'product', shop_variants: 'product option', shop_product_images: 'product photo', shop_product_costs: 'product cost',
  shop_categories: 'category', shop_settings: 'shop settings', shop_couriers: 'courier', shop_message_templates: 'message template',
  shop_discounts: 'discount code', shop_delivery_zones: 'delivery area', shop_suppliers: 'supplier', shop_customers: 'customer',
  shop_expenses: 'expense', shop_money_moves: 'money entry', shop_books: 'opening balances',
};
const FIELD: Record<string, string> = {
  price_pkr: 'price', compare_at_pkr: '“was” price', is_listed: 'listed', name_en: 'name', name_ur: 'Urdu name', sale_percent: 'sale %',
  sale_starts_at: 'sale starts', sale_ends_at: 'sale ends', reorder_level: 'reorder at', category_id: 'category', is_active: 'active',
  is_blocked: 'blocked', block_reason: 'block reason', notes: 'notes', tags: 'tags', amount_pkr: 'amount', avg_unit_cost: 'cost per piece',
  shipping_fee_pkr: 'delivery charge', free_shipping_over_pkr: 'free delivery above', cod_fee_pkr: 'COD fee', max_uses: 'max uses',
  value: 'value', kind: 'type', min_order_pkr: 'smallest order', is_featured: 'featured', weight_grams: 'weight (g)', sku: 'code',
};
const human = (k: string) => FIELD[k] ?? k.replace(/_pkr$/, '').replace(/_/g, ' ');
const PRESETS: [string, string, number][] = [['today', 'Today', 0], ['7', 'Last 7 days', 6], ['30', 'Last 30 days', 29], ['90', 'Last 90 days', 89]];
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

function val(k: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'empty';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number') return /_pkr$|^price|^amount|cost/.test(k) ? `Rs ${Math.round(v).toLocaleString('en-US')}` : v.toLocaleString('en-US');
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    if (/^[0-9a-f-]{36}$/.test(v)) return 'set';
    return v.length > 60 ? `${v.slice(0, 59)}…` : v;
  }
  const s = JSON.stringify(v); return s.length > 60 ? `${s.slice(0, 59)}…` : s;
}

function describe(it: Item): { what: string; lines: string[] } {
  const d = (it.details ?? {}) as Record<string, unknown>;
  const name = typeof d.name === 'string' && d.name ? `“${d.name}”` : '';
  const thing = THING[it.entity_type ?? ''] ?? (it.entity_type ?? '').replace(/^shop_/, '').replace(/_/g, ' ');
  if (it.action === 'shop_update') {
    const ch = (d.changed ?? {}) as Record<string, [unknown, unknown]>;
    return { what: `Changed ${thing} ${name}`.trim(), lines: Object.entries(ch).map(([k, [a, b]]) => `${human(k)}: ${val(k, a)} → ${val(k, b)}`) };
  }
  if (it.action === 'shop_insert') return { what: `Added ${thing} ${name}`.trim(), lines: [] };
  if (it.action === 'shop_delete') return { what: `Deleted ${thing} ${name}`.trim(), lines: [] };
  if (it.action === 'shop_order_status') {
    return { what: `Order ${it.entity_id}: ${STATUS_EN[String(d.status)] ?? d.status}`, lines: [d.name ? `Customer: ${d.name}` : '', d.note ? `Note: ${d.note}` : ''].filter(Boolean) };
  }
  if (it.action.startsWith('shop_stock_')) {
    const q = Number(d.qty ?? 0); const k = it.action.replace('shop_stock_', '');
    const label = k === 'purchase' ? 'Stock added' : k === 'adjust' ? 'Stock corrected' : k === 'restock' ? 'Back in stock' : k === 'edit' ? 'Stock changed by order edit' : 'Stock';
    return { what: `${label}: ${d.name ?? it.entity_id} (${q > 0 ? '+' : ''}${q})`, lines: d.note ? [`Note: ${d.note}`] : [] };
  }
  const lines = Object.entries(d).filter(([k]) => !['name', 'changed', 'row'].includes(k)).slice(0, 6)
    .map(([k, v]) => `${human(k)}: ${k === 'reason' || k === 'reason_code' ? REASON_EN[String(v)] ?? val(k, v) : val(k, v)}`);
  const verb = it.action.replace(/^shop_/, '').replace(/_/g, ' ');
  return { what: `${verb[0]?.toUpperCase() ?? ''}${verb.slice(1)} ${name}${!name && it.entity_id && it.entity_id.length < 30 ? it.entity_id : ''}`.trim(), lines };
}

export default function ShopActivity() {
  const [preset, setPreset] = useState('7');
  const [area, setArea] = useState<string | null>(null);
  const [actor, setActor] = useState<string | null>(null);
  const [team, setTeam] = useState<Member[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const days = PRESETS.find((p) => p[0] === preset)?.[2] ?? 6;
  const to = pkDate(); const from = shift(to, days);

  useEffect(() => {
    supabase.rpc('shop_admin_staff').then(({ data }) => setTeam((data ?? []) as Member[]));
  }, []);
  const load = useCallback(async (before?: string) => {
    setLoading(true); setErr(null);
    const { data, error } = await supabase.rpc('shop_admin_activity', {
      p_from: from, p_to: to, p_actor: actor, p_area: area, p_limit: 200, p_before: before ?? null,
    });
    setLoading(false);
    if (error) { setErr(adminShopError(error.message, error.hint)); return; }
    const got = (data ?? []) as Item[];
    setItems((old) => (before ? [...old, ...got] : got)); setMore(got.length === 200);
  }, [from, to, actor, area]);
  useEffect(() => { load(); }, [load]);

  const csv = (): Table => ({
    columns: [{ header: 'When (Pakistan time)', kind: 'text' }, { header: 'Who', kind: 'text' }, { header: 'Area', kind: 'text' }, { header: 'What', kind: 'text' }, { header: 'Details', kind: 'text' }],
    rows: items.map((it) => { const d = describe(it); return [fmtWhen(it.at), it.actor, it.area, d.what, d.lines.join('; ')]; }),
  });

  let lastDay = '';
  return (
    <>
      <PageTitle title="Activity log" sub="Who changed what in the shop, and when. Prices, products, stock, orders, money, settings and the team." />
      <Panel>
        <Chips label="When">{PRESETS.map(([k, l]) => <Chip key={k} label={l} on={preset === k} onPress={() => setPreset(k)} />)}</Chips>
        <Chips label="Area">
          <Chip label="Everything" on={!area} onPress={() => setArea(null)} />
          {AREAS.map(([k, l]) => <Chip key={k} label={l} on={area === k} onPress={() => setArea(k)} testID={`area-${k}`} />)}
        </Chips>
        <Chips label="Person">
          <Chip label="Everyone" on={!actor} onPress={() => setActor(null)} />
          {team.map((m) => <Chip key={m.user_id} label={m.display_name} on={actor === m.user_id} onPress={() => setActor(m.user_id)} />)}
        </Chips>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
          <Button title="Download CSV" variant="secondary" disabled={!items.length} onPress={() =>
            downloadBlob(new Blob([tableCsv(csv())], { type: 'text/csv;charset=utf-8' }), `zaujyn-shop-activity_${from}_to_${to}.csv`)} />
        </View>
      </Panel>
      {err && <Banner kind="error">{err}</Banner>}
      <Panel>
        {items.length === 0 ? <Text style={styles.muted}>{loading ? 'Loading…' : 'Nothing was changed in this time.'}</Text> : items.map((it) => {
          const d = describe(it);
          const day = new Date(it.at).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi', weekday: 'long', day: 'numeric', month: 'long' });
          const head = day !== lastDay; lastDay = day;
          return (
            <View key={it.id}>
              {head && <Text style={styles.day}>{day}</Text>}
              <View style={styles.item} testID="activity-item">
                <Text style={styles.time}>{new Date(it.at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit' })}</Text>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.what}>{d.what}</Text>
                  {d.lines.map((l, i) => <Text key={i} style={styles.line}>{l}</Text>)}
                  <Text style={styles.who}>{it.actor} · {AREAS.find((a) => a[0] === it.area)?.[1] ?? it.area}</Text>
                </View>
              </View>
            </View>
          );
        })}
        {more && <Button title={loading ? 'Loading…' : 'Show older'} variant="ghost" onPress={() => load(items[items.length - 1]?.at)} />}
      </Panel>
    </>
  );
}

const fmtWhen = (at: string) => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const styles = StyleSheet.create({
  muted: { color: colors.muted },
  day: { fontSize: 13, fontWeight: '800', color: colors.primary, paddingTop: space(3), paddingBottom: space(1) },
  item: { flexDirection: 'row', gap: space(3), paddingVertical: space(2), borderTopWidth: 1, borderTopColor: '#F0ECE4' },
  time: { width: 48, fontSize: 12.5, color: colors.muted, fontVariant: ['tabular-nums'] },
  what: { fontSize: 14, fontWeight: '700', color: colors.text },
  line: { fontSize: 13, color: colors.text, backgroundColor: '#F7F5F0', borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 2, alignSelf: 'flex-start' },
  who: { fontSize: 12, color: colors.muted },
});
