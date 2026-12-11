import { router } from 'expo-router';
import { type ReactNode } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n, useTr } from '../lib/i18n';
import {
  cartCount, firstImage, money, PAYMENT_METHODS, percentOff, pname, STATUS_LABEL, useCart,
  type OrderStatus, type PaymentMethod, type ShopProduct, type ShopSettings,
} from '../lib/shop';
import { colors, radius, shadow, space } from '../lib/theme';
import { Icon } from './kit';

export const shopColors = { maroon: '#7B1E3A', gold: '#B8901F', rose: '#FBEFF2', soft: '#FFF9F0' };

// Wider page than the rest of the app, so products show in a grid on computers.
export function ShopScreen({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: shopColors.soft }} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <View style={{ width: '100%', maxWidth: 1100, alignSelf: 'center', paddingHorizontal: space(4), paddingVertical: space(4), gap: space(4) }}>
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// Columns and card width for the product grid at the current screen width.
export function useGrid() {
  const { width } = useWindowDimensions();
  const inner = Math.min(width, 1100) - space(8);
  const cols = inner < 560 ? 2 : inner < 860 ? 3 : 4;
  const gap = space(3);
  return { cols, gap, cardWidth: Math.floor((inner - gap * (cols - 1)) / cols) };
}

// Header on every shop page: Zaujyn logo (home), "Shop", cart with count, language.
export function ShopBar({ back }: { back?: boolean }) {
  const { lang, setLang, t } = useI18n();
  const tr = useTr();
  const count = cartCount(useCart());
  return (
    <View style={styles.bar}>
      {back ? (
        <Pressable accessibilityRole="button" hitSlop={12} onPress={() => (router.canGoBack() ? router.back() : router.replace('/shop'))}>
          <Text style={styles.link}>{lang === 'ur' ? '→ ' : '← '}{t('back')}</Text>
        </Pressable>
      ) : (
        <Pressable accessibilityRole="link" onPress={() => router.push('/')} style={styles.brandRow}>
          <Image source={require('../../assets/logo-mark.png')} style={styles.logo} accessibilityIgnoresInvertColors />
          <View>
            <Text style={styles.brand}>Zaujyn</Text>
            <Text style={styles.brandSub}>{tr('Shop', 'شاپ')}</Text>
          </View>
        </Pressable>
      )}
      <View style={{ flex: 1 }} />
      <Pressable accessibilityRole="link" accessibilityLabel={tr(`Cart, ${count} items`, `ٹوکری، ${count} چیزیں`)} testID="cart-button"
        onPress={() => router.push('/shop/cart')} style={styles.cart} hitSlop={6}>
        <Icon name="bag-handle-outline" size={20} color={shopColors.maroon} />
        {count > 0 && <View style={styles.badge}><Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text></View>}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Change language / زبان تبدیل کریں"
        onPress={() => setLang(lang === 'en' ? 'ur' : 'en')} style={styles.lang} hitSlop={8}>
        <Text style={styles.langText}>{t('language')}</Text>
      </Pressable>
    </View>
  );
}

export function Price({ p, big }: { p: Pick<ShopProduct, 'price_pkr' | 'compare_at_pkr'>; big?: boolean }) {
  const off = percentOff(p);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
      <Text style={[styles.price, big && { fontSize: 24 }]}>{money(p.price_pkr)}</Text>
      {off > 0 && <Text style={styles.was}>{money(p.compare_at_pkr)}</Text>}
      {off > 0 && <Text style={styles.off}>-{off}%</Text>}
    </View>
  );
}

