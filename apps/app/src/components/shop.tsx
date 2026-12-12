import { router, useGlobalSearchParams, usePathname } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../lib/auth';
import { useI18n, useTr } from '../lib/i18n';

import {
  captureCampaign, cartApi, cartCount, firstImage, hasOptions, money, PAYMENT_METHODS, percentOff, pname, shownPrice, STATUS_LABEL, useCart,
  type OrderStatus, type PaymentMethod, type ShopCategory, type ShopProduct, type ShopSettings,
} from '../lib/shop';
import { supabase } from '../lib/supabase';
import { colors } from '../lib/theme';
import { Icon, type IconName } from './kit';

// Zaujyn Shop has its own store look (different from the rishta site): a dark navy top bar with a
// big search box, a category bar, light grey page, white product cards, yellow / orange buy buttons.
export const S = {
  nav: '#0F1B2D', nav2: '#1E2D45', nav3: '#2B3D59', navMuted: '#C9D1DD',
  page: '#EAEDED', card: '#FFFFFF', line: '#D5D9D9', soft: '#F7F8F8',
  text: '#0F1111', muted: '#565959', link: '#0A6A8F',
  yellow: '#FFCE3A', yellowEdge: '#F0B800', orange: '#FFA126', orangeEdge: '#E88A0C',
  gold: '#F5B83D', deal: '#CC0C39', ok: '#067D62', warn: '#B12704', star: '#DE7921',
};
// kept for the shop admin / older imports
export const shopColors = { maroon: S.nav, gold: S.gold, rose: '#FFF6DB', soft: S.page };

export const MAX_W = 1280;

// ----------------------------------------------------------- shared data ----
// Categories, settings and "is this person shop staff" are loaded once and shared by every shop page.
type ShopMeta = { cats: ShopCategory[]; settings: ShopSettings | null; staff: boolean };
let meta: ShopMeta = { cats: [], settings: null, staff: false };
let metaLoaded = false;
const listeners = new Set<() => void>();
const setMeta = (m: Partial<ShopMeta>) => { meta = { ...meta, ...m }; listeners.forEach((l) => l()); };
export function reloadShopMeta() {
  metaLoaded = true;
  supabase.from('shop_categories').select('*').eq('is_active', true).order('sort')
    .then(({ data }) => { if (data) setMeta({ cats: data as ShopCategory[] }); });
  supabase.from('shop_settings').select('*').maybeSingle()
    .then(({ data }) => { if (data) setMeta({ settings: data as ShopSettings }); });
}
export function useShopMeta(): ShopMeta {
  if (!metaLoaded) reloadShopMeta();
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => meta, () => meta);
}
function useStaffCheck() {
  const { session } = useAuth();
  useEffect(() => {
    if (!session) { setMeta({ staff: false }); return; }
    supabase.rpc('shop_my_role').then(({ data }) => setMeta({ staff: !!data }));
  }, [session]);
}

export const catName = (c: ShopCategory, lang: string) => (lang === 'ur' && c.name_ur ? c.name_ur : c.name_en);
const CAT_ICONS: Record<string, IconName> = {
  wedding: 'rose-outline', clothes: 'shirt-outline', jewellery: 'diamond-outline', gifts: 'gift-outline', toys: 'happy-outline',
};
const CAT_TINTS = ['#FDECD2', '#E3F0FB', '#F7E3EC', '#E6F4EA', '#FFF4CC', '#ECE6FA'];
export const catIcon = (slug: string): IconName => CAT_ICONS[slug] ?? 'pricetag-outline';
export const catTint = (i: number) => CAT_TINTS[i % CAT_TINTS.length];

// --------------------------------------------------------------- layout ----
export function useGrid() {
  const { width } = useWindowDimensions();
  const pad = width < 600 ? 12 : 20;
  const inner = Math.min(width, MAX_W) - pad * 2;
  const cols = inner < 520 ? 2 : inner < 820 ? 3 : inner < 1100 ? 4 : 5;
  const gap = width < 600 ? 8 : 14;
  return { cols, gap, pad, cardWidth: Math.floor((inner - gap * (cols - 1)) / cols) };
}

