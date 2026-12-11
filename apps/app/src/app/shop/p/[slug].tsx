import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { EmptyState, Icon } from '../../../components/kit';
import { Price, QtyStepper, ShopBar, ShopScreen, shopColors } from '../../../components/shop';
import { Banner, Button } from '../../../components/ui';
import { useI18n, useTr } from '../../../lib/i18n';
import { cartApi, imageUrl, pdesc, pname, PRODUCT_COLUMNS, type ShopProduct } from '../../../lib/shop';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

export default function ProductPage() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { lang, isRTL } = useI18n();
  const tr = useTr();
  const { width } = useWindowDimensions();
  const wide = width >= 860;
  const [p, setP] = useState<ShopProduct | null | undefined>(undefined);
  const [img, setImg] = useState(0);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setP(undefined);
    supabase.from('shop_products').select(PRODUCT_COLUMNS).eq('slug', String(slug ?? '')).maybeSingle()
      .then(({ data, error }) => {
        setFailed(!!error);
        setP((data as unknown as ShopProduct) ?? null);
        setImg(0); setQty(1); setAdded(false);
      });
  }, [slug, attempt]);
  useEffect(() => {
    if (Platform.OS === 'web' && p) document.title = `${p.name_en} · Zaujyn Shop`;
  }, [p]);

  if (p === undefined) return <ShopScreen><ShopBar back /><ActivityIndicator color={shopColors.maroon} style={{ marginTop: space(10) }} /></ShopScreen>;
  if (failed) {
    return (
      <ShopScreen><ShopBar back />
        <EmptyState icon="cloud-offline-outline" text={tr('Could not load this product. Please try again.', 'یہ چیز لوڈ نہیں ہو سکی۔ دوبارہ کوشش کریں۔')}
          action={<Button title={tr('Try again', 'دوبارہ کوشش کریں')} onPress={() => setAttempt((n) => n + 1)} />} />
      </ShopScreen>
    );
  }
  if (!p || !p.is_listed) {
    return (
      <ShopScreen><ShopBar back />
        <EmptyState icon="bag-handle-outline" text={tr('This product is not available.', 'یہ چیز دستیاب نہیں۔')}
          action={<Button title={tr('See all products', 'سب چیزیں دیکھیں')} onPress={() => router.replace('/shop')} />} />
      </ShopScreen>
    );
  }

  const imgs = [...(p.shop_product_images ?? [])].sort((a, b) => a.sort - b.sort);
  const max = Math.max(0, Math.min(p.stock, p.max_per_order));
  const box = wide ? 460 : Math.min(width, 1100) - space(8);

  return (
    <ShopScreen>
      <ShopBar back />
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: space(5), alignItems: 'flex-start' }}>
        <View style={{ width: box, gap: space(2) }}>
          <View style={[styles.main, { height: box }]}>
            {imgs[img] ? <Image source={{ uri: imageUrl(imgs[img].storage_path) }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityLabel={pname(p, lang)} />
              : <Icon name="gift-outline" size={56} color={shopColors.gold} />}
          </View>
          {imgs.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
              {imgs.map((m, i) => (
                <Pressable key={m.id} accessibilityRole="button" accessibilityLabel={tr(`Photo ${i + 1}`, `تصویر ${i + 1}`)} onPress={() => setImg(i)}
                  style={[styles.thumb, i === img && { borderColor: shopColors.maroon }]}>
                  <Image source={{ uri: imageUrl(m.storage_path) }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>
        <View style={{ flex: wide ? 1 : undefined, width: wide ? undefined : '100%', gap: space(3) }}>
          <Text style={[styles.name, isRTL && { textAlign: 'right' }]}>{pname(p, lang)}</Text>
          {p.sku ? <Text style={styles.sku}>{tr('Code', 'کوڈ')}: {p.sku}</Text> : null}
          <Price p={p} big />
          <Text style={[styles.stock, { color: p.stock > 0 ? colors.success : colors.danger }]}>
            {p.stock <= 0 ? tr('Sold out', 'ختم ہو گیا') : p.stock <= 3 ? tr(`Only ${p.stock} left`, `صرف ${p.stock} باقی`) : tr('In stock', 'دستیاب')}
          </Text>
          {max > 0 && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
              <Text style={{ color: colors.muted }}>{tr('Quantity', 'تعداد')}</Text>
              <QtyStepper qty={qty} max={max} onChange={(n) => setQty(Math.max(1, n))} />
            </View>
          )}
          {added && <Banner kind="success">{tr('Added to your cart.', 'ٹوکری میں ڈال دیا۔')}</Banner>}
          <Button testID="add-to-cart" color={shopColors.maroon} disabled={max <= 0} title={tr('Add to cart', 'ٹوکری میں ڈالیں')}
            onPress={() => { cartApi.add(p.id, qty, max); setAdded(true); }} />
          {added && <Button variant="secondary" color={shopColors.maroon} title={tr('Go to cart', 'ٹوکری دیکھیں')} onPress={() => router.push('/shop/cart')} />}
          <View style={styles.perks}>
            <Perk icon="cash-outline" text={tr('Cash on delivery', 'کیش آن ڈیلیوری')} />
            <Perk icon="cube-outline" text={tr('Delivered by courier across Pakistan', 'پورے پاکستان میں کورئیر سے ڈیلیوری')} />
          </View>
          {pdesc(p, lang) ? <Text style={[styles.desc, isRTL && { textAlign: 'right' }]}>{pdesc(p, lang)}</Text> : null}
        </View>
      </View>
    </ShopScreen>
  );
}

function Perk({ icon, text }: { icon: 'cash-outline' | 'cube-outline'; text: string }) {
  return <View style={{ flexDirection: 'row', gap: space(2), alignItems: 'center' }}><Icon name={icon} size={18} color={shopColors.gold} /><Text style={{ color: colors.text, fontSize: 14 }}>{text}</Text></View>;
}

const styles = StyleSheet.create({
  main: { width: '100%', borderRadius: radius.lg, overflow: 'hidden', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#EFE7DA' },
  thumb: { width: 68, height: 68, borderRadius: radius.md, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent', backgroundColor: '#fff' },
  name: { fontSize: 24, fontWeight: '800', color: colors.text, lineHeight: 30 },
  sku: { fontSize: 13, color: colors.muted },
  stock: { fontSize: 14, fontWeight: '700' },
  perks: { gap: space(2), backgroundColor: '#fff', borderRadius: radius.md, padding: space(3), borderWidth: 1, borderColor: '#EFE7DA' },
  desc: { fontSize: 15, lineHeight: 23, color: colors.text },
});
