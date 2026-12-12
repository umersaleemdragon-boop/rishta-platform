import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { Image, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Icon } from '../../components/kit';
import { Box, Loading, PaymentChoice, S, ShopButton, ShopScreen } from '../../components/shop';
import { SumRow, useCartProducts } from '../../components/ShopCart';
import { Banner, Field } from '../../components/ui';
import { useI18n, useTr } from '../../lib/i18n';
import {
  cartApi, firstImage, money, pname, rememberOrder, saveCustomer, savedCustomer, shopError,
  type Customer, type OrderView, type PaymentMethod,
} from '../../lib/shop';
import { supabase } from '../../lib/supabase';

const digits = (s: string) => s.replace(/\D/g, '');
const okMobile = (s: string) => /^(0?3\d{9}|923\d{9})$/.test(digits(s));

export default function Checkout() {
  const { lang } = useI18n();
  const tr = useTr();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const { lines, subtotal, shipping, settings, problems, loading } = useCartProducts();
  const [c, setC] = useState<Customer>(savedCustomer);
  const [pay, setPay] = useState<PaymentMethod>('cod');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  if (loading || !settings) return <ShopScreen narrow><Loading /></ShopScreen>;
  if (lines.length === 0) return <Redirect href="/shop/cart" />;

  const set = (k: keyof Customer) => (v: string) => setC((x) => ({ ...x, [k]: v }));
  const errors = {
    name: c.name.trim().length < 2 ? tr('Write your full name', 'اپنا پورا نام لکھیں') : null,
    phone: !okMobile(c.phone) ? tr('Write a mobile number like 03001234567', 'موبائل نمبر اس طرح لکھیں: 03001234567') : null,
    phone_alt: c.phone_alt.trim() && digits(c.phone_alt).length < 10 ? tr('Check this number', 'یہ نمبر چیک کریں') : null,
    city: c.city.trim().length < 2 ? tr('Write your city', 'اپنا شہر لکھیں') : null,
    address: c.address.trim().length < 10 ? tr('Write the full address: house, street, area', 'پورا پتہ لکھیں: مکان، گلی، علاقہ') : null,
  };
  const codFee = pay === 'cod' ? settings.cod_fee_pkr : 0;
  const total = subtotal + shipping + codFee;
  const count = lines.reduce((n, l) => n + l.qty, 0);

  async function place() {
    if (busy) return;
    setTried(true); setErr(null);
    if (Object.values(errors).some(Boolean) || problems.length) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_place_order', {
      p_items: lines.map((l) => ({ product_id: l.id, ...(l.v ? { variant_id: l.v.id } : {}), qty: l.qty })),
      p_customer: { name: c.name.trim(), phone: c.phone, phone_alt: c.phone_alt.trim() || null, city: c.city.trim(),
                    address: c.address.trim(), note: c.note.trim() || null },
      p_payment: pay,
    });
    setBusy(false);
    if (error || !data) { setErr(shopError(error?.message, tr)); return; }
    const o = data as OrderView;
    saveCustomer(c);
    rememberOrder(o.order_no, o.token);
    cartApi.clear();
    router.replace(`/shop/order/${o.order_no}?k=${o.token}&new=1`);
  }

  const fine = <Text style={st.fine}>{tr('We will call you to confirm before sending the parcel.', 'پارسل بھیجنے سے پہلے ہم تصدیق کے لیے کال کریں گے۔')}</Text>;
  const placeBtn = (
    <ShopButton testID="place-order" kind="cart" loading={busy} disabled={!settings.is_open} title={tr('Place your order', 'آرڈر کریں')} onPress={place} />
  );
  const summary = (
    <Box style={wide ? { width: 320 } : { width: '100%' }}>
      {wide && placeBtn}
      {wide && fine}
      {wide && <View style={st.hr} />}
      <Text style={st.h3}>{tr('Order summary', 'آرڈر کا خلاصہ')}</Text>
      <SumRow k={tr(`Items (${count})`, `چیزیں (${count})`)} v={money(subtotal)} />
      <SumRow k={tr('Delivery', 'ڈیلیوری')} v={shipping === 0 ? tr('Free', 'مفت') : money(shipping)} />
      {codFee > 0 && <SumRow k={tr('Cash on delivery charge', 'کیش آن ڈیلیوری چارج')} v={money(codFee)} />}
      <View style={st.hr} />
      <SumRow k={tr('Order total', 'کل رقم')} v={money(total)} bold />
    </Box>
  );

  return (
    <ShopScreen narrow={!wide}>
      <View style={st.top}>
        <Icon name="lock-closed" size={18} color={S.muted} />
        <Text style={st.h1}>{tr('Checkout', 'آرڈر مکمل کریں')}</Text>
        <Text style={st.items}>({count} {tr(count === 1 ? 'item' : 'items', 'چیزیں')})</Text>
      </View>
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: 16, alignItems: 'flex-start' }}>
        <View style={{ flex: wide ? 1 : undefined, width: wide ? undefined : '100%', gap: 16 }}>
          <Box>
            <Step n={1} title={tr('Delivery address', 'ڈیلیوری کا پتہ')} />
            <Field label={tr('Full name', 'پورا نام')} required value={c.name} onChangeText={set('name')} error={tried ? errors.name : null}
              autoComplete="name" testID="co-name" />
            <Field label={tr('Mobile number', 'موبائل نمبر')} required value={c.phone} onChangeText={set('phone')} keyboardType="phone-pad"
              placeholder="03001234567" error={tried ? errors.phone : null} help={tr('We call this number to confirm your order.', 'آرڈر کی تصدیق کے لیے ہم اس نمبر پر کال کریں گے۔')}
              autoComplete="tel" testID="co-phone" />
            <Field label={tr('Another number', 'دوسرا نمبر')} value={c.phone_alt} onChangeText={set('phone_alt')}
              keyboardType="phone-pad" error={tried ? errors.phone_alt : null} />
            <Field label={tr('City', 'شہر')} required value={c.city} onChangeText={set('city')} error={tried ? errors.city : null} testID="co-city" />
            <Field label={tr('Full address', 'پورا پتہ')} required value={c.address} onChangeText={set('address')} multiline
              placeholder={tr('House no., street, area, nearby landmark', 'مکان نمبر، گلی، علاقہ، قریبی نشانی')}
              error={tried ? errors.address : null} autoComplete="street-address" testID="co-address" />
            <Field label={tr('Note for us', 'ہمارے لیے نوٹ')} value={c.note} onChangeText={set('note')} maxLength={500} />
          </Box>
          <Box>
            <Step n={2} title={tr('Payment method', 'ادائیگی کا طریقہ')} />
            <PaymentChoice settings={settings} value={pay} onChange={setPay} />
          </Box>
          <Box>
            <Step n={3} title={tr('Review items', 'چیزیں دیکھ لیں')} />
            {lines.map((l) => {
              const img = firstImage(l.p);
              return (
                <View key={l.key} style={st.item}>
                  <View style={st.img}>{img ? <Image source={{ uri: img }} style={st.photo} resizeMode="contain" /> : <Icon name="image-outline" size={22} color="#B8BDBD" />}</View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={st.name} numberOfLines={2}>{pname(l.p, lang)}</Text>
                    {l.option ? <Text style={st.qty}>{l.option}</Text> : null}
                    <Text style={st.qty}>{tr('Qty', 'تعداد')}: {l.qty}</Text>
                  </View>
                  <Text style={st.price}>{money(l.price * l.qty)}</Text>
                </View>
              );
            })}
          </Box>
        </View>
        {summary}
      </View>
      {problems.length > 0 && <Banner kind="error">{tr('Some items are out of stock. Please go back to your cart.', 'کچھ چیزیں ختم ہیں۔ ٹوکری میں واپس جائیں۔')}</Banner>}
      {err && <Banner kind="error">{err}</Banner>}
      {!wide && <Box>{placeBtn}{fine}</Box>}
    </ShopScreen>
  );
}

function Step({ n, title }: { n: number; title: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={st.stepNo}><Text style={st.stepNoText}>{n}</Text></View>
      <Text style={st.h2}>{title}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  h1: { fontSize: 26, fontWeight: '500', color: S.text },
  items: { color: S.muted, fontSize: 15 },
  h2: { fontSize: 18, fontWeight: '800', color: S.text },
  h3: { fontSize: 17, fontWeight: '800', color: S.text },
  stepNo: { width: 28, height: 28, borderRadius: 14, backgroundColor: S.nav2, alignItems: 'center', justifyContent: 'center' },
  stepNoText: { color: '#fff', fontWeight: '800' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  img: { width: 56, height: 56, borderRadius: 6, backgroundColor: S.soft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  photo: { position: 'absolute', top: 2, left: 2, right: 2, bottom: 2 },
  name: { fontSize: 14.5, color: S.text },
  qty: { fontSize: 13, color: S.muted },
  price: { fontSize: 15, fontWeight: '700', color: S.text },
  hr: { height: 1, backgroundColor: '#E3E6E6' },
  fine: { fontSize: 12.5, color: S.muted, textAlign: 'center' },
});