// Every shop page: fixed top bar (logo, search, orders, cart), category bar, page body, store footer.
let campaignChecked = false;
export function ShopScreen({ children, narrow }: { children: ReactNode; narrow?: boolean }) {
  const { pad } = useGrid();
  const scroll = useRef<ScrollViewInstance>(null);
  useStaffCheck();
  // remember a campaign link (?utm_source=…) the visitor arrived with
  useEffect(() => { if (!campaignChecked) { campaignChecked = true; captureCampaign(); } }, []);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: S.nav }} edges={['top']}>
      <ShopHeader />
      <ScrollView ref={scroll} style={{ flex: 1, backgroundColor: S.page }} contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled">
        <CategoryBar />
        <View style={{ flexGrow: 1, width: '100%', maxWidth: narrow ? 1000 : MAX_W, alignSelf: 'center', paddingHorizontal: pad,
          paddingTop: 16, paddingBottom: 32, gap: 16 }}>
          {children}
        </View>
        <ShopFooter onTop={() => scroll.current?.scrollTo({ y: 0, animated: true })} />
      </ScrollView>
    </SafeAreaView>
  );
}

function ShopHeader() {
  const { lang, setLang, t } = useI18n();
  const tr = useTr();
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const count = cartCount(useCart());
  const params = useGlobalSearchParams<{ q?: string }>();
  const path = usePathname();
  const [q, setQ] = useState(typeof params.q === 'string' ? params.q : '');
  useEffect(() => { if (path === '/shop') setQ(typeof params.q === 'string' ? params.q : ''); }, [params.q, path]);

  function search() {
    const s = q.trim().slice(0, 60);
    if (path === '/shop') router.setParams({ q: s || undefined, cat: undefined, deals: undefined });
    else router.push(s ? `/shop?q=${encodeURIComponent(s)}` : '/shop');
  }

  const searchBox = (
    <View style={[h.search, wide && { flex: 1 }]}>
      <TextInput value={q} onChangeText={setQ} onSubmitEditing={search} returnKeyType="search"
        placeholder={tr('Search Zaujyn Shop', 'زوجین شاپ میں تلاش کریں')} placeholderTextColor="#767676"
        style={h.searchInput} accessibilityLabel={tr('Search products', 'چیزیں تلاش کریں')} testID="shop-search" />
      <Pressable accessibilityRole="button" accessibilityLabel={tr('Search', 'تلاش')} onPress={search} style={h.searchBtn}>
        <Icon name="search" size={20} color={S.text} />
      </Pressable>
    </View>
  );

  return (
    <View style={h.wrap}>
      <View style={[h.row, { maxWidth: MAX_W, paddingHorizontal: wide ? 20 : 12 }]}>
        <Pressable accessibilityRole="link" accessibilityLabel="Zaujyn Shop" onPress={() => router.push('/shop')} style={h.brand}>
          <Image source={require('../../assets/logo-mark.png')} style={h.logo} accessibilityIgnoresInvertColors />
          <View>
            <Text style={h.brandName}>zaujyn</Text>
            <Text style={h.brandShop}>shop</Text>
          </View>
        </Pressable>
        {wide ? searchBox : <View style={{ flex: 1 }} />}
        <Pressable accessibilityRole="button" accessibilityLabel="Change language / زبان تبدیل کریں"
          onPress={() => setLang(lang === 'en' ? 'ur' : 'en')} style={h.navBtn} hitSlop={6}>
          {wide && <Text style={h.navSmall}>{tr('Language', 'زبان')}</Text>}
          <Text style={h.navBig}>{t('language')}</Text>
        </Pressable>
        <Pressable accessibilityRole="link" onPress={() => router.push('/shop/track')} style={h.navBtn} hitSlop={6}>
          {wide ? (
            <>
              <Text style={h.navSmall}>{tr('Track', 'ٹریک')}</Text>
              <Text style={h.navBig}>{tr('My orders', 'میرے آرڈر')}</Text>
            </>
          ) : <Icon name="receipt-outline" size={22} color="#fff" />}
        </Pressable>
        <Pressable accessibilityRole="link" accessibilityLabel={tr(`Cart, ${count} items`, `ٹوکری، ${count} چیزیں`)} testID="cart-button"
          onPress={() => router.push('/shop/cart')} style={[h.navBtn, h.cart]} hitSlop={6}>
          <View>
            <Icon name="cart-outline" size={28} color="#fff" />
            <View style={h.badge}><Text style={h.badgeText}>{count > 99 ? '99+' : count}</Text></View>
          </View>
          {wide && <Text style={h.navBig}>{tr('Cart', 'ٹوکری')}</Text>}
        </Pressable>
      </View>
      {!wide && <View style={{ paddingHorizontal: 12, paddingBottom: 10 }}>{searchBox}</View>}
    </View>
  );
}

