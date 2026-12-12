import { router } from 'expo-router';
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { EmptyState, Icon } from '../../components/kit';
import { Box, Loading, QtyStepper, S, ShopButton, ShopScreen } from '../../components/shop';
import { SumRow, useCartProducts } from '../../components/ShopCart';
import { useI18n, useTr } from '../../lib/i18n';
import { cartApi, firstImage, imageUrl, money, pname } from '../../lib/shop';

export default function Cart() {
  const { lang } = useI18n();
  const tr = useTr();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const { lines, subtotal, shipping, settings, problems, loading } = useCartProducts();
  const count = lines.reduce((n, l) => n + l.qty, 0);

  if (loading) return <ShopScreen><Loading /></ShopScreen>;
  if (lines.length === 0) {
    return (
      <ShopScreen>
        <Box pad={24}>
          <Text style={st.h1}>{tr('Your cart', 'آپ کی ٹوکری')}</Text>
          <EmptyState icon="cart-outline" text={tr('Your cart is empty.', 'آپ کی ٹوکری خالی ہے۔')}
            action={<ShopButton title={tr('Start shopping', 'خریداری شروع کریں')} onPress={() => router.replace('/shop')} />} />
        </Box>
      </ShopScreen>
    );
  }

  const blocked = problems.length > 0 || settings?.is_open === false;
  const summary = (
    <Box style={wide ? { width: 300 } : undefined}>
      {settings?.free_shipping_over_pkr ? (
        subtotal >= settings.free_shipping_over_pkr
          ? <View style={st.free}><Icon name="checkmark-circle" size={18} color={S.ok} /><Text style={{ color: S.ok, flex: 1, fontSize: 13.5 }}>{tr('Your order gets FREE delivery.', 'آپ کے آرڈر پر مفت ڈیلیوری ہے۔')}</Text></View>
          : <Text style={st.hint}>{tr(`Add ${money(settings.free_shipping_over_pkr - subtotal)} more for FREE delivery.`,
              `مفت ڈیلیوری کے لیے ${money(settings.free_shipping_over_pkr - subtotal)} کی مزید خریداری کریں۔`)}</Text>
      ) : null}
      <Text style={st.subtotal}>{tr(`Subtotal (${count} ${count === 1 ? 'item' : 'items'}):`, `کل (${count} چیزیں):`)} <Text style={{ fontWeight: '800' }}>{money(subtotal)}</Text></Text>
      <SumRow k={tr('Delivery', 'ڈیلیوری')} v={shipping === 0 ? tr('Free', 'مفت') : money(shipping)} />
      <SumRow k={tr('Total', 'کل')} v={money(subtotal + shipping)} bold />
      <ShopButton testID="checkout" kind="cart" disabled={blocked} title={tr('Proceed to checkout', 'آرڈر کی طرف بڑھیں')}
        onPress={() => router.push('/shop/checkout')} />
      {problems.length > 0 && <Text style={st.warn}>{tr('Some items are out of stock. Please change them first.', 'کچھ چیزیں ختم ہیں۔ پہلے انہیں تبدیل کریں۔')}</Text>}
    </Box>
  );

  return (
    <ShopScreen>
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: 16, alignItems: 'flex-start' }}>
        {!wide && <View style={{ width: '100%' }}>{summary}</View>}
        <Box style={{ flex: wide ? 1 : undefined, width: wide ? undefined : '100%', gap: 0 }}>
          <Text style={st.h1}>{tr('Shopping cart', 'خریداری کی ٹوکری')}</Text>
          <Text style={st.priceCol}>{tr('Price', 'قیمت')}</Text>
          {lines.map(({ p, v, qty, key, price, stock, option }) => {
            const img = (v?.image_id && p.shop_product_images?.find((m) => m.id === v.image_id)?.storage_path
              ? imageUrl(p.shop_product_images.find((m) => m.id === v.image_id)!.storage_path) : null) ?? firstImage(p);
            const max = Math.max(1, Math.min(stock, p.max_per_order));
            return (
              <View key={key} style={st.line}>
                <Pressable accessibilityRole="link" onPress={() => router.push(`/shop/p/${p.slug}`)} style={st.img}>
                  {img ? <Image source={{ uri: img }} style={st.photo} resizeMode="contain" /> : <Icon name="image-outline" size={28} color="#B8BDBD" />}
                </Pressable>
                <View style={{ flex: 1, gap: 6 }}>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Pressable accessibilityRole="link" style={{ flex: 1 }} onPress={() => router.push(`/shop/p/${p.slug}`)}>
                      <Text style={st.name} numberOfLines={2}>{pname(p, lang)}</Text>
                    </Pressable>
                    <Text style={st.price}>{money(price * qty)}</Text>
                  </View>
                  {option ? <Text style={st.option}>{[p.option1_name, p.option2_name].filter(Boolean).join(' / ') || tr('Option', 'انتخاب')}: <Text style={{ fontWeight: '700' }}>{option}</Text></Text> : null}
                  <Text style={[st.stock, { color: stock < qty ? S.warn : S.ok }]}>
                    {stock <= 0 ? tr('Out of stock — please remove', 'ختم ہو گیا — براہِ کرم ہٹا دیں')
                      : stock < qty ? tr(`Only ${stock} left`, `صرف ${stock} باقی`) : tr('In stock', 'دستیاب')}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <QtyStepper qty={qty} max={max} onChange={(n) => cartApi.set(p.id, n, v?.id)} />
                    <Text style={st.sep}>|</Text>
                    <Pressable accessibilityRole="button" onPress={() => cartApi.set(p.id, 0, v?.id)} hitSlop={8}>
                      <Text style={st.action}>{tr('Delete', 'ہٹائیں')}</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            );
          })}
          <Text style={st.footTotal}>{tr(`Subtotal (${count} ${count === 1 ? 'item' : 'items'}):`, `کل (${count} چیزیں):`)} <Text style={{ fontWeight: '800' }}>{money(subtotal)}</Text></Text>
        </Box>
        {wide && summary}
      </View>
      <Pressable accessibilityRole="link" onPress={() => router.push('/shop')}><Text style={st.cont}>‹ {tr('Continue shopping', 'خریداری جاری رکھیں')}</Text></Pressable>
    </ShopScreen>
  );
}

