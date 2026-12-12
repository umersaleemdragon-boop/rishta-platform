import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Banner, Button, Field } from '../../../components/ui';
import { money } from '../../../lib/shop';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Acc = Record<string, number> & {
  expenses_by_category: Record<string, number>;
  top_products: { name: string; qty: number; revenue: number; profit: number }[];
};
type Expense = { id: string; spent_on: string; category: string; amount_pkr: number; note: string | null };
const CATS = ['packaging', 'advertising', 'courier', 'rent', 'salary', 'utilities', 'other'];
const CAT_EN: Record<string, string> = { packaging: 'Packing material', advertising: 'Ads', courier: 'Courier bills', rent: 'Rent', salary: 'Salaries', utilities: 'Bills', other: 'Other' };

// Pakistan date (YYYY-MM-DD)
const pkDate = (d = new Date()) => new Date(d.getTime() + 5 * 3600 * 1000).toISOString().slice(0, 10);
function range(kind: string): [string, string] {
  const today = pkDate();
  const [y, m] = today.split('-').map(Number);
  if (kind === 'today') return [today, today];
  if (kind === 'last') { const s = new Date(Date.UTC(y, m - 2, 1)); const e = new Date(Date.UTC(y, m - 1, 0)); return [s.toISOString().slice(0, 10), e.toISOString().slice(0, 10)]; }
  if (kind === 'year') return [`${y}-01-01`, today];
  return [`${y}-${String(m).padStart(2, '0')}-01`, today];
}

