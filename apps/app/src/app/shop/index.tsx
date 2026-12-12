import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { EmptyState, Icon } from '../../components/kit';
import {
  Box, catIcon, catName, catTint, Loading, ProductCard, S, ShopButton, ShopScreen, useGrid, useShopMeta, webTitle,
} from '../../components/shop';
import { useI18n, useTr } from '../../lib/i18n';
import { money, PRODUCT_COLUMNS, shownPrice, type ShopProduct } from '../../lib/shop';

const isDeal = (p: ShopProduct) => { const s = shownPrice(p); return (s.compare_at_pkr ?? 0) > s.price_pkr; };
import { supabase } from '../../lib/supabase';

const PAGE = 40;
type Sort = 'featured' | 'new' | 'low' | 'high';

// zaujyn.com/shop — store front. ?q= search, ?cat=<slug> category, ?deals=1 discounted items.
export default function ShopHome() {
  const { lang } = useI18n();
  const tr = useTr();
  const params = useLocalSearchParams<{ q?: string; cat?: string; deals?: string }>();
  const q = typeof params.q === 'string' ? params.q.trim() : '';
  const catSlug = typeof params.cat === 'string' ? params.cat : '';
  const deals = params.deals === '1';
  const { cats, settings } = useShopMeta();
  const cat = cats.find((c) => c.slug === catSlug) ?? null;
  const filtered = !!(q || catSlug || deals);
  const { gap, cardWidth } = useGrid();
  const [sort, setSort] = useState<Sort>('featured');
  const [items, setItems] = useState<ShopProduct[] | null>(null);
  const [dealItems, setDealItems] = useState<ShopProduct[]>([]);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    webTitle(q ? `${q} · Zaujyn Shop` : cat ? `${cat.name_en} · Zaujyn Shop` : 'Zaujyn Shop · Wedding items, clothes, jewellery, gifts & toys');
  }, [q, cat]);

  async function load(offset: number) {
    if (catSlug && !cat) { if (cats.length) { setItems([]); setMore(false); } return; }
    let req = supabase.from('shop_products').select(PRODUCT_COLUMNS).eq('is_listed', true);
    if (cat) req = req.eq('category_id', cat.id);
    if (deals) req = req.or('compare_at_pkr.not.is.null,sale_percent.not.is.null');
    if (q) {
      const s = q.replace(/[%_,()]/g, ' ').slice(0, 60);
      req = req.or(`name_en.ilike.%${s}%,name_ur.ilike.%${s}%,sku.ilike.%${s}%`);
    }
    req = sort === 'featured' ? req.order('is_featured', { ascending: false }).order('created_at', { ascending: false })
      : sort === 'new' ? req.order('created_at', { ascending: false })
      : req.order('price_pkr', { ascending: sort === 'low' });
    const { data, error } = await req.range(offset, offset + PAGE - 1);
    if (error) { setFailed(true); return; }
    setFailed(false);
    let rows = (data ?? []) as unknown as ShopProduct[];
    if (deals) rows = rows.filter(isDeal);
    setItems((cur) => (offset === 0 ? rows : [...(cur ?? []), ...rows]));
    setMore((data ?? []).length === PAGE);
  }
  useEffect(() => { setItems(null); load(0); }, [q, catSlug, deals, sort, attempt, cats.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Today's deals" strip on the front page
  useEffect(() => {
    if (filtered) return;
    supabase.from('shop_products').select(PRODUCT_COLUMNS).eq('is_listed', true).or('compare_at_pkr.not.is.null,sale_percent.not.is.null')
      .order('created_at', { ascending: false }).limit(12)
      .then(({ data }) => setDealItems(((data ?? []) as unknown as ShopProduct[]).filter(isDeal)));
  }, [filtered, attempt]);

  const notice = settings ? (lang === 'ur' && settings.notice_ur ? settings.notice_ur : settings.notice_en) : null;
  const title = q ? tr(`Results for "${q}"`, `"${q}" کے نتائج`) : cat ? catName(cat, lang) : deals ? tr("Today's deals", 'آج کی آفرز')
    : tr('All products', 'تمام چیزیں');

  return (
    <ShopScreen>
      {notice ? <View style={st.notice}><Icon name="megaphone-outline" size={18} color="#6B4E00" /><Text style={st.noticeText}>{notice}</Text></View> : null}
      {settings && !settings.is_open && (
        <View style={[st.notice, { backgroundColor: '#FCEDEC' }]}>
          <Icon name="alert-circle-outline" size={18} color="#B3261E" />
          <Text style={[st.noticeText, { color: '#B3261E' }]}>{tr('The shop is not taking new orders right now. You can still look around.', 'دکان ابھی نئے آرڈر نہیں لے رہی۔ آپ چیزیں دیکھ سکتے ہیں۔')}</Text>
        </View>
      )}

      {!filtered && <Hero freeOver={settings?.free_shipping_over_pkr ?? null} />}
      {!filtered && cats.length > 0 && <CategoryTiles />}
      {!filtered && <Perks />}
      {!filtered && dealItems.length > 0 && (
        <Box>
          <View style={st.secHead}>
            <Text style={st.h2}>{tr("Today's deals", 'آج کی آفرز')}</Text>
            <Pressable accessibilityRole="link" onPress={() => router.setParams({ deals: '1' })}><Text style={st.link}>{tr('See all deals', 'تمام آفرز دیکھیں')}</Text></Pressable>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap }}>
            {dealItems.map((p) => <ProductCard key={p.id} p={p} width={Math.min(cardWidth, 200)} />)}
          </ScrollView>
        </Box>
      )}

      <View style={{ gap: 12 }}>
        <View style={st.resultsHead}>
          <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
            {filtered && (
              <Pressable accessibilityRole="link" onPress={() => router.setParams({ q: undefined, cat: undefined, deals: undefined })}>
                <Text style={st.link}>‹ {tr('All products', 'تمام چیزیں')}</Text>
              </Pressable>
            )}
            <Text style={st.h1}>{title}</Text>
            {items && <Text style={st.count}>{items.length}{more ? '+' : ''} {tr(items.length === 1 ? 'item' : 'items', 'چیزیں')}</Text>}
          </View>
          <View style={st.sorts}>
            <Text style={st.sortLabel}>{tr('Sort by:', 'ترتیب:')}</Text>
            {([['featured', 'Featured', 'نمایاں'], ['new', 'Newest', 'نئی'], ['low', 'Price: low to high', 'قیمت: کم سے زیادہ'],
              ['high', 'Price: high to low', 'قیمت: زیادہ سے کم']] as const).map(([k, en, ur]) => (
              <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: sort === k }} onPress={() => setSort(k)}
                style={[st.sort, sort === k && st.sortOn]}>
                <Text style={[st.sortText, sort === k && { color: S.text, fontWeight: '700' }]}>{tr(en, ur)}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {failed ? (
          <Box><EmptyState icon="cloud-offline-outline" text={tr('Could not load the shop. Please check your internet and try again.', 'دکان لوڈ نہیں ہو سکی۔ انٹرنیٹ چیک کر کے دوبارہ کوشش کریں۔')}
            action={<ShopButton title={tr('Try again', 'دوبارہ کوشش کریں')} onPress={() => setAttempt((n) => n + 1)} />} /></Box>
        ) : !items ? <Loading /> : items.length === 0 ? (
          <Box>
            <EmptyState icon={filtered ? 'search-outline' : 'bag-handle-outline'}
              text={filtered ? tr('No products match. Try another word or category.', 'کوئی چیز نہیں ملی۔ کوئی اور لفظ یا زمرہ آزمائیں۔')
                : tr('New products are coming soon. Please check back shortly.', 'نئی چیزیں جلد آ رہی ہیں۔ تھوڑی دیر بعد دوبارہ دیکھیں۔')}
              action={filtered ? <ShopButton kind="plain" title={tr('See all products', 'تمام چیزیں دیکھیں')}
                onPress={() => router.setParams({ q: undefined, cat: undefined, deals: undefined })} /> : undefined} />
          </Box>
        ) : (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
              {items.map((p) => <ProductCard key={p.id} p={p} width={cardWidth} />)}
            </View>
            {more && <View style={{ alignItems: 'center' }}><ShopButton kind="plain" title={tr('Show more', 'مزید دکھائیں')} onPress={() => load(items.length)} /></View>}
          </>
        )}
      </View>
    </ShopScreen>
  );
}

