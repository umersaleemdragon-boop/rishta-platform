import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { EmptyState, Icon } from '../../components/kit';
import { ProductCard, ShopBar, ShopScreen, shopColors, useGrid } from '../../components/shop';
import { Button } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { useI18n, useTr } from '../../lib/i18n';
import { PRODUCT_COLUMNS, type ShopCategory, type ShopProduct, type ShopSettings } from '../../lib/shop';
import { supabase } from '../../lib/supabase';
import { colors, radius, space } from '../../lib/theme';

const PAGE = 40;
type Sort = 'new' | 'low' | 'high';

export default function ShopHome() {
  const { lang } = useI18n();
  const tr = useTr();
  const { session } = useAuth();
  const { gap, cardWidth } = useGrid();
  const [cats, setCats] = useState<ShopCategory[]>([]);
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('new');
  const [items, setItems] = useState<ShopProduct[] | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [isStaff, setIsStaff] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web') document.title = 'Zaujyn Shop · Wedding items, clothes, jewellery, gifts & toys';
    supabase.from('shop_categories').select('*').eq('is_active', true).order('sort').then(({ data }) => setCats((data ?? []) as ShopCategory[]));
    supabase.from('shop_settings').select('*').maybeSingle().then(({ data }) => setSettings(data as ShopSettings | null));
  }, [attempt]);
  useEffect(() => {
    if (!session) { setIsStaff(false); return; }
    supabase.rpc('shop_my_role').then(({ data }) => setIsStaff(!!data));
  }, [session]);

  // search waits until typing stops
  useEffect(() => { const h = setTimeout(() => setQuery(q.trim()), 350); return () => clearTimeout(h); }, [q]);

  async function load(offset: number) {
    let req = supabase.from('shop_products').select(PRODUCT_COLUMNS).eq('is_listed', true);
    if (cat) req = req.eq('category_id', cat);
    if (query) {
      const s = query.replace(/[%_,()]/g, ' ').slice(0, 60);
      req = req.or(`name_en.ilike.%${s}%,name_ur.ilike.%${s}%,sku.ilike.%${s}%`);
    }
    req = sort === 'new' ? req.order('is_featured', { ascending: false }).order('created_at', { ascending: false })
      : req.order('price_pkr', { ascending: sort === 'low' });
    const { data, error } = await req.range(offset, offset + PAGE - 1);
    if (error) { setFailed(true); return; }
    setFailed(false);
    const rows = (data ?? []) as unknown as ShopProduct[];
    setItems((cur) => (offset === 0 ? rows : [...(cur ?? []), ...rows]));
    setMore(rows.length === PAGE);
  }
  useEffect(() => { setItems(null); load(0); }, [cat, query, sort, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const notice = settings ? (lang === 'ur' && settings.notice_ur ? settings.notice_ur : settings.notice_en) : null;

  return (
    <ShopScreen>
      <ShopBar />
      {isStaff && (
        <Pressable accessibilityRole="link" onPress={() => router.push('/shop-admin')} style={styles.staff}>
          <Icon name="storefront-outline" size={18} color="#fff" />
          <Text style={styles.staffText}>{tr('Shop admin', 'شاپ ایڈمن')}</Text>
          <Icon name="chevron-forward" size={16} color="#fff" />
        </Pressable>
      )}
      <View style={styles.hero}>
        <Text style={styles.heroTitle}>{tr('Wedding items, clothes, jewellery, gifts & toys', 'شادی کا سامان، کپڑے، زیورات، تحائف اور کھلونے')}</Text>
        <Text style={styles.heroSub}>
          {tr('Cash on delivery all over Pakistan', 'پورے پاکستان میں کیش آن ڈیلیوری')}
          {settings?.free_shipping_over_pkr ? tr(` · Free delivery over Rs ${settings.free_shipping_over_pkr.toLocaleString('en-US')}`,
            ` · ${settings.free_shipping_over_pkr.toLocaleString('en-US')} روپے سے زیادہ پر مفت ڈیلیوری`) : ''}
        </Text>
      </View>
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}
      {settings && !settings.is_open && (
        <Text style={[styles.notice, { backgroundColor: colors.dangerBg, color: colors.danger }]}>
          {tr('The shop is not taking new orders right now. You can still look around.', 'دکان ابھی نئے آرڈر نہیں لے رہی۔ آپ چیزیں دیکھ سکتے ہیں۔')}
        </Text>
      )}

      <View style={styles.search}>
        <Icon name="search-outline" size={18} color={colors.muted} />
        <TextInput value={q} onChangeText={setQ} placeholder={tr('Search products', 'چیزیں تلاش کریں')} placeholderTextColor={colors.muted}
          style={styles.searchInput} accessibilityLabel={tr('Search products', 'چیزیں تلاش کریں')} />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
        <Chip on={!cat} label={tr('All', 'سب')} onPress={() => setCat(null)} />
        {cats.map((c) => <Chip key={c.id} on={cat === c.id} label={lang === 'ur' && c.name_ur ? c.name_ur : c.name_en} onPress={() => setCat(c.id)} />)}
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: space(2), alignItems: 'center' }}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>{tr('Sort:', 'ترتیب:')}</Text>
        <Chip small on={sort === 'new'} label={tr('Newest', 'نئی')} onPress={() => setSort('new')} />
        <Chip small on={sort === 'low'} label={tr('Price: low', 'قیمت: کم')} onPress={() => setSort('low')} />
        <Chip small on={sort === 'high'} label={tr('Price: high', 'قیمت: زیادہ')} onPress={() => setSort('high')} />
      </View>

      {failed ? (
        <EmptyState icon="cloud-offline-outline" text={tr('Could not load the shop. Please check your internet and try again.', 'دکان لوڈ نہیں ہو سکی۔ انٹرنیٹ چیک کر کے دوبارہ کوشش کریں۔')}
          action={<Button title={tr('Try again', 'دوبارہ کوشش کریں')} onPress={() => setAttempt((n) => n + 1)} />} />
      ) : !items ? (
        <ActivityIndicator color={shopColors.maroon} style={{ marginTop: space(8) }} />
      ) : items.length === 0 ? (
        <EmptyState icon="bag-handle-outline" text={query || cat ? tr('Nothing found. Try another search.', 'کچھ نہیں ملا۔ کچھ اور تلاش کریں۔')
          : tr('New products are coming soon.', 'نئی چیزیں جلد آ رہی ہیں۔')} />
      ) : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
            {items.map((p) => <ProductCard key={p.id} p={p} width={cardWidth} />)}
          </View>
          {more && <Button variant="secondary" title={tr('Show more', 'مزید دکھائیں')} onPress={() => load(items.length)} />}
        </>
      )}

      <View style={styles.foot}>
        <Pressable accessibilityRole="link" onPress={() => router.push('/shop/track')}><Text style={styles.footLink}>{tr('Track my order', 'میرا آرڈر کہاں ہے')}</Text></Pressable>
        <Text style={styles.footDot}>·</Text>
        <Pressable accessibilityRole="link" onPress={() => router.push('/')}><Text style={styles.footLink}>{tr('Zaujyn rishtas', 'زوجین رشتے')}</Text></Pressable>
      </View>
    </ShopScreen>
  );
}