function CategoryBar() {
  const { lang } = useI18n();
  const tr = useTr();
  const { cats, staff } = useShopMeta();
  const params = useGlobalSearchParams<{ cat?: string; deals?: string; q?: string }>();
  const path = usePathname();
  const onHome = path === '/shop';
  const go = (p: { cat?: string; deals?: string }) => {
    if (onHome) router.setParams({ cat: p.cat, deals: p.deals, q: undefined });
    else router.push(p.cat ? `/shop?cat=${p.cat}` : p.deals ? '/shop?deals=1' : '/shop');
  };
  const active = (on: boolean) => (on ? h.catOn : null);
  return (
    <View style={{ backgroundColor: S.nav2 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 8, minWidth: '100%', maxWidth: MAX_W, alignSelf: 'center' }}>
        <Pressable accessibilityRole="link" onPress={() => go({})} style={[h.cat, active(onHome && !params.cat && !params.deals && !params.q)]}>
          <Icon name="menu" size={18} color="#fff" />
          <Text style={h.catText}>{tr('All', 'سب')}</Text>
        </Pressable>
        <Pressable accessibilityRole="link" onPress={() => go({ deals: '1' })} style={[h.cat, active(onHome && params.deals === '1')]}>
          <Text style={h.catText}>{tr("Today's deals", 'آج کی آفرز')}</Text>
        </Pressable>
        {cats.map((c) => (
          <Pressable key={c.id} accessibilityRole="link" onPress={() => go({ cat: c.slug })} style={[h.cat, active(onHome && params.cat === c.slug)]}>
            <Text style={h.catText}>{catName(c, lang)}</Text>
          </Pressable>
        ))}
        <Pressable accessibilityRole="link" onPress={() => router.push('/shop/track')} style={h.cat}>
          <Text style={h.catText}>{tr('Track order', 'آرڈر ٹریک کریں')}</Text>
        </Pressable>
        {staff && (
          <Pressable accessibilityRole="link" onPress={() => router.push('/shop-admin')} style={[h.cat, h.admin]} testID="shop-admin-link">
            <Icon name="storefront-outline" size={16} color={S.text} />
            <Text style={[h.catText, { color: S.text }]}>{tr('Shop admin', 'شاپ ایڈمن')}</Text>
          </Pressable>
        )}
      </ScrollView>
    </View>
  );
}

