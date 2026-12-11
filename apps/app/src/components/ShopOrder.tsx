import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useTr } from '../lib/i18n';
import { money, shopError, STATUS_LABEL, type OrderStatus, type OrderView } from '../lib/shop';
import { supabase } from '../lib/supabase';
import { colors, radius, space } from '../lib/theme';
import { Icon } from './kit';
import { StatusPill, shopColors } from './shop';
import { SumRow } from './ShopCart';
import { Banner, Button } from './ui';

const STEPS: OrderStatus[] = ['pending', 'confirmed', 'packed', 'shipped', 'delivered'];

// One order as the customer sees it: progress, items, total, courier tracking, cancel while pending.
export function OrderDetails({ o, onChange }: { o: OrderView; onChange: (o: OrderView) => void }) {
  const tr = useTr();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const closed = o.status === 'cancelled' || o.status === 'returned';
  const at = STEPS.indexOf(o.status);

  async function cancel() {
    if (!confirmCancel) { setConfirmCancel(true); return; }
    setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc('shop_cancel_order', { p_order_no: o.order_no, p_token: o.token });
    setBusy(false);
    if (error) { setErr(shopError(error.message, tr)); return; }
    onChange(data as OrderView);
  }

  return (
    <View style={{ gap: space(3) }}>
      <View style={styles.box}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space(2) }}>
          <Text style={styles.no}>{o.order_no}</Text>
          <StatusPill status={o.status} />
        </View>
        <Text style={styles.muted}>{new Date(o.created_at).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' })}</Text>
        {!closed && (
          <View style={{ gap: space(2), marginTop: space(1) }}>
            {STEPS.map((s, i) => (
              <View key={s} style={{ flexDirection: 'row', alignItems: 'center', gap: space(2) }}>
                <View style={[styles.dot, i <= at && styles.dotOn]}>{i <= at && <Icon name="checkmark" size={12} color="#fff" />}</View>
                <Text style={[styles.step, i <= at && { color: colors.text, fontWeight: '700' }]}>{tr(...STATUS_LABEL[s])}</Text>
              </View>
            ))}
          </View>
        )}
        {closed && o.cancel_reason ? <Text style={styles.muted}>{o.cancel_reason}</Text> : null}
        {o.tracking_no ? (
          <View style={styles.track}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>{o.courier ?? tr('Courier', 'کورئیر')} · {o.tracking_no}</Text>
            {o.tracking_url && <Button variant="secondary" title={tr('Track parcel', 'پارسل ٹریک کریں')} onPress={() => Linking.openURL(o.tracking_url!)} />}
          </View>
        ) : null}
      </View>
      <View style={styles.box}>
        {o.items.map((i, n) => (
          <View key={n} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space(3) }}>
            <Text style={{ flex: 1, color: colors.text }}>{i.name} × {i.qty}</Text>
            <Text style={{ color: colors.text, fontWeight: '600' }}>{money(i.unit_price_pkr * i.qty)}</Text>
          </View>
        ))}
        <View style={{ height: 1, backgroundColor: colors.border }} />
        <SumRow k={tr('Items', 'چیزیں')} v={money(o.subtotal_pkr)} />
        <SumRow k={tr('Delivery', 'ڈیلیوری')} v={o.shipping_pkr ? money(o.shipping_pkr) : tr('Free', 'مفت')} />
        {o.cod_fee_pkr > 0 && <SumRow k={tr('Cash on delivery charge', 'کیش آن ڈیلیوری چارج')} v={money(o.cod_fee_pkr)} />}
        <SumRow k={o.payment_method === 'cod' && o.payment_status !== 'paid' ? tr('Pay on delivery', 'ڈیلیوری پر ادائیگی') : tr('Total', 'کل')} v={money(o.total_pkr)} bold />
        <Text style={styles.muted}>{tr(`Deliver to ${o.customer_name}, ${o.city} · mobile ending ${o.phone_last4}`,
          `${o.customer_name}، ${o.city} · موبائل کے آخری ہندسے ${o.phone_last4}`)}</Text>
      </View>
      {err && <Banner kind="error">{err}</Banner>}
      {o.status === 'pending' && (
        <Button variant="danger" loading={busy} title={confirmCancel ? tr('Tap again to cancel the order', 'آرڈر منسوخ کرنے کے لیے دوبارہ دبائیں') : tr('Cancel order', 'آرڈر منسوخ کریں')}
          onPress={cancel} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: '#fff', borderRadius: radius.lg, padding: space(4), gap: space(2), borderWidth: 1, borderColor: '#EFE7DA' },
  no: { fontSize: 20, fontWeight: '800', color: shopColors.maroon, letterSpacing: 0.5 },
  muted: { color: colors.muted, fontSize: 13.5 },
  dot: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  dotOn: { backgroundColor: colors.success, borderColor: colors.success },
  step: { color: colors.muted, fontSize: 14 },
  track: { gap: space(2), backgroundColor: shopColors.soft, borderRadius: radius.md, padding: space(3), marginTop: space(1) },
});