const st = StyleSheet.create({
  h1: { fontSize: 26, fontWeight: '500', color: S.text },
  option: { fontSize: 13.5, color: S.text },
  priceCol: { alignSelf: 'flex-end', color: S.muted, fontSize: 13.5, borderBottomWidth: 1, borderColor: '#E3E6E6', width: '100%', textAlign: 'right', paddingBottom: 6 },
  line: { flexDirection: 'row', gap: 14, paddingVertical: 16, borderBottomWidth: 1, borderColor: '#E3E6E6' },
  img: { width: 110, height: 110, borderRadius: 6, overflow: 'hidden', backgroundColor: S.soft, alignItems: 'center', justifyContent: 'center' },
  photo: { position: 'absolute', top: 4, left: 4, right: 4, bottom: 4 },
  name: { fontSize: 16, color: S.text, lineHeight: 22 },
  price: { fontSize: 17, fontWeight: '800', color: S.text },
  stock: { fontSize: 13, fontWeight: '600' },
  sep: { color: '#D5D9D9' },
  action: { color: S.link, fontSize: 13.5 },
  footTotal: { textAlign: 'right', fontSize: 17, color: S.text, paddingTop: 12 },
  subtotal: { fontSize: 17, color: S.text },
  free: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hint: { fontSize: 13.5, color: S.muted },
  warn: { fontSize: 13, color: S.warn },
  cont: { color: S.link, fontSize: 14, fontWeight: '600' },
});