function ShopFooter({ onTop }: { onTop: () => void }) {
  const tr = useTr();
  const { lang } = useI18n();
  const { cats, settings } = useShopMeta();
  const { width } = useWindowDimensions();
  const link = (label: string, to: string) => (
    <Pressable key={to + label} accessibilityRole="link" onPress={() => router.push(to as never)}><Text style={f.link}>{label}</Text></Pressable>
  );
  return (
    <View>
      <Pressable accessibilityRole="button" onPress={onTop} style={f.top}><Text style={f.topText}>{tr('Back to top', 'اوپر جائیں')}</Text></Pressable>
      <View style={{ backgroundColor: S.nav2 }}>
        <View style={[f.cols, { maxWidth: MAX_W, flexDirection: width >= 700 ? 'row' : 'column' }]}>
          <View style={f.col}>
            <Text style={f.head}>{tr('Shop by category', 'زمرے')}</Text>
            {cats.map((c) => link(catName(c, lang), `/shop?cat=${c.slug}`))}
          </View>
          <View style={f.col}>
            <Text style={f.head}>{tr('Your orders', 'آپ کے آرڈر')}</Text>
            {link(tr('Track my order', 'میرا آرڈر ٹریک کریں'), '/shop/track')}
            {link(tr('Your cart', 'آپ کی ٹوکری'), '/shop/cart')}
          </View>
          <View style={f.col}>
            <Text style={f.head}>{tr('How we deliver', 'ڈیلیوری کیسے ہوتی ہے')}</Text>
            <Text style={f.text}>{tr('Cash on delivery all over Pakistan', 'پورے پاکستان میں کیش آن ڈیلیوری')}</Text>
            <Text style={f.text}>{tr('We call you to confirm every order', 'ہر آرڈر کی تصدیق کے لیے ہم کال کرتے ہیں')}</Text>
            <Text style={f.text}>{tr('Sent by trusted couriers', 'قابلِ اعتماد کورئیر سے ترسیل')}</Text>
            {settings?.whatsapp ? <Text style={f.text}>WhatsApp: {settings.whatsapp}</Text> : null}
          </View>
          <View style={f.col}>
            <Text style={f.head}>Zaujyn</Text>
            {link(tr('Zaujyn rishtas', 'زوجین رشتے'), '/')}
          </View>
        </View>
      </View>
      <View style={f.bottom}>
        <Image source={require('../../assets/logo-mark.png')} style={{ width: 26, height: 26 }} accessibilityIgnoresInvertColors />
        <Text style={f.copy}>© {new Date().getFullYear()} Zaujyn Shop</Text>
      </View>
    </View>
  );
}

// -------------------------------------------------------------- pieces ----
export function Box({ children, style, pad = 16 }: { children: ReactNode; style?: object; pad?: number }) {
  return <View style={[{ backgroundColor: S.card, borderRadius: 8, padding: pad, gap: 12, borderWidth: 1, borderColor: '#E3E6E6' }, style]}>{children}</View>;
}

export function ShopButton({ title, onPress, kind = 'cart', disabled, loading, testID, small, icon }: {
  title: string; onPress?: () => void; kind?: 'cart' | 'buy' | 'dark' | 'plain'; disabled?: boolean; loading?: boolean;
  testID?: string; small?: boolean; icon?: IconName;
}) {
  const off = disabled || loading;
  const look = kind === 'cart' ? { backgroundColor: S.yellow, borderColor: S.yellowEdge }
    : kind === 'buy' ? { backgroundColor: S.orange, borderColor: S.orangeEdge }
    : kind === 'dark' ? { backgroundColor: S.nav2, borderColor: S.nav2 }
    : { backgroundColor: '#fff', borderColor: S.line };
  const fg = kind === 'dark' ? '#fff' : S.text;
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [b.btn, small && b.small, look, pressed && !off && { opacity: 0.85 }, off && { opacity: 0.5 }]}>
      {loading ? <ActivityIndicator color={fg} /> : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {icon && <Icon name={icon} size={small ? 15 : 18} color={fg} />}
          <Text style={[b.text, small && { fontSize: 13 }, { color: fg }]}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

// "Rs 2,000" in store style: small currency, large number; old price struck through; discount in red.
export function Price({ p, big, inline }: { p: Pick<ShopProduct, 'price_pkr' | 'compare_at_pkr'>; big?: boolean; inline?: boolean }) {
  const tr = useTr();
  const off = percentOff(p);
  const num = money(p.price_pkr).replace('Rs ', '');
  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
        {off > 0 && big && <Text style={[pr.off, { fontSize: 26, lineHeight: 32 }]}>-{off}%</Text>}
        <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
          <Text style={[pr.cur, big && { fontSize: 14, marginTop: 4 }]}>Rs</Text>
          <Text style={[pr.num, big && { fontSize: 30, lineHeight: 34 }]}>{num}</Text>
        </View>
        {off > 0 && inline && <Text style={pr.was}>{money(p.compare_at_pkr)}</Text>}
      </View>
      {off > 0 && !inline && (
        <Text style={pr.wasLine}>{tr('Was', 'پہلے')}: <Text style={pr.was}>{money(p.compare_at_pkr)}</Text></Text>
      )}
    </View>
  );
}

