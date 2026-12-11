import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusPill, ShopBar, ShopScreen } from '../../components/shop';
import { OrderDetails } from '../../components/ShopOrder';
import { Banner, Button, Field } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { useTr } from '../../lib/i18n';
import { deviceOrders, money, rememberOrder, shopError, type OrderView } from '../../lib/shop';
import { supabase } from '../../lib/supabase';
import { colors, radius, space } from '../../lib/theme';

// Find an order: orders placed on this phone, orders of the logged-in account, or order number + mobile.
export default function Track() {
  const tr = useTr();
  const { session } = useAuth();
  const [mine, setMine] = useState<OrderView[]>([]);
  const [no, setNo] = useState('');
  const [phone, setPhone] = useState('');
  const [found, setFound] = useState<OrderView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const list: OrderView[] = [];
      for (const d of deviceOrders().slice(0, 10)) {
        const { data } = await supabase.rpc('shop_order_status', { p_order_no: d.no, p_token: d.token });
        if (data) list.push(data as OrderView);
      }
      if (session) {
        const { data } = await supabase.rpc('shop_my_orders');
        for (const o of (data ?? []) as OrderView[]) if (!list.some((x) => x.order_no === o.order_no)) list.push(o);
      }
      if (alive) setMine(list.sort((a, b) => b.created_at.localeCompare(a.created_at)));
    })();
    return () => { alive = false; };
  }, [session]);

  async function find() {
    if (busy || !no.trim() || !phone.trim()) return;
    setBusy(true); setErr(null); setFound(null);
    const { data, error } = await supabase.rpc('shop_track_order', { p_order_no: no.trim(), p_phone: phone.trim() });
    setBusy(false);
    if (error) { setErr(shopError(error.message, tr)); return; }
    if (!data) { setErr(tr('No order found with this number and mobile number.', 'اس آرڈر نمبر اور موبائل نمبر سے کوئی آرڈر نہیں ملا۔')); return; }
    const o = data as OrderView;
    rememberOrder(o.order_no, o.token);
    setFound(o);
  }

  return (
    <ShopScreen>
      <ShopBar back />
      <Text style={styles.h1}>{tr('My orders', 'میرے آرڈر')}</Text>
      {mine.map((o) => (
        <Pressable key={o.order_no} accessibilityRole="link" onPress={() => router.push(`/shop/order/${o.order_no}?k=${o.token}`)} style={styles.row}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.no}>{o.order_no}</Text>
            <Text style={styles.muted}>{new Date(o.created_at).toLocaleDateString('en-PK', { dateStyle: 'medium' })} · {money(o.total_pkr)}</Text>
          </View>
          <StatusPill status={o.status} />
        </Pressable>
      ))}
      <View style={styles.box}>
        <Text style={styles.h2}>{tr('Find an order', 'آرڈر تلاش کریں')}</Text>
        <Field label={tr('Order number', 'آرڈر نمبر')} required value={no} onChangeText={setNo} placeholder="ZS-100001" autoCapitalize="characters" />
        <Field label={tr('Mobile number used for the order', 'آرڈر والا موبائل نمبر')} required value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="03001234567" />
        {err && <Banner kind="error">{err}</Banner>}
        <Button title={tr('Find order', 'آرڈر تلاش کریں')} loading={busy} onPress={find} />
      </View>
      {found && <OrderDetails o={found} onChange={setFound} />}
    </ShopScreen>
  );
}

const styles = StyleSheet.create({
  h1: { fontSize: 24, fontWeight: '800', color: colors.text },
  h2: { fontSize: 17, fontWeight: '800', color: colors.text },
  box: { backgroundColor: '#fff', borderRadius: radius.lg, padding: space(4), gap: space(3), borderWidth: 1, borderColor: '#EFE7DA' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: '#fff', borderRadius: radius.lg, padding: space(4), borderWidth: 1, borderColor: '#EFE7DA' },
  no: { fontSize: 16, fontWeight: '800', color: colors.text },
  muted: { color: colors.muted, fontSize: 13.5 },
});