export default function ShopAccounts() {
  const [preset, setPreset] = useState('month');
  const [[from, to], setRange] = useState(range('month'));
  const [a, setA] = useState<Acc | null>(null);
  const [exp, setExp] = useState<Expense[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [cat, setCat] = useState('packaging');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [day, setDay] = useState(pkDate());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setErr(null);
    const [{ data, error }, { data: e }] = await Promise.all([
      supabase.rpc('shop_admin_accounts', { p_from: from, p_to: to }),
      supabase.from('shop_expenses').select('*').gte('spent_on', from).lte('spent_on', to).order('spent_on', { ascending: false }).limit(200),
    ]);
    if (error) { setErr(error.message.includes('invalid_input') ? 'Check the dates.' : error.message); return; }
    setA(data as Acc); setExp((e ?? []) as Expense[]);
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  async function addExpense() {
    const amt = Number(amount.replace(/\D/g, ''));
    if (busy || !amt) return;
    setBusy(true);
    const { error } = await supabase.from('shop_expenses').insert({ category: cat, amount_pkr: amt, note: note.trim() || null, spent_on: day });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setAmount(''); setNote(''); load();
  }
  async function delExpense(id: string) {
    const { error } = await supabase.from('shop_expenses').delete().eq('id', id);
    if (error) setErr(error.message); else load();
  }

  const v = (k: string) => Number(a?.[k] ?? 0);
  return (
    <>
      <PageTitle title="Accounts" sub="Sales, costs and profit. Cost of goods uses the real cost per piece at the time of sale (buying price + freight + other costs)." />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
        {[['today', 'Today'], ['month', 'This month'], ['last', 'Last month'], ['year', 'This year']].map(([k, l]) => (
          <Pressable key={k} onPress={() => { setPreset(k); setRange(range(k)); }} style={[styles.chip, preset === k && styles.chipOn]}>
            <Text style={[styles.chipText, preset === k && { color: '#fff' }]}>{l}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.two}>
        <View style={styles.col}><Field label="From (YYYY-MM-DD)" value={from} onChangeText={(t) => { setPreset(''); setRange([t, to]); }} /></View>
        <View style={styles.col}><Field label="To (YYYY-MM-DD)" value={to} onChangeText={(t) => { setPreset(''); setRange([from, t]); }} /></View>
      </View>
      {err && <Banner kind="error">{err}</Banner>}
      {a && (
        <>
          <View style={styles.grid}>
            <Stat label="Revenue (incl. delivery)" value={money(v('revenue_pkr'))} />
            <Stat label="Cost of goods sold" value={money(v('cost_of_goods_pkr'))} />
            <Stat label="Gross profit (products)" value={money(v('gross_profit_pkr'))} good={v('gross_profit_pkr') >= 0} />
            <Stat label="Net profit" value={money(v('net_profit_pkr'))} good={v('net_profit_pkr') >= 0} big />
          </View>
          <Panel>
            <Text style={styles.h2}>Details</Text>
            <Line k="Orders placed" v={`${v('orders')} (sold ${v('orders_sold')}, cancelled ${v('orders_cancelled')}, returned ${v('orders_returned')})`} />
            <Line k="Pieces sold" v={String(v('items_sold'))} />
            <Line k="Product sales" v={money(v('product_sales_pkr'))} />
            <Line k="Delivery + COD charges collected" v={money(v('shipping_charged_pkr'))} />
            <Line k="Discounts" v={money(v('discounts_pkr'))} />
            <Line k="Refunds on part returns" v={`− ${money(v('refunds_pkr'))}`} />
            <Line k="Cost of goods sold (with freight)" v={`− ${money(v('cost_of_goods_pkr'))}`} />
            <Line k="Damaged returns (loss at cost)" v={`− ${money(v('damaged_loss_pkr'))}`} />
            <Line k="Courier charges we paid" v={`− ${money(v('courier_cost_pkr'))}`} />
            <Line k="Return courier charges" v={`− ${money(v('return_courier_pkr'))}`} />
            <Line k="Expenses" v={`− ${money(v('expenses_pkr'))}`} />
            <Line k="Net profit" v={money(v('net_profit_pkr'))} bold />
          </Panel>
          <Panel>
            <Text style={styles.h2}>Cash and stock</Text>
            <Line k="Cash received in this period" v={money(v('cash_received_pkr'))} />
            <Line k="Paid to us by couriers (after their charges)" v={money(v('courier_paid_pkr'))} />
            <Line k="Refunds paid back" v={`− ${money(v('refunds_paid_pkr'))}`} />
            <Line k="Cash on delivery still with couriers (now)" v={money(v('cod_pending_pkr'))} />
            <Line k="Stock bought in this period (incl. freight)" v={money(v('purchases_pkr'))} />
            <Line k="Freight paid on purchases" v={money(v('freight_pkr'))} />
            <Line k="Stock in hand now" v={`${v('stock_units')} pieces · worth ${money(v('stock_value_pkr'))} at cost`} />
          </Panel>
          <Panel>
            <Text style={styles.h2}>Best sellers</Text>
            {a.top_products.length === 0 ? <Text style={styles.muted}>No sales in this period.</Text> : a.top_products.map((t) => (
              <Line key={t.name} k={`${t.name} × ${t.qty}`} v={`${money(t.revenue)} · profit ${money(t.profit)}`} />
            ))}
          </Panel>
        </>
      )}
      <Panel>
        <Text style={styles.h2}>Expenses</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
          {CATS.map((c) => (
            <Pressable key={c} onPress={() => setCat(c)} style={[styles.chip, cat === c && styles.chipOn]}>
              <Text style={[styles.chipText, cat === c && { color: '#fff' }]}>{CAT_EN[c]}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.two}>
          <View style={styles.col}><Field label="Amount (Rs)" required value={amount} onChangeText={(t) => setAmount(t.replace(/\D/g, ''))} keyboardType="number-pad" /></View>
          <View style={styles.col}><Field label="Date (YYYY-MM-DD)" value={day} onChangeText={setDay} /></View>
          <View style={[styles.col, { flexGrow: 2 }]}><Field label="Note" value={note} onChangeText={setNote} /></View>
        </View>
        <Button title="Add expense" loading={busy} onPress={addExpense} />
        {exp.map((e) => (
          <View key={e.id} style={styles.exp}>
            <Text style={{ flex: 1, color: colors.text }}>{e.spent_on} · {CAT_EN[e.category]}{e.note ? ` · ${e.note}` : ''}</Text>
            <Text style={{ fontWeight: '700' }}>{money(e.amount_pkr)}</Text>
            <Text style={{ color: colors.danger, fontWeight: '600' }} onPress={() => delExpense(e.id)}>Delete</Text>
          </View>
        ))}
      </Panel>
    </>
  );
}

function Stat({ label, value, good, big }: { label: string; value: string; good?: boolean; big?: boolean }) {
  return (
    <View style={[styles.stat, big && { borderColor: colors.primary }]}>
      <Text style={[styles.statValue, good === false && { color: colors.danger }, good && big && { color: colors.success }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}
function Line({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return (
    <View style={styles.line}>
      <Text style={[{ flex: 1, color: colors.muted }, bold && { color: colors.text, fontWeight: '800' }]}>{k}</Text>
      <Text style={[{ color: colors.text, fontWeight: '600' }, bold && { fontWeight: '800', fontSize: 16 }]}>{v}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { paddingHorizontal: space(3.5), minHeight: 36, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff' },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 13.5, fontWeight: '600', color: colors.primary },
  two: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  col: { flexGrow: 1, flexBasis: 180 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  stat: { minWidth: 180, flexGrow: 1, flexBasis: 180, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4), gap: 4 },
  statValue: { fontSize: 22, fontWeight: '800', color: colors.primary },
  statLabel: { fontSize: 13, color: colors.muted },
  h2: { fontSize: 17, fontWeight: '800', color: colors.text },
  muted: { color: colors.muted },
  line: { flexDirection: 'row', gap: space(3), paddingVertical: space(1.5), borderTopWidth: 1, borderTopColor: '#F0ECE4' },
  exp: { flexDirection: 'row', gap: space(3), alignItems: 'center', paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border },
});
