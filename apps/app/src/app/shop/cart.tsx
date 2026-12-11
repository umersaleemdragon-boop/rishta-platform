import { router } from 'expo-router';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyState, Icon } from '../../components/kit';
import { QtyStepper, ShopBar, ShopScreen, shopColors } from '../../components/shop';
import { Button } from '../../components/ui';
import { useI18n, useTr } from '../../lib/i18n';
import { SumRow as Row, useCartProducts } from '../../components/ShopCart';
import { cartApi, firstImage, money, pname } from '../../lib/shop';
import { colors, radius, space } from '../../lib/theme';

export default function Cart() {
  const { lang } = useI18n();
  const tr = useTr();
  const { lines, subtotal, shipping, settings, problems, loading } = useCartProducts();

  if (loading) return <ShopScreen><ShopBar back /><ActivityIndicator color={shopColors.maroon} style={{ marginTop: space(10) }} /></ShopScreen>;
  return (
    <ShopScreen>
      <ShopBar back />
      <Text style={styles.h1}>{tr('Your cart', 'آپ کی ٹوکری')}</Text>
      {lines.length === 0 ? (
        <EmptyState icon="bag-handle-outline" text={tr('Your cart is empty.', 'آپ کی ٹوکری خالی ہے۔')}
          action={<Button color={shopColors.maroon} title={tr('Start shopping', 'خریداری شروع کریں')} onPress={() => router.replace('/shop')} />} />
      ) : (
        <>
          {lines.map(({ p, qty }) => {
            const img = firstImage(p);
            const max = Math.max(1, Math.min(p.stock, p.max_per_order));
            return (
              <View key={p.id} style={styles.line}>
                <Pressable onPress={() => router.push(`/shop/p/${p.slug}`)} style={styles.img}>
                  {img ? <Image source={{ uri: img }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <Icon name="gift-outline" size={26} color={shopColors.gold} />}
                </Pressable>
                <View style={{ flex: 1, gap: 6 }}>
                  <Text style={styles.name} numberOfLines={2}>{pname(p, lang)}</Text>
                  <Text style={styles.price}>{money(p.price_pkr)}</Text>
                  {p.stock < qty && (
                    <Text style={styles.warn}>{p.stock <= 0 ? tr('Sold out — please remove', 'ختم ہو گیا — براہِ کرم ہٹا دیں')
                      : tr(`Only ${p.stock} left`, `صرف ${p.stock} باقی`)}</Text>
                  )}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
                    <QtyStepper qty={qty} max={max} onChange={(n) => cartApi.set(p.id, n)} />
                    <Pressable accessibilityRole="button" onPress={() => cartApi.set(p.id, 0)} hitSlop={8}>
                      <Text style={styles.remove}>{tr('Remove', 'ہٹائیں')}</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            );
          })}
          <View style={styles.sum}>
            <Row k={tr('Items', 'چیزیں')} v={money(subtotal)} />
            <Row k={tr('Delivery', 'ڈیلیوری')} v={shipping === 0 ? tr('Free', 'مفت') : money(shipping)} />
            {settings?.free_shipping_over_pkr && subtotal < settings.free_shipping_over_pkr ? (
              <Text style={styles.hint}>{tr(`Add ${money(settings.free_shipping_over_pkr - subtotal)} more for free delivery.`,
                `مفت ڈیلیوری کے لیے ${money(settings.free_shipping_over_pkr - subtotal)} کی مزید خریداری کریں۔`)}</Text>
            ) : null}
            <Row k={tr('Total', 'کل')} v={money(subtotal + shipping)} bold />
          </View>
          <Button testID="checkout" color={shopColors.maroon} disabled={problems.length > 0 || settings?.is_open === false}
            title={tr('Checkout', 'آرڈر کریں')} onPress={() => router.push('/shop/checkout')} />
          <Button variant="ghost" title={tr('Continue shopping', 'خریداری جاری رکھیں')} onPress={() => router.push('/shop')} />
        </>
      )}
    </ShopScreen>
  );
}

const styles = StyleSheet.create({
  h1: { fontSize: 24, fontWeight: '800', color: colors.text },
  line: { flexDirection: 'row', gap: space(3), backgroundColor: '#fff', borderRadius: radius.lg, padding: space(3), borderWidth: 1, borderColor: '#EFE7DA' },
  img: { width: 84, height: 84, borderRadius: radius.md, overflow: 'hidden', backgroundColor: shopColors.soft, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 15, fontWeight: '600', color: colors.text },
  price: { fontSize: 15, fontWeight: '800', color: shopColors.maroon },
  warn: { fontSize: 13, fontWeight: '700', color: colors.danger },
  remove: { color: colors.danger, fontWeight: '600', fontSize: 14 },
  sum: { backgroundColor: '#fff', borderRadius: radius.lg, padding: space(4), gap: space(2), borderWidth: 1, borderColor: '#EFE7DA' },
  hint: { fontSize: 13, color: colors.success },
});
