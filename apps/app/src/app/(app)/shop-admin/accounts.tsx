import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Banner, Button, Field } from '../../../components/ui';
import { money } from '../../../lib/shop';
import { Chip, Chips } from '../../../components/shopAdminUi';
import { buildXlsx, downloadBlob, tableCsv, type Table } from '../../../lib/reportExport';
import { adminShopError, useShopRole } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Acc = Record<string, number> & {
  expenses_by_category: Record<string, number>;
  top_products: { name: string; qty: number; revenue: number; profit: number }[];
};
type Expense = { id: string; spent_on: string; category: string; amount_pkr: number; note: string | null; account: string };
const ACCOUNTS = ['cash', 'bank', 'easypaisa', 'jazzcash', 'other'];
const ACC_EN: Record<string, string> = { cash: 'Cash', bank: 'Bank', easypaisa: 'Easypaisa', jazzcash: 'JazzCash', other: 'Other' };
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
  const [tab, setTab] = useState<'pl' | 'cash'>('pl');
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
  const [acct, setAcct] = useState('cash');
  const owner = useShopRole() === 'owner';

  const load = useCallback(async () => {
    setErr(null);
    const [{ data, error }, { data: e }] = await Promise.all([
      supabase.rpc('shop_admin_accounts', { p_from: from, p_to: to }),
      supabase.from('shop_expenses').select('*').gte('spent_on', from).lte('spent_on', to).order('spent_on', { ascending: false }).limit(200),
    ]);
    if (error) { setErr(error.message.includes('invalid_input') ? 'Check the dates.' : adminShopError(error.message, error.hint)); return; }
    setA(data as Acc); setExp((e ?? []) as Expense[]);
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  async function addExpense() {
    const amt = Number(amount.replace(/\D/g, ''));
    if (busy || !amt) return;
    setBusy(true);
    const { error } = await supabase.from('shop_expenses').insert({ category: cat, amount_pkr: amt, note: note.trim() || null, spent_on: day, account: acct });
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
      <PageTitle title="Accounts" sub="Sales, costs and profit, and the cash book. Cost of goods uses the real cost per piece at the time of sale (buying price + freight + other costs)." />
      <Chips>
        <Chip label="Profit and loss" on={tab === 'pl'} onPress={() => setTab('pl')} testID="tab-pl" />
        <Chip label="Cash book" on={tab === 'cash'} onPress={() => setTab('cash')} testID="tab-cash" />
      </Chips>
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
      {tab === 'cash' && <CashBook from={from} to={to} owner={owner} />}
      {tab === 'pl' && a && (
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
      {tab === 'pl' && <Panel>
        <Text style={styles.h2}>Expenses</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
          {CATS.map((c) => (
            <Pressable key={c} onPress={() => setCat(c)} style={[styles.chip, cat === c && styles.chipOn]}>
              <Text style={[styles.chipText, cat === c && { color: '#fff' }]}>{CAT_EN[c]}</Text>
            </Pressable>
          ))}
        </View>
        <Chips label="Paid from">
          {ACCOUNTS.map((c) => <Chip key={c} label={ACC_EN[c]} on={acct === c} onPress={() => setAcct(c)} />)}
        </Chips>
        <View style={styles.two}>
          <View style={styles.col}><Field label="Amount (Rs)" required value={amount} onChangeText={(t) => setAmount(t.replace(/\D/g, ''))} keyboardType="number-pad" /></View>
          <View style={styles.col}><Field label="Date (YYYY-MM-DD)" value={day} onChangeText={setDay} /></View>
          <View style={[styles.col, { flexGrow: 2 }]}><Field label="Note" value={note} onChangeText={setNote} /></View>
        </View>
        <Button title="Add expense" loading={busy} onPress={addExpense} />
        {exp.map((e) => (
          <View key={e.id} style={styles.exp}>
            <Text style={{ flex: 1, color: colors.text }}>{e.spent_on} · {CAT_EN[e.category]} · {ACC_EN[e.account] ?? e.account}{e.note ? ` · ${e.note}` : ''}</Text>
            <Text style={{ fontWeight: '700' }}>{money(e.amount_pkr)}</Text>
            {owner && <Text style={{ color: colors.danger, fontWeight: '600' }} onPress={() => delExpense(e.id)}>Delete</Text>}
          </View>
        ))}
      </Panel>}
    </>
  );
}

// ------------------------------------------------------------ cash book ----
type Book = { start_on: string; opening_cash: number; opening_bank: number; opening_easypaisa: number; opening_jazzcash: number; opening_other: number };
type CashAcc = { account: string; opening: number; in: number; out: number; closing: number };
type Entry = { on_date: string; account: string; amount: number; kind: string; ref: string | null; note: string | null };
type Cash = { start_on: string; accounts: CashAcc[]; entries: Entry[]; payables_pkr: number; receivables_pkr: number; stock_value_pkr: number };
const KIND_EN: Record<string, string> = {
  courier: 'Courier paid us', order: 'Order paid', expense: 'Expense', supplier: 'Paid supplier', refund: 'Refund to customer',
  transfer: 'Transfer', capital_in: 'Owner put money in', drawing: 'Owner took money out', income: 'Other income', adjust_in: 'Correction (+)', adjust_out: 'Correction (−)',
};
const MOVES: { code: string; label: string; from: boolean; to: boolean }[] = [
  { code: 'transfer', label: 'Move between accounts', from: true, to: true },
  { code: 'capital_in', label: 'Owner put money in', from: false, to: true },
  { code: 'drawing', label: 'Owner took money out', from: true, to: false },
  { code: 'income', label: 'Other income', from: false, to: true },
  { code: 'adjust_in', label: 'Correction (+)', from: false, to: true },
  { code: 'adjust_out', label: 'Correction (−)', from: true, to: false },
];

function CashBook({ from, to, owner }: { from: string; to: string; owner: boolean }) {
  const [c, setC] = useState<Cash | null>(null);
  const [book, setBook] = useState<Book | null>(null);
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [kind, setKind] = useState('transfer');
  const [fromAcc, setFromAcc] = useState('cash');
  const [toAcc, setToAcc] = useState('bank');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(pkDate());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setErr(null);
    const [{ data, error }, { data: b }] = await Promise.all([
      supabase.rpc('shop_admin_cashbook', { p_from: from, p_to: to }),
      supabase.from('shop_books').select('*').maybeSingle(),
    ]);
    if (error) { setErr(error.message.includes('invalid_input') ? 'Check the dates.' : adminShopError(error.message, error.hint)); return; }
    setC(data as Cash); setBook(b as Book | null);
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  const mv = MOVES.find((m) => m.code === kind)!;
  async function addMove() {
    const amt = Number(amount.replace(/\D/g, ''));
    if (busy || !amt) return;
    if (mv.from && mv.to && fromAcc === toAcc) { setErr('Choose two different accounts.'); return; }
    setBusy(true); setErr(null); setOk(null);
    const { error } = await supabase.from('shop_money_moves').insert({
      kind, amount_pkr: amt, moved_on: day, note: note.trim() || null, from_account: mv.from ? fromAcc : null, to_account: mv.to ? toAcc : null,
    });
    setBusy(false);
    if (error) { setErr(adminShopError(error.message, error.hint)); return; }
    setAmount(''); setNote(''); setOk('Saved.'); load();
  }
  async function saveBook() {
    if (!edit) return;
    const n = (k: string) => Math.round(Number((edit[k] ?? '0').replace(/[^\d-]/g, '')) || 0);
    const { error } = await supabase.from('shop_books').update({
      start_on: edit.start_on, opening_cash: n('cash'), opening_bank: n('bank'), opening_easypaisa: n('easypaisa'),
      opening_jazzcash: n('jazzcash'), opening_other: n('other'), updated_at: new Date().toISOString(),
    }).eq('id', true);
    if (error) { setErr(error.message.includes('date') ? 'Write the start date as YYYY-MM-DD.' : adminShopError(error.message, error.hint)); return; }
    setEdit(null); setOk('Opening balances saved.'); load();
  }
  const entriesTable = (): Table => ({
    columns: [{ header: 'Date', kind: 'text' }, { header: 'Account', kind: 'text' }, { header: 'What', kind: 'text' }, { header: 'Reference', kind: 'text' },
      { header: 'Note', kind: 'text' }, { header: 'Money in', kind: 'money' }, { header: 'Money out', kind: 'money' }],
    rows: (c?.entries ?? []).map((e) => [e.on_date, ACC_EN[e.account] ?? e.account, KIND_EN[e.kind] ?? e.kind, e.ref, e.note, e.amount > 0 ? e.amount : null, e.amount < 0 ? -e.amount : null]),
  });
  const accTable = (): Table => ({
    columns: [{ header: 'Account', kind: 'text' }, { header: 'Opening', kind: 'money' }, { header: 'Money in', kind: 'money' }, { header: 'Money out', kind: 'money' }, { header: 'Closing', kind: 'money' }],
    rows: (c?.accounts ?? []).map((x) => [ACC_EN[x.account], x.opening, x.in, x.out, x.closing]),
  });
  const tot = (k: keyof CashAcc) => (c?.accounts ?? []).reduce((s, x) => s + Number(x[k] ?? 0), 0);
  if (!c) return err ? <Banner kind="error">{err}</Banner> : <Text style={styles.muted}>Loading the cash book…</Text>;
  return (
    <>
      {err && <Banner kind="error">{err}</Banner>}
      {ok && <Banner kind="success">{ok}</Banner>}
      <Panel>
        <Text style={styles.h2}>Money in each account</Text>
        <Text style={styles.muted}>The cash book starts on {c.start_on}. Everything before that is in the opening balances.</Text>
        <View style={styles.cbRow}>
          {['Account', 'Opening', 'Money in', 'Money out', 'Closing'].map((h, i) => <Text key={h} style={[styles.cbCell, styles.cbHead, i > 0 && styles.cbNum]}>{h}</Text>)}
        </View>
        {c.accounts.map((x) => (
          <View key={x.account} style={styles.cbRow}>
            <Text style={styles.cbCell}>{ACC_EN[x.account]}</Text>
            <Text style={[styles.cbCell, styles.cbNum]}>{money(x.opening)}</Text>
            <Text style={[styles.cbCell, styles.cbNum, { color: colors.success }]}>{x.in ? `+ ${money(x.in)}` : '–'}</Text>
            <Text style={[styles.cbCell, styles.cbNum, { color: colors.danger }]}>{x.out ? `− ${money(x.out)}` : '–'}</Text>
            <Text style={[styles.cbCell, styles.cbNum, { fontWeight: '800' }, x.closing < 0 && { color: colors.danger }]}>{money(x.closing)}</Text>
          </View>
        ))}
        <View style={[styles.cbRow, { borderTopWidth: 2, borderTopColor: colors.text }]}>
          <Text style={[styles.cbCell, { fontWeight: '800' }]}>Total</Text>
          {(['opening', 'in', 'out', 'closing'] as const).map((k) => <Text key={k} style={[styles.cbCell, styles.cbNum, { fontWeight: '800' }]}>{money(tot(k))}</Text>)}
        </View>
        <Line k="Cash on delivery still with couriers (now)" v={money(c.receivables_pkr)} />
        <Line k="Still owed to suppliers (now)" v={money(c.payables_pkr)} />
        <Line k="Stock in hand at cost (now)" v={money(c.stock_value_pkr)} />
        <View style={{ flexDirection: 'row', gap: space(2), flexWrap: 'wrap' }}>
          <Button title="Download Excel" variant="secondary" onPress={() => downloadBlob(buildXlsx([
            { name: 'Accounts', title: `Cash book ${from} to ${to}`, table: accTable() },
            { name: 'Entries', title: `Every entry ${from} to ${to}`, table: entriesTable() },
          ]), `zaujyn-cash-book_${from}_to_${to}.xlsx`)} />
          <Button title="Download CSV" variant="ghost" onPress={() => downloadBlob(new Blob([tableCsv(entriesTable())], { type: 'text/csv;charset=utf-8' }), `zaujyn-cash-book_${from}_to_${to}.csv`)} />
        </View>
      </Panel>
      <Panel>
        <Text style={styles.h2}>Opening balances</Text>
        {!edit ? (
          <>
            {book && ACCOUNTS.map((k) => <Line key={k} k={ACC_EN[k]} v={money(Number((book as unknown as Record<string, number>)[`opening_${k}`] ?? 0))} />)}
            <Text style={styles.muted}>Money you already had in each account on {book?.start_on ?? c.start_on}.</Text>
            {owner && book && <Button title="Change opening balances" variant="secondary" onPress={() => setEdit({
              start_on: book.start_on, ...Object.fromEntries(ACCOUNTS.map((k) => [k, String((book as unknown as Record<string, number>)[`opening_${k}`] ?? 0)])),
            })} />}
          </>
        ) : (
          <>
            <Field label="Cash book starts on (YYYY-MM-DD)" value={edit.start_on} onChangeText={(t) => setEdit({ ...edit, start_on: t.trim() })} />
            <View style={styles.two}>
              {ACCOUNTS.map((k) => (
                <View key={k} style={styles.col}><Field label={`${ACC_EN[k]} (Rs)`} value={edit[k]} onChangeText={(t) => setEdit({ ...edit, [k]: t.replace(/[^\d-]/g, '') })} keyboardType="numbers-and-punctuation" /></View>
              ))}
            </View>
            <View style={{ flexDirection: 'row', gap: space(2) }}>
              <Button title="Save" onPress={saveBook} />
              <Button title="Cancel" variant="ghost" onPress={() => setEdit(null)} />
            </View>
          </>
        )}
      </Panel>
      <Panel>
        <Text style={styles.h2}>Add money in or out</Text>
        <Text style={styles.muted}>Orders, courier payments, expenses, supplier payments and refunds are added by themselves. Use this for everything else.</Text>
        <Chips>{MOVES.map((m) => <Chip key={m.code} label={m.label} on={kind === m.code} onPress={() => setKind(m.code)} />)}</Chips>
        {mv.from && <Chips label="From">{ACCOUNTS.map((a) => <Chip key={a} label={ACC_EN[a]} on={fromAcc === a} onPress={() => setFromAcc(a)} />)}</Chips>}
        {mv.to && <Chips label="Into">{ACCOUNTS.map((a) => <Chip key={a} label={ACC_EN[a]} on={toAcc === a} onPress={() => setToAcc(a)} />)}</Chips>}
        <View style={styles.two}>
          <View style={styles.col}><Field label="Amount (Rs)" required value={amount} onChangeText={(t) => setAmount(t.replace(/\D/g, ''))} keyboardType="number-pad" testID="mv-amount" /></View>
          <View style={styles.col}><Field label="Date (YYYY-MM-DD)" value={day} onChangeText={setDay} /></View>
          <View style={[styles.col, { flexGrow: 2 }]}><Field label="Note" value={note} onChangeText={setNote} /></View>
        </View>
        <Button title="Save" loading={busy} onPress={addMove} testID="mv-save" />
      </Panel>
      <Panel>
        <Text style={styles.h2}>Every entry ({c.entries.length})</Text>
        {c.entries.length === 0 ? <Text style={styles.muted}>No money moved in this period.</Text> : c.entries.slice(0, 300).map((e, i) => (
          <View key={i} style={styles.exp}>
            <Text style={{ width: 92, color: colors.muted, fontSize: 13 }}>{e.on_date}</Text>
            <Text style={{ flex: 1, color: colors.text }}>{KIND_EN[e.kind] ?? e.kind}{e.ref ? ` · ${e.ref}` : ''}{e.note ? ` · ${e.note}` : ''}
              <Text style={{ color: colors.muted }}> · {ACC_EN[e.account] ?? e.account}</Text></Text>
            <Text style={{ fontWeight: '700', color: e.amount < 0 ? colors.danger : colors.success }}>{e.amount < 0 ? `− ${money(-e.amount)}` : `+ ${money(e.amount)}`}</Text>
          </View>
        ))}
        {c.entries.length > 300 && <Text style={styles.muted}>Showing 300 of {c.entries.length}. Download Excel for all.</Text>}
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
  cbRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#F0ECE4', paddingVertical: space(1.5) },
  cbCell: { flex: 1, color: colors.text, fontSize: 13.5 },
  cbHead: { color: colors.muted, fontWeight: '700', fontSize: 12.5 },
  cbNum: { textAlign: 'right', fontVariant: ['tabular-nums'] },
  exp: { flexDirection: 'row', gap: space(3), alignItems: 'center', paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border },
});
