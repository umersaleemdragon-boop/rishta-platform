import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EmptyState, Icon } from '../../../components/kit';
import { Box, Loading, S, ShopButton, ShopScreen, webTitle } from '../../../components/shop';
import { OrderDetails } from '../../../components/ShopOrder';
import { OrderReviews } from '../../../components/ShopReviews';
import { useTr } from '../../../lib/i18n';
import { type OrderView } from '../../../lib/shop';
import { supabase } from '../../../lib/supabase';
import { colors } from '../../../lib/theme';

// zaujyn.com/shop/order/ZS-100001?k=<secret> — the order page. The secret in the link is what
// lets the customer see it, so it works without an account.
export default function OrderPage() {
  const { no, k, new: fresh } = useLocalSearchParams<{ no: string; k?: string; new?: string }>();
  const tr = useTr();
  const [o, setO] = useState<OrderView | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    webTitle(`Order ${no} · Zaujyn Shop`);
    supabase.rpc('shop_order_status', { p_order_no: String(no ?? ''), p_token: String(k ?? '') }).then(({ data, error }) => {
      setFailed(!!error);
      setO((data as OrderView | null) ?? null);
    });
  }, [no, k, attempt]);

  if (o === undefined) return <ShopScreen narrow><Loading /></ShopScreen>;
  if (failed) {
    return <ShopScreen narrow><Box><EmptyState icon="cloud-offline-outline" text={tr('Could not load the order. Please try again.', 'آرڈر لوڈ نہیں ہو سکا۔ دوبارہ کوشش کریں۔')}
      action={<ShopButton title={tr('Try again', 'دوبارہ کوشش کریں')} onPress={() => setAttempt((n) => n + 1)} />} /></Box></ShopScreen>;
  }
  if (!o) {
    return <ShopScreen narrow><Box><EmptyState icon="receipt-outline" text={tr('This order link is not valid. You can find your order with its number and your mobile number.',
      'یہ آرڈر لنک درست نہیں۔ آرڈر نمبر اور موبائل نمبر سے اپنا آرڈر تلاش کریں۔')}
      action={<ShopButton title={tr('Find my order', 'میرا آرڈر تلاش کریں')} onPress={() => router.replace('/shop/track')} />} /></Box></ShopScreen>;
  }
  return (
    <ShopScreen narrow>
      {fresh === '1' && (
        <View style={styles.thanks}>
          <Icon name="checkmark-circle" size={40} color={colors.success} />
          <Text style={styles.thanksTitle}>{tr('Thank you! Your order is placed.', 'شکریہ! آپ کا آرڈر ہو گیا۔')}</Text>
          <Text style={styles.thanksText}>{tr('We will call you soon to confirm it. Keep this page — it shows where your parcel is.',
            'ہم جلد تصدیق کے لیے آپ کو کال کریں گے۔ یہ صفحہ محفوظ رکھیں — اس پر آپ کے پارسل کی صورتحال نظر آئے گی۔')}</Text>
        </View>
      )}
      <OrderDetails o={o} onChange={setO} />
      <OrderReviews o={o} />
      <View style={{ alignItems: 'center' }}><ShopButton kind="plain" title={tr('Continue shopping', 'خریداری جاری رکھیں')} onPress={() => router.replace('/shop')} /></View>
    </ShopScreen>
  );
}

const styles = StyleSheet.create({
  thanks: { alignItems: 'center', gap: 8, backgroundColor: '#E6F4EA', borderRadius: 8, padding: 20, borderWidth: 1, borderColor: '#BFE1C9' },
  thanksTitle: { fontSize: 20, fontWeight: '800', color: S.ok, textAlign: 'center' },
  thanksText: { fontSize: 14.5, color: colors.text, textAlign: 'center', lineHeight: 21 },
});