function Hero({ freeOver }: { freeOver: number | null }) {
  const tr = useTr();
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const { cats } = useShopMeta();
  const wedding = cats.find((c) => c.slug === 'wedding');
  return (
    <View style={[st.hero, { flexDirection: wide ? 'row' : 'column', minHeight: wide ? 260 : undefined }]}>
      <View style={{ flex: 1, gap: 10, justifyContent: 'center', padding: wide ? 32 : 20 }}>
        <Text style={st.heroKicker}>{tr('Zaujyn Shop', 'زوجین شاپ')}</Text>
        <Text style={[st.heroTitle, !wide && { fontSize: 25, lineHeight: 31 }]}>
          {tr('Everything for the wedding, and every day after', 'شادی کی ہر چیز، اور اس کے بعد ہر دن کی بھی')}
        </Text>
        <Text style={st.heroSub}>
          {tr('Wedding items, clothes, jewellery, gifts and kids’ toys. Cash on delivery all over Pakistan.',
            'شادی کا سامان، کپڑے، زیورات، تحائف اور بچوں کے کھلونے۔ پورے پاکستان میں کیش آن ڈیلیوری۔')}
          {freeOver ? tr(` Free delivery over ${money(freeOver)}.`, ` ${money(freeOver)} سے زیادہ پر مفت ڈیلیوری۔`) : ''}
        </Text>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
          <ShopButton kind="cart" title={wedding ? tr('Shop wedding items', 'شادی کا سامان دیکھیں') : tr('Shop now', 'خریداری کریں')}
            onPress={() => router.setParams(wedding ? { cat: wedding.slug } : {})} />
          <ShopButton kind="plain" title={tr("Today's deals", 'آج کی آفرز')} onPress={() => router.setParams({ deals: '1' })} />
        </View>
      </View>
      {wide && <View style={[st.heroArt, { width: 360 }]}>
        {(['rose-outline', 'diamond-outline', 'gift-outline', 'shirt-outline', 'happy-outline', 'sparkles-outline'] as const).map((n, i) => (
          <View key={n} style={[st.heroBubble, { backgroundColor: catTint(i) }]}>
            <Icon name={n} size={34} color={S.nav} />
          </View>
        ))}
      </View>}
    </View>
  );
}

