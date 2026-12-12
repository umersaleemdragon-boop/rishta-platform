import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Banner } from '../../../components/ui';
import { money } from '../../../lib/shop';
import { STATUS_EN, useShopRole } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Dash = {
  by_status: Record<string, number>; today_orders: number; today_sales_pkr: number | null; month_sales_pkr: number | null;
  cod_to_collect_pkr: number | null; products_listed: number; low_stock: { id: string; name: string; stock: number }[]; open_pos?: number | null;
};

export default function ShopDashboard() {
  const role = useShopRole();
  const [d, setD] = useState<Dash | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useFocusEffect(useCallback(() => {
    supabase.rpc('shop_admin_dashboard').then(({ data, error }) => { if (error) setErr(error.message); else setD(data as Dash); });
  }, []));
  const n = (s: string) => d?.by_status?.[s] ?? 0;
  const money_ = role === 'owner' || role === 'accountant';
  const ops = role !== 'accountant';
  const go = (href: string) => (ops ? () => router.push(href as never) : undefined);
  return (
    <>
      <PageTitle title="Shop dashboard" sub={money_ ? 'Orders, sales and stock at a glance' : 'Orders and stock at a glance'} />
      {err && <Banner kind="error">{err}</Banner>}
      <View style={styles.grid}>
        <Stat label="New orders to confirm" value={n('pending')} tone="warn" onPress={go('/shop-admin/orders?s=pending')} />
        <Stat label="To pack" value={n('confirmed')} onPress={go('/shop-admin/orders?s=confirmed')} />
        <Stat label="To hand to courier" value={n('packed')} onPress={go('/shop-admin/orders?s=packed')} />
        <Stat label="With courier" value={n('shipped')} onPress={go('/shop-admin/orders?s=shipped')} />
        <Stat label="Orders today" value={d?.today_orders ?? 0} />
        {ops && role !== 'packer' && <Stat label="Products on sale" value={d?.products_listed ?? 0} onPress={() => router.push('/shop-admin/products')} />}
        {money_ && <Stat label="Sales today" value={money(d?.today_sales_pkr)} />}
        {money_ && <Stat label="Sales this month" value={money(d?.month_sales_pkr)} onPress={() => router.push('/shop-admin/accounts')} />}
        {money_ && <Stat label="Cash still with couriers" value={money(d?.cod_to_collect_pkr)} onPress={role === 'owner' ? () => router.push('/shop-admin/couriers') : undefined} />}
        {role === 'owner' && <Stat label="Purchases on the way" value={d?.open_pos ?? 0} onPress={() => router.push('/shop-admin/purchases' as never)} />}
        {money_ && <Stat label="Reports and charts" value="→" onPress={() => router.push('/shop-admin/reports' as never)} />}
        {ops && role !== 'packer' && <Stat label="Take a WhatsApp / phone order" value="+" onPress={() => router.push('/shop-admin/order')} />}
      </View>
      {ops && role !== 'packer' && (
        <Panel>
          <Text style={styles.h2}>Low stock</Text>
          {(d?.low_stock ?? []).length === 0 ? <Text style={styles.muted}>Nothing is running low.</Text> : d!.low_stock.map((p) => (
            <Pressable key={p.id} onPress={() => router.push(`/shop-admin/product/${p.id}`)} style={styles.row}>
              <Text style={{ flex: 1, color: colors.text }}>{p.name}</Text>
              <Text style={{ fontWeight: '800', color: p.stock === 0 ? colors.danger : '#8A5A00' }}>{p.stock === 0 ? 'Sold out' : `${p.stock} left`}</Text>
            </Pressable>
          ))}
        </Panel>
      )}
      <Panel>
        <Text style={styles.h2}>All orders by status</Text>
        {Object.keys(STATUS_EN).map((s) => (
          <Pressable key={s} disabled={!ops} onPress={() => router.push(`/shop-admin/orders?s=${s}`)} style={styles.row}>
            <Text style={{ flex: 1, color: colors.text }}>{STATUS_EN[s]}</Text><Text style={{ fontWeight: '700' }}>{n(s)}</Text>
          </Pressable>
        ))}
      </Panel>
    </>
  );
}

function Stat({ label, value, tone, onPress }: { label: string; value: number | string; tone?: 'warn'; onPress?: () => void }) {
  return (
    <Pressable disabled={!onPress} onPress={onPress} style={[styles.stat, tone === 'warn' && Number(value) > 0 && { borderColor: '#E3B341', backgroundColor: '#FFF8E6' }]}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  stat: { minWidth: 170, flexGrow: 1, flexBasis: 170, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4), gap: 4 },
  statValue: { fontSize: 24, fontWeight: '800', color: colors.primary },
  statLabel: { fontSize: 13, color: colors.muted },
  h2: { fontSize: 17, fontWeight: '800', color: colors.text },
  muted: { color: colors.muted },
  row: { flexDirection: 'row', gap: space(3), paddingVertical: space(2), borderTopWidth: 1, borderTopColor: colors.border },
});
