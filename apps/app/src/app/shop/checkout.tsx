import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { PaymentChoice, ShopBar, ShopScreen, shopColors } from '../../components/shop';
import { SumRow, useCartProducts } from '../../components/ShopCart';
import { Banner, Button, Field } from '../../components/ui';
import { useI18n, useTr } from '../../lib/i18n';
import {
  cartApi, money, pname, rememberOrder, saveCustomer, savedCustomer, shopError,
  type Customer, type OrderView, type PaymentMethod,
} from '../../lib/shop';
import { supabase } from '../../lib/supabase';
import { colors, radius, space } from '../../lib/theme';

const digits = (s: string) => s.replace(/\D/g, '');
const okMobile = (s: string) => /^(0?3\d{9}|923\d{9})$/.test(digits(s));

export default function Checkout() {
  const { lang } = useI18n();
  const tr = useTr();
  const { lines, subtotal, shipping, settings, problems, loading } = useCartProducts();
  const [c, setC] = useState<Customer>(savedCustomer);
  const [pay, setPay] = useState<PaymentMethod>('cod');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  if (loading || !settings) return <ShopScreen><ShopBar back /><ActivityIndicator color={shopColors.maroon} style={{ marginTop: space(10) }} /></ShopScreen>;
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

  async function place() {
    if (busy) return;
    setTried(true); setErr(null);
    if (Object.values(errors).some(Boolean) || problems.length) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_place_order', {
      p_items: lines.map((l) => ({ product_id: l.id, qty: l.qty })),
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

  return (
    <ShopScreen>
      <ShopBar back />
      <Text style={styles.h1}>{tr('Delivery details', 'ڈیلیوری کی تفصیل')}</Text>
      <View style={styles.box}>
        <Field label={tr('Full name', 'پورا نام')} required value={c.name} onChangeText={set('name')} error={tried ? errors.name : null}
          autoComplete="name" testID="co-name" />
        <Field label={tr('Mobile number', 'موبائل نمبر')} required value={c.phone} onChangeText={set('phone')} keyboardType="phone-pad"
          placeholder="03001234567" error={tried ? errors.phone : null} help={tr('We call this number to confirm your order.', 'آرڈر کی تصدیق کے لیے ہم اس نمبر پر کال کریں گے۔')}
          autoComplete="tel" testID="co-phone" />
        <Field label={tr('Another number', 'دوسرا نمبر')} value={c.phone_alt} onChangeText={set('phone_alt')}
          keyboardType="phone-pad" error={tried ? errors.phone_alt : null} />
        <Field label={tr('City', 'شہر')} required value={c.city} onChangeText={set('city')} error={tried ? errors.city : null}
          testID="co-city" />
        <Field label={tr('Full address', 'پورا پتہ')} required value={c.address} onChangeText={set('address')} multiline
          placeholder={tr('House no., street, area, nearby landmark', 'مکان نمبر، گلی، علاقہ، قریبی نشانی')}
          error={tried ? errors.address : null} autoComplete="street-address" testID="co-address" />
        <Field label={tr('Note for us', 'ہمارے لیے نوٹ')} value={c.note} onChangeText={set('note')} maxLength={500} />
      </View>

      <Text style={styles.h2}>{tr('Payment', 'ادائیگی')}</Text>
      <PaymentChoice settings={settings} value={pay} onChange={setPay} />

      <Text style={styles.h2}>{tr('Your order', 'آپ کا آرڈر')}</Text>
      <View style={styles.box}>
        {lines.map((l) => (
          <View key={l.id} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space(3) }}>
            <Text style={{ flex: 1, color: colors.text }} numberOfLines={2}>{pname(l.p, lang)} × {l.qty}</Text>
            <Text style={{ color: colors.text, fontWeight: '600' }}>{money(l.p.price_pkr * l.qty)}</Text>
          </View>
        ))}
        <View style={styles.hr} />
        <SumRow k={tr('Items', 'چیزیں')} v={money(subtotal)} />
        <SumRow k={tr('Delivery', 'ڈیلیوری')} v={shipping === 0 ? tr('Free', 'مفت') : money(shipping)} />
        {codFee > 0 && <SumRow k={tr('Cash on delivery charge', 'کیش آن ڈیلیوری چارج')} v={money(codFee)} />}
        <SumRow k={tr('Total to pay', 'کل ادائیگی')} v={money(total)} bold />
      </View>
      {problems.length > 0 && <Banner kind="error">{tr('Some items are out of stock. Please go back to your cart.', 'کچھ چیزیں ختم ہیں۔ ٹوکری میں واپس جائیں۔')}</Banner>}
      {err && <Banner kind="error">{err}</Banner>}
      <Button testID="place-order" color={shopColors.maroon} loading={busy} disabled={!settings.is_open}
        title={tr(`Place order · ${money(total)}`, `آرڈر کریں · ${money(total)}`)} onPress={place} />
      <Text style={styles.small}>{tr('After you order, we will call you to confirm before sending the parcel.',
        'آرڈر کے بعد پارسل بھیجنے سے پہلے ہم آپ کو تصدیق کے لیے کال کریں گے۔')}</Text>
    </ShopScreen>
  );
}

const styles = StyleSheet.create({
  h1: { fontSize: 24, fontWeight: '800', color: colors.text },
  h2: { fontSize: 18, fontWeight: '800', color: colors.text, marginTop: space(2) },
  box: { backgroundColor: '#fff', borderRadius: radius.lg, padding: space(4), gap: space(3), borderWidth: 1, borderColor: '#EFE7DA' },
  hr: { height: 1, backgroundColor: colors.border, marginVertical: space(1) },
  small: { fontSize: 13, color: colors.muted, textAlign: 'center' },
});
