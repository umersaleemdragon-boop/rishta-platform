import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { EmptyState, Icon } from '../../../components/kit';
import { ShopBar, ShopScreen, shopColors } from '../../../components/shop';
import { OrderDetails } from '../../../components/ShopOrder';
import { Button } from '../../../components/ui';
import { useTr } from '../../../lib/i18n';
import { type OrderView } from '../../../lib/shop';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

// zaujyn.com/shop/order/ZS-100001?k=<secret> — the order page. The secret in the link is what
// lets the customer see it, so it works without an account.
export default function OrderPage() {
  const { no, k, new: fresh } = useLocalSearchParams<{ no: string; k?: string; new?: string }>();
  const tr = useTr();
  const [o, setO] = useState<OrderView | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (Platform.OS === 'web') document.title = `Order ${no} · Zaujyn Shop`;
    supabase.rpc('shop_order_status', { p_order_no: String(no ?? ''), p_token: String(k ?? '') }).then(({ data, error }) => {
      setFailed(!!error);
      setO((data as OrderView | null) ?? null);
    });
  }, [no, k, attempt]);

  if (o === undefined) return <ShopScreen><ShopBar /><ActivityIndicator color={shopColors.maroon} style={{ marginTop: space(10) }} /></ShopScreen>;
  if (failed) {
    return <ShopScreen><ShopBar /><EmptyState icon="cloud-offline-outline" text={tr('Could not load the order. Please try again.', 'آرڈر لوڈ نہیں ہو سکا۔ دوبارہ کوشش کریں۔')}
      action={<Button title={tr('Try again', 'دوبارہ کوشش کریں')} onPress={() => setAttempt((n) => n + 1)} />} /></ShopScreen>;
  }
  if (!o) {
    return <ShopScreen><ShopBar /><EmptyState icon="receipt-outline" text={tr('This order link is not valid. You can find your order with its number and your mobile number.',
      'یہ آرڈر لنک درست نہیں۔ آرڈر نمبر اور موبائل نمبر سے اپنا آرڈر تلاش کریں۔')}
      action={<Button title={tr('Find my order', 'میرا آرڈر تلاش کریں')} onPress={() => router.replace('/shop/track')} />} /></ShopScreen>;
  }
  return (
    <ShopScreen>
      <ShopBar />
      {fresh === '1' && (
        <View style={styles.thanks}>
          <Icon name="checkmark-circle" size={40} color={colors.success} />
          <Text style={styles.thanksTitle}>{tr('Thank you! Your order is placed.', 'شکریہ! آپ کا آرڈر ہو گیا۔')}</Text>
          <Text style={styles.thanksText}>{tr('We will call you soon to confirm it. Keep this page — it shows where your parcel is.',
            'ہم جلد تصدیق کے لیے آپ کو کال کریں گے۔ یہ صفحہ محفوظ رکھیں — اس پر آپ کے پارسل کی صورتحال نظر آئے گی۔')}</Text>
        </View>
      )}
      <OrderDetails o={o} onChange={setO} />
      <Button variant="ghost" title={tr('Continue shopping', 'خریداری جاری رکھیں')} onPress={() => router.replace('/shop')} />
    </ShopScreen>
  );
}

const styles = StyleSheet.create({
  thanks: { alignItems: 'center', gap: space(2), backgroundColor: colors.successBg, borderRadius: radius.lg, padding: space(5) },
  thanksTitle: { fontSize: 20, fontWeight: '800', color: colors.success, textAlign: 'center' },
  thanksText: { fontSize: 14.5, color: colors.text, textAlign: 'center', lineHeight: 21 },
});