export function ProductCard({ p, width }: { p: ShopProduct; width: number }) {
  const { lang } = useI18n();
  const tr = useTr();
  const { settings } = useShopMeta();
  const [added, setAdded] = useState(false);
  const img = firstImage(p);
  const sp = shownPrice(p);
  const off = percentOff(sp);
  const max = Math.max(0, Math.min(p.stock, p.max_per_order));
  const low = settings?.low_stock_at ?? 3;
  const free = settings?.free_shipping_over_pkr && sp.price_pkr >= settings.free_shipping_over_pkr;
  useEffect(() => { if (!added) return; const t = setTimeout(() => setAdded(false), 1800); return () => clearTimeout(t); }, [added]);
  return (
    <Pressable accessibilityRole="link" testID={`product-${p.slug}`} onPress={() => router.push(`/shop/p/${p.slug}`)}
      style={[c.card, { width }]}>
      <View style={[c.img, { height: width }]}>
        {img ? <Image source={{ uri: img }} style={c.photo} resizeMode="contain" accessibilityLabel={pname(p, lang)} />
          : <Icon name="image-outline" size={40} color="#B8BDBD" />}
        {off > 0 && <View style={c.deal}><Text style={c.dealText}>-{off}%</Text></View>}
      </View>
      <View style={c.body}>
        <Text style={c.name} numberOfLines={2}>{pname(p, lang)}</Text>
        {p.rating_count ? <Stars value={Number(p.rating_avg ?? 0)} count={p.rating_count} size={14} /> : null}
        <Price p={sp} inline />
        <Text style={c.ship} numberOfLines={1}>
          {free ? <Text style={{ fontWeight: '700', color: S.text }}>{tr('FREE delivery', 'مفت ڈیلیوری')}</Text>
            : tr('Cash on delivery', 'کیش آن ڈیلیوری')}
        </Text>
        {p.stock <= 0 ? <Text style={[c.stock, { color: S.muted }]}>{tr('Out of stock', 'ختم ہو گیا')}</Text>
          : p.stock <= low ? <Text style={[c.stock, { color: S.warn }]}>{tr(`Only ${p.stock} left`, `صرف ${p.stock} باقی`)}</Text> : null}
        <View style={{ marginTop: 'auto', paddingTop: 6 }}>
          {hasOptions(p) ? (
            <ShopButton small kind="cart" testID={`quick-add-${p.slug}`} disabled={max <= 0}
              title={max <= 0 ? tr('Out of stock', 'ختم') : tr('Choose options', 'انتخاب کریں')}
              onPress={() => router.push(`/shop/p/${p.slug}`)} />
          ) : (
            <ShopButton small kind="cart" testID={`quick-add-${p.slug}`} disabled={max <= 0}
              icon={added ? 'checkmark' : undefined}
              title={max <= 0 ? tr('Out of stock', 'ختم') : added ? tr('Added', 'ڈال دیا') : tr('Add to cart', 'ٹوکری میں ڈالیں')}
              onPress={() => { cartApi.add(p.id, 1, max); setAdded(true); }} />
          )}
        </View>
      </View>
    </Pressable>
  );
}