function CategoryTiles() {
  const { lang } = useI18n();
  const tr = useTr();
  const { cats } = useShopMeta();
  const { width } = useWindowDimensions();
  const cols = width < 520 ? 2 : width < 900 ? 3 : Math.min(cats.length, 5);
  return (
    <View style={{ gap: 10 }}>
      <Text style={st.h2}>{tr('Shop by category', 'زمرے کے مطابق خریداری')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {cats.map((c, i) => (
          <Pressable key={c.id} accessibilityRole="link" testID={`cat-${c.slug}`} onPress={() => router.setParams({ cat: c.slug })}
            style={[st.tile, { flexBasis: `${100 / cols - 3}%` as unknown as number, flexGrow: 1 }]}>
            <Text style={st.tileTitle} numberOfLines={1}>{catName(c, lang)}</Text>
            <View style={[st.tileArt, { backgroundColor: catTint(i) }]}><Icon name={catIcon(c.slug)} size={44} color={S.nav} /></View>
            <Text style={st.link}>{tr('Shop now', 'دیکھیں')}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Perks() {
  const tr = useTr();
  const items = [
    ['cash-outline', tr('Cash on delivery', 'کیش آن ڈیلیوری'), tr('Pay when the parcel arrives', 'پارسل ملنے پر ادائیگی')],
    ['call-outline', tr('We call to confirm', 'تصدیقی کال'), tr('Every order is confirmed by phone', 'ہر آرڈر کی فون پر تصدیق')],
    ['cube-outline', tr('Courier delivery', 'کورئیر ڈیلیوری'), tr('Sent across Pakistan', 'پورے پاکستان میں ترسیل')],
    ['locate-outline', tr('Track your order', 'آرڈر ٹریک کریں'), tr('See where your parcel is', 'دیکھیں پارسل کہاں ہے')],
  ] as const;
  return (
    <View style={st.perks}>
      {items.map(([icon, t, s]) => (
        <View key={icon} style={st.perk}>
          <Icon name={icon} size={26} color={S.nav} />
          <View style={{ flex: 1 }}><Text style={st.perkTitle}>{t}</Text><Text style={st.perkSub}>{s}</Text></View>
        </View>
      ))}
    </View>
  );
}

const st = StyleSheet.create({
  notice: { flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: '#FFF4D6', borderRadius: 8, padding: 12, borderWidth: 1, borderColor: '#F3DA94' },
  noticeText: { flex: 1, color: '#6B4E00', fontSize: 14 },
  hero: { backgroundColor: '#FCEFD9', borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: '#F1D9AE' },
  heroKicker: { color: '#9A5B00', fontSize: 13, fontWeight: '800', letterSpacing: 1.5, textTransform: 'uppercase' },
  heroTitle: { color: S.text, fontSize: 34, fontWeight: '800', lineHeight: 40, letterSpacing: -0.5 },
  heroSub: { color: '#3D3D3D', fontSize: 15.5, lineHeight: 22 },
  heroArt: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', alignContent: 'center', gap: 14, padding: 16, backgroundColor: '#F7E1BB' },
  heroBubble: { width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: '#fff' },
  h1: { fontSize: 22, fontWeight: '800', color: S.text },
  h2: { fontSize: 20, fontWeight: '800', color: S.text },
  link: { color: S.link, fontSize: 14, fontWeight: '600' },
  count: { color: S.muted, fontSize: 13.5 },
  secHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  tile: { backgroundColor: S.card, borderRadius: 8, padding: 14, gap: 10, borderWidth: 1, borderColor: '#E3E6E6', minWidth: 140 },
  tileTitle: { fontSize: 16, fontWeight: '800', color: S.text },
  tileArt: { height: 110, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  perks: { flexDirection: 'row', flexWrap: 'wrap', gap: 1, backgroundColor: '#E3E6E6', borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: '#E3E6E6' },
  perk: { flexGrow: 1, flexBasis: 220, flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: S.card, padding: 14 },
  perkTitle: { fontSize: 14.5, fontWeight: '800', color: S.text },
  perkSub: { fontSize: 13, color: S.muted },
  resultsHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10,
    backgroundColor: S.card, borderRadius: 8, padding: 12, borderWidth: 1, borderColor: '#E3E6E6' },
  sorts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, flexShrink: 1, maxWidth: '100%' },
  sortLabel: { color: S.muted, fontSize: 13 },
  sort: { borderWidth: 1, borderColor: S.line, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#F7F8F8' },
  sortOn: { borderColor: S.orangeEdge, backgroundColor: '#FFF4E0' },
  sortText: { fontSize: 13, color: S.muted },
});