export function ProductCard({ p, width }: { p: ShopProduct; width: number }) {
  const { lang } = useI18n();
  const tr = useTr();
  const img = firstImage(p);
  return (
    <Pressable accessibilityRole="link" testID={`product-${p.slug}`} onPress={() => router.push(`/shop/p/${p.slug}`)}
      style={[styles.card, { width }]}>
      <View style={[styles.imgBox, { height: width }]}>
        {img ? <Image source={{ uri: img }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityLabel={pname(p, lang)} />
          : <Icon name="gift-outline" size={36} color={shopColors.gold} />}
        {p.stock <= 0 && <View style={styles.soldOut}><Text style={styles.soldOutText}>{tr('Sold out', 'ختم')}</Text></View>}
      </View>
      <View style={{ padding: space(2.5), gap: 4 }}>
        <Text style={styles.name} numberOfLines={2}>{pname(p, lang)}</Text>
        <Price p={p} />
      </View>
    </Pressable>
  );
}

// Cash on delivery works now; the others are visible but greyed out ("Coming soon").
export function PaymentChoice({ settings, value, onChange }: {
  settings: ShopSettings; value: PaymentMethod; onChange: (m: PaymentMethod) => void;
}) {
  const tr = useTr();
  return (
    <View style={{ gap: space(2) }}>
      {PAYMENT_METHODS.map((m) => {
        const on = !!settings[m.flag];
        const sel = value === m.code;
        return (
          <Pressable key={m.code} accessibilityRole="radio" accessibilityState={{ checked: sel, disabled: !on }} disabled={!on}
            testID={`pay-${m.code}`} onPress={() => onChange(m.code)}
            style={[styles.pay, sel && styles.payOn, !on && styles.payOff]}>
            <View style={[styles.radio, sel && { borderColor: shopColors.maroon }]}>{sel && <View style={styles.radioDot} />}</View>
            <View style={{ flex: 1 }}>
              <Text style={styles.payText}>{tr(m.en, m.ur)}</Text>
              {m.code === 'cod' && on && <Text style={styles.payHelp}>{tr('Pay in cash when the parcel arrives.', 'پارسل ملنے پر نقد ادائیگی کریں۔')}</Text>}
            </View>
            {!on && <Text style={styles.soon}>{tr('Coming soon', 'جلد آ رہا ہے')}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
}

export function StatusPill({ status }: { status: OrderStatus }) {
  const tr = useTr();
  const bad = status === 'cancelled' || status === 'returned';
  const done = status === 'delivered';
  return (
    <View style={[styles.pill, { backgroundColor: bad ? colors.dangerBg : done ? colors.successBg : colors.infoBg }]}>
      <Text style={{ fontSize: 12.5, fontWeight: '700', color: bad ? colors.danger : done ? colors.success : colors.primary }}>
        {tr(...STATUS_LABEL[status])}
      </Text>
    </View>
  );
}

export function QtyStepper({ qty, max, onChange }: { qty: number; max: number; onChange: (n: number) => void }) {
  return (
    <View style={styles.stepper}>
      <Pressable accessibilityRole="button" accessibilityLabel="−" onPress={() => onChange(qty - 1)} style={styles.step} hitSlop={6}>
        <Icon name="remove" size={18} color={colors.text} />
      </Pressable>
      <Text style={styles.qty}>{qty}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="+" disabled={qty >= max} onPress={() => onChange(Math.min(max, qty + 1))}
        style={[styles.step, qty >= max && { opacity: 0.35 }]} hitSlop={6}>
        <Icon name="add" size={18} color={colors.text} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: space(2), minHeight: 48 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logo: { width: 32, height: 32 },
  brand: { fontSize: 19, fontWeight: '800', color: shopColors.maroon, letterSpacing: 0.4, lineHeight: 21 },
  brandSub: { fontSize: 11, fontWeight: '800', color: shopColors.gold, letterSpacing: 1.2, textTransform: 'uppercase' },
  link: { fontSize: 15, color: colors.primary, fontWeight: '600' },
  cart: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: shopColors.rose },
  badge: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: shopColors.maroon, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  lang: { paddingHorizontal: space(3), paddingVertical: space(1.5), borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  langText: { fontSize: 14, color: colors.primary, fontWeight: '600' },
  price: { fontSize: 15.5, fontWeight: '800', color: shopColors.maroon },
  was: { fontSize: 13, color: colors.muted, textDecorationLine: 'line-through' },
  off: { fontSize: 12, fontWeight: '800', color: colors.success },
  card: { backgroundColor: '#fff', borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: '#EFE7DA', ...shadow },
  imgBox: { backgroundColor: shopColors.soft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  soldOut: { position: 'absolute', top: 8, left: 8, backgroundColor: 'rgba(28,28,28,0.75)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  soldOutText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  name: { fontSize: 14.5, color: colors.text, fontWeight: '600', minHeight: 38 },
  pay: { flexDirection: 'row', alignItems: 'center', gap: space(3), borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3.5), backgroundColor: '#fff' },
  payOn: { borderColor: shopColors.maroon, backgroundColor: shopColors.rose },
  payOff: { opacity: 0.45 },
  payText: { fontSize: 15, fontWeight: '700', color: colors.text },
  payHelp: { fontSize: 13, color: colors.muted, marginTop: 2 },
  soon: { fontSize: 12, fontWeight: '700', color: colors.muted, backgroundColor: colors.chip, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, overflow: 'hidden' },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: shopColors.maroon },
  pill: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: 999, backgroundColor: '#fff' },
  step: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  qty: { minWidth: 26, textAlign: 'center', fontSize: 15, fontWeight: '700', color: colors.text },
});