// Cash on delivery works now; the others are visible but greyed out ("Coming soon").
export function PaymentChoice({ settings, value, onChange }: {
  settings: ShopSettings; value: PaymentMethod; onChange: (m: PaymentMethod) => void;
}) {
  const tr = useTr();
  const icons: Record<PaymentMethod, IconName> = {
    cod: 'cash-outline', bank_transfer: 'business-outline', easypaisa: 'phone-portrait-outline', jazzcash: 'phone-portrait-outline', card: 'card-outline',
  };
  return (
    <View style={{ gap: 8 }}>
      {PAYMENT_METHODS.map((m) => {
        const on = !!settings[m.flag];
        const sel = value === m.code;
        return (
          <Pressable key={m.code} accessibilityRole="radio" accessibilityState={{ checked: sel, disabled: !on }} disabled={!on}
            testID={`pay-${m.code}`} onPress={() => onChange(m.code)}
            style={[pc.row, sel && pc.rowOn, !on && pc.rowOff]}>
            <View style={[pc.radio, sel && { borderColor: S.orangeEdge }]}>{sel && <View style={pc.dot} />}</View>
            <Icon name={icons[m.code]} size={20} color={on ? S.text : S.muted} />
            <View style={{ flex: 1 }}>
              <Text style={pc.text}>{tr(m.en, m.ur)}</Text>
              {m.code === 'cod' && on && <Text style={pc.help}>{tr('Pay in cash when the parcel arrives.', 'پارسل ملنے پر نقد ادائیگی کریں۔')}</Text>}
            </View>
            {!on && <Text style={pc.soon}>{tr('Coming soon', 'جلد آ رہا ہے')}</Text>}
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
    <View style={[{ alignSelf: 'flex-start', borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3 },
      { backgroundColor: bad ? colors.dangerBg : done ? '#E6F4EA' : '#FFF4D6' }]}>
      <Text style={{ fontSize: 12.5, fontWeight: '700', color: bad ? colors.danger : done ? S.ok : '#8A5A00' }}>
        {tr(...STATUS_LABEL[status])}
      </Text>
    </View>
  );
}

export function QtyStepper({ qty, max, onChange }: { qty: number; max: number; onChange: (n: number) => void }) {
  return (
    <View style={q.wrap}>
      <Pressable accessibilityRole="button" accessibilityLabel="−" onPress={() => onChange(qty - 1)} style={q.step} hitSlop={6}>
        <Icon name={qty <= 1 ? 'trash-outline' : 'remove'} size={17} color={S.text} />
      </Pressable>
      <Text style={q.qty}>{qty}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="+" disabled={qty >= max} onPress={() => onChange(Math.min(max, qty + 1))}
        style={[q.step, qty >= max && { opacity: 0.35 }]} hitSlop={6}>
        <Icon name="add" size={17} color={S.text} />
      </Pressable>
    </View>
  );
}

// ★★★★☆ with the number of reviews; half stars round to the nearest half
export function Stars({ value, count, size = 16, onPress }: { value: number; count?: number; size?: number; onPress?: () => void }) {
  const tr = useTr();
  const v = Math.round(Math.max(0, Math.min(5, value)) * 2) / 2;
  const label = tr(`${value.toFixed(1)} out of 5 stars${count != null ? `, ${count} reviews` : ''}`,
    `5 میں سے ${value.toFixed(1)} ستارے${count != null ? `، ${count} آراء` : ''}`);
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }} accessibilityLabel={label} accessible>
      <View style={{ flexDirection: 'row' }}>
        {[1, 2, 3, 4, 5].map((i) => (
          <Icon key={i} name={v >= i ? 'star' : v >= i - 0.5 ? 'star-half' : 'star-outline'} size={size} color={S.star} />
        ))}
      </View>
      {count != null && <Text style={{ fontSize: size - 1, color: S.link }}>{count}</Text>}
    </View>
  );
  return onPress ? <Pressable accessibilityRole="link" onPress={onPress} hitSlop={6}>{body}</Pressable> : body;
}

export function Loading() {
  return <ActivityIndicator color={S.nav} style={{ marginTop: 48 }} />;
}

export const webTitle = (t: string) => { if (Platform.OS === 'web') document.title = t; };

// ---------------------------------------------------------------- styles ----
const h = StyleSheet.create({
  wrap: { backgroundColor: S.nav },
  row: { width: '100%', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingRight: 4 },
  logo: { width: 32, height: 32 },
  brandName: { color: '#fff', fontSize: 21, fontWeight: '800', letterSpacing: -0.3, lineHeight: 22 },
  brandShop: { color: S.gold, fontSize: 12, fontWeight: '800', letterSpacing: 2, lineHeight: 13, textTransform: 'uppercase' },
  search: { flexDirection: 'row', alignItems: 'stretch', backgroundColor: '#fff', borderRadius: 8, overflow: 'hidden', minHeight: 42, borderWidth: 2, borderColor: S.gold },
  searchInput: { flex: 1, fontSize: 15, color: S.text, paddingHorizontal: 12, paddingVertical: 8, outlineStyle: 'none' } as object,
  searchBtn: { width: 48, backgroundColor: S.gold, alignItems: 'center', justifyContent: 'center' },
  navBtn: { paddingHorizontal: 6, paddingVertical: 4, justifyContent: 'center', borderRadius: 4 },
  navSmall: { color: S.navMuted, fontSize: 12, lineHeight: 14 },
  navBig: { color: '#fff', fontSize: 14, fontWeight: '800', lineHeight: 18 },
  cart: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  badge: { position: 'absolute', top: 2, left: 3, right: 0, alignItems: 'center' },
  badgeText: { color: S.gold, fontSize: 12.5, fontWeight: '800', lineHeight: 14 },
  cat: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 10, borderRadius: 4, borderWidth: 1, borderColor: 'transparent' },
  catOn: { borderColor: '#fff' },
  catText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  admin: { backgroundColor: S.gold, marginLeft: 6, paddingVertical: 6 },
});
const f = StyleSheet.create({
  top: { backgroundColor: S.nav3, paddingVertical: 14, alignItems: 'center' },
  topText: { color: '#fff', fontSize: 13.5, fontWeight: '600' },
  cols: { width: '100%', alignSelf: 'center', paddingHorizontal: 24, paddingVertical: 28, gap: 24 },
  col: { flex: 1, gap: 8 },
  head: { color: '#fff', fontSize: 16, fontWeight: '800', marginBottom: 2 },
  link: { color: '#DDE3EA', fontSize: 14 },
  text: { color: '#DDE3EA', fontSize: 14 },
  bottom: { backgroundColor: S.nav, paddingVertical: 18, alignItems: 'center', gap: 6 },
  copy: { color: S.navMuted, fontSize: 12.5 },
});
const b = StyleSheet.create({
  btn: { minHeight: 44, borderRadius: 999, borderWidth: 1, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center' },
  small: { minHeight: 34, paddingHorizontal: 12 },
  text: { fontSize: 15, fontWeight: '600' },
});
const pr = StyleSheet.create({
  cur: { fontSize: 11, fontWeight: '600', color: S.text, marginTop: 2, marginRight: 2 },
  num: { fontSize: 21, fontWeight: '600', color: S.text, lineHeight: 25 },
  off: { color: S.deal, fontWeight: '400' },
  was: { fontSize: 13, color: S.muted, textDecorationLine: 'line-through', marginTop: 5 },
  wasLine: { fontSize: 13, color: S.muted },
});
const c = StyleSheet.create({
  card: { backgroundColor: S.card, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: '#E3E6E6' },
  img: { backgroundColor: S.soft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  photo: { position: 'absolute', top: 8, left: 8, right: 8, bottom: 8 },
  deal: { position: 'absolute', top: 8, left: 8, backgroundColor: S.deal, borderRadius: 4, paddingHorizontal: 7, paddingVertical: 3 },
  dealText: { color: '#fff', fontSize: 12.5, fontWeight: '800' },
  body: { padding: 10, gap: 4, flexGrow: 1 },
  name: { fontSize: 14.5, color: S.text, lineHeight: 20, minHeight: 40 },
  ship: { fontSize: 12.5, color: S.muted },
  stock: { fontSize: 12.5, fontWeight: '600' },
});
const pc = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: S.line, borderRadius: 8, padding: 14, backgroundColor: '#fff' },
  rowOn: { borderColor: S.orangeEdge, backgroundColor: '#FFF8EC' },
  rowOff: { opacity: 0.5 },
  text: { fontSize: 15, fontWeight: '700', color: S.text },
  help: { fontSize: 13, color: S.muted, marginTop: 2 },
  soon: { fontSize: 12, fontWeight: '700', color: S.muted, backgroundColor: '#EEF0F0', borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: '#9AA0A0', alignItems: 'center', justifyContent: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: S.orangeEdge },
});
const q = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: S.yellow, borderRadius: 999, backgroundColor: '#fff', alignSelf: 'flex-start' },
  step: { width: 36, height: 34, alignItems: 'center', justifyContent: 'center' },
  qty: { minWidth: 26, textAlign: 'center', fontSize: 15, fontWeight: '700', color: S.text },
});
