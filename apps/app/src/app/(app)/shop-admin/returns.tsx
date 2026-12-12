import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { a, Chip, H2, Muted, Stat, Stats, TableRow } from '../../../components/shopAdminUi';
import { Banner, Field } from '../../../components/ui';
import { money } from '../../../lib/shop';
import { adminShopError, isDate, pkDate, REASON_EN, RETURN_KIND_EN } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, space } from '../../../lib/theme';

type Stats = {
  sent: number; returned_full: number; with_return: number; rto: number; customer_returns: number; exchanges: number;
  return_courier_pkr: number; refunds_pkr: number; by_reason: Record<string, number>;
  by_city: { city: string; sent: number; returned: number; rate: number }[];
  by_customer: { id: string; name: string; phone: string; is_blocked: boolean; sent: number; returned: number }[];
};
type Ret = { id: string; kind: string; reason_code: string; note: string | null; refund_pkr: number; return_courier_cost_pkr: number; created_at: string;
  shop_orders: { order_no: string; customer_name: string; city: string } | null };
const daysAgo = (n: number) => pkDate(new Date(Date.now() - n * 86400000));

export default function ShopReturns() {
  const [preset, setPreset] = useState('30');
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(pkDate());
  const [s, setS] = useState<Stats | null>(null);
  const [list, setList] = useState<Ret[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isDate(from) || !isDate(to)) return;
    setErr(null);
    const [st, ls] = await Promise.all([
      supabase.rpc('shop_admin_return_stats', { p_from: from, p_to: to }),
      supabase.from('shop_returns').select('id,kind,reason_code,note,refund_pkr,return_courier_cost_pkr,created_at,shop_orders!shop_returns_order_id_fkey(order_no,customer_name,city)')
        .gte('created_at', `${from}T00:00:00+05:00`).lte('created_at', `${to}T23:59:59+05:00`).order('created_at', { ascending: false }).limit(200),
    ]);
    if (st.error) { setErr(adminShopError(st.error.message)); return; }
    setS(st.data as Stats); setList((ls.data ?? []) as unknown as Ret[]);
  }, [from, to]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const pick = (k: string, days: number) => { setPreset(k); setFrom(daysAgo(days)); setTo(pkDate()); };
  const rate = s && s.sent ? Math.round((s.with_return / s.sent) * 100) : 0;
  const reasons = s ? Object.entries(s.by_reason).sort((x, y) => y[1] - x[1]) : [];

  return (
    <>
      <PageTitle title="Returns" sub="Parcels that came back and customer returns. Watch the cities and customers with many returns." />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
        <Chip label="Last 7 days" on={preset === '7'} onPress={() => pick('7', 7)} />
        <Chip label="Last 30 days" on={preset === '30'} onPress={() => pick('30', 30)} />
        <Chip label="Last 90 days" on={preset === '90'} onPress={() => pick('90', 90)} />
        <Chip label="Last 12 months" on={preset === '365'} onPress={() => pick('365', 365)} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(3) }}>
        <View style={{ flexGrow: 1, flexBasis: 180 }}><Field label="From (YYYY-MM-DD)" value={from} onChangeText={(t) => { setPreset(''); setFrom(t); }} /></View>
        <View style={{ flexGrow: 1, flexBasis: 180 }}><Field label="To (YYYY-MM-DD)" value={to} onChangeText={(t) => { setPreset(''); setTo(t); }} /></View>
      </View>
      {err && <Banner kind="error">{err}</Banner>}
      {s && (
        <>
          <Stats>
            <Stat label="Orders sent" value={String(s.sent)} />
            <Stat label="Return rate" value={`${rate}%`} tone={rate >= 20 ? 'bad' : undefined} sub={`${s.with_return} order(s) with a return`} />
            <Stat label="Came back undelivered" value={String(s.rto)} tone={s.rto ? 'bad' : undefined} />
            <Stat label="Customer returns / exchanges" value={`${s.customer_returns} / ${s.exchanges}`} />
            <Stat label="Return courier charges" value={money(s.return_courier_pkr)} />
            <Stat label="Refunds" value={money(s.refunds_pkr)} />
          </Stats>
          <Panel>
            <H2>Why</H2>
            {reasons.length === 0 ? <Muted>No returns in this period.</Muted> : reasons.map(([k, n]) => (
              <TableRow key={k} cells={[REASON_EN[k] ?? k, String(n)]} widths={[3, 1]} />
            ))}
          </Panel>
          <Panel>
            <H2>By city</H2>
            <TableRow head cells={['City', 'Sent', 'With return', 'Rate']} widths={[3, 1, 1, 1]} />
            {s.by_city.length === 0 ? <Muted>No parcels sent in this period.</Muted> : s.by_city.map((c) => (
              <TableRow key={c.city} cells={[c.city, String(c.sent), String(c.returned),
                <Text key="r" style={{ textAlign: 'right', fontWeight: '700', color: c.rate >= 25 ? colors.danger : colors.text }}>{c.rate}%</Text>]} widths={[3, 1, 1, 1]} />
            ))}
          </Panel>
          <Panel>
            <H2>Customers with returns</H2>
            {s.by_customer.length === 0 ? <Muted>None.</Muted> : s.by_customer.map((c) => (
              <Pressable key={c.id} onPress={() => router.push(`/shop-admin/customers?id=${c.id}` as never)} accessibilityRole="link">
                <TableRow cells={[`${c.name} · ${c.phone}${c.is_blocked ? ' · blocked' : ''}`, `${c.returned} of ${c.sent}`]} widths={[3, 1]} />
              </Pressable>
            ))}
          </Panel>
        </>
      )}
      <Panel>
        <H2>All returns</H2>
        {list.length === 0 ? <Muted>No returns in this period.</Muted> : list.map((r) => (
          <Pressable key={r.id} onPress={() => r.shop_orders && router.push(`/shop-admin/orders?q=${r.shop_orders.order_no}` as never)} accessibilityRole="link"
            style={{ paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border, gap: 2 }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>{r.shop_orders?.order_no} · {r.shop_orders?.customer_name} · {r.shop_orders?.city}</Text>
            <Text style={a.muted}>{new Date(r.created_at).toLocaleDateString('en-PK', { day: 'numeric', month: 'short' })} · {RETURN_KIND_EN[r.kind]} · {REASON_EN[r.reason_code]}
              {r.refund_pkr ? ` · refund ${money(r.refund_pkr)}` : ''}{r.return_courier_cost_pkr ? ` · courier ${money(r.return_courier_cost_pkr)}` : ''}{r.note ? ` · ${r.note}` : ''}</Text>
          </Pressable>
        ))}
      </Panel>
    </>
  );
}