function Chip({ on, label, onPress, small }: { on: boolean; label: string; onPress: () => void; small?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress}
      style={[styles.chip, small && styles.chipSmall, on && styles.chipOn]}>
      <Text style={[styles.chipText, small && { fontSize: 12.5 }, on && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  staff: { flexDirection: 'row', alignItems: 'center', gap: space(2), alignSelf: 'flex-start', backgroundColor: colors.primary, borderRadius: 999, paddingHorizontal: space(4), paddingVertical: space(2) },
  staffText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  hero: { backgroundColor: shopColors.maroon, borderRadius: radius.lg, padding: space(5), gap: space(1.5) },
  heroTitle: { color: '#fff', fontSize: 22, fontWeight: '800', lineHeight: 28 },
  heroSub: { color: '#F3D9A4', fontSize: 14, fontWeight: '600' },
  notice: { backgroundColor: '#FFF3D6', color: '#6B4E00', borderRadius: radius.md, padding: space(3), fontSize: 14 },
  search: { flexDirection: 'row', alignItems: 'center', gap: space(2), backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: space(4), minHeight: 46 },
  searchInput: { flex: 1, fontSize: 15, color: colors.text, paddingVertical: space(2), outlineStyle: 'none' } as object,
  chip: { paddingHorizontal: space(4), minHeight: 38, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: '#E6D9C6', backgroundColor: '#fff' },
  chipSmall: { minHeight: 30, paddingHorizontal: space(3) },
  chipOn: { backgroundColor: shopColors.maroon, borderColor: shopColors.maroon },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.text },
  foot: { flexDirection: 'row', justifyContent: 'center', gap: space(2), paddingVertical: space(6) },
  footLink: { color: colors.primary, fontWeight: '600', fontSize: 14 },
  footDot: { color: colors.muted },
});
