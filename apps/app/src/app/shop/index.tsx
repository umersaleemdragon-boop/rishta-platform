import { router, useLocalSearchParams } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { EmptyState, Icon } from '../../components/kit';
import {
  Box, catIcon, catName, catTint, Loading, ProductCard, S, ShopButton, ShopScreen, useGrid, useShopMeta,
} from '../../components/shop';
import { BannerCarousel } from '../../components/ShopBanners';
import { useI18n, useTr } from '../../lib/i18n';
import {
  DEFAULT_SECTIONS, imageUrl, money, PRODUCT_COLUMNS, shownPrice, webMeta, type HomeSection, type ShopBanner, type ShopCollection, type ShopProduct,
} from '../../lib/shop';
import { supabase } from '../../lib/supabase';

const isDeal = (p: ShopProduct) => { const s = shownPrice(p); return (s.compare_at_pkr ?? 0) > s.price_pkr; };
const colName = (c: ShopCollection, lang: string) => (lang === 'ur' && c.name_ur ? c.name_ur : c.name_en);
const colDesc = (c: ShopCollection, lang: string) => (lang === 'ur' && c.description_ur ? c.description_ur : c.description_en);

// products of the given collections, in the order the owner set (one query for all of them)
async function collectionProducts(ids: string[]): Promise<Record<string, ShopProduct[]>> {
  if (!ids.length) return {};
  const { data: links } = await supabase.from('shop_collection_items').select('collection_id,product_id,sort').in('collection_id', ids)
    .order('sort').limit(1000);
  const rows = (links ?? []) as { collection_id: string; product_id: string; sort: number }[];
  const pids = [...new Set(rows.map((r) => r.product_id))];
  if (!pids.length) return {};
  const { data } = await supabase.from('shop_products').select(PRODUCT_COLUMNS).eq('is_listed', true).in('id', pids.slice(0, 300));
  const byId = new Map(((data ?? []) as unknown as ShopProduct[]).map((p) => [p.id, p]));
  const out: Record<string, ShopProduct[]> = {};
  rows.forEach((r) => { const p = byId.get(r.product_id); if (p) (out[r.collection_id] ??= []).push(p); });
  return out;
}

const PAGE = 40;
type Sort = 'featured' | 'new' | 'low' | 'high';

// zaujyn.com/shop — store front. ?q= search, ?cat=<slug> category, ?deals=1 discounted items, ?col=<slug> a collection.
// The front page shows the sections the owner chose, in their order (Shop admin → Storefront).
export default function ShopHome() {
  const { lang } = useI18n();
  const tr = useTr();
  const params = useLocalSearchParams<{ q?: string; cat?: string; deals?: string; col?: string }>();
  const q = typeof params.q === 'string' ? params.q.trim() : '';
  const catSlug = typeof params.cat === 'string' ? params.cat : '';
  const colSlug = typeof params.col === 'string' ? params.col : '';
  const deals = params.deals === '1';
  const { cats, settings } = useShopMeta();
  const cat = cats.find((c) => c.slug === catSlug) ?? null;
  const filtered = !!(q || catSlug || deals || colSlug);
  const [banners, setBanners] = useState<ShopBanner[]>([]);
  const [cols, setCols] = useState<ShopCollection[] | null>(null);
  const [colItems, setColItems] = useState<Record<string, ShopProduct[]>>({});
  const [newItems, setNewItems] = useState<ShopProduct[]>([]);
  const col = cols?.find((c) => c.slug === colSlug) ?? null;
  const sections: HomeSection[] = settings?.home_sections?.length ? settings.home_sections : DEFAULT_SECTIONS;
  const { gap, cardWidth } = useGrid();
  const [sort, setSort] = useState<Sort>('featured');
  const [items, setItems] = useState<ShopProduct[] | null>(null);
  const [dealItems, setDealItems] = useState<ShopProduct[]>([]);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const home = settings?.seo_title || 'Zaujyn Shop · Wedding items, clothes, jewellery, gifts & toys';
    webMeta(q ? `${q} · Zaujyn Shop` : cat ? `${cat.name_en} · Zaujyn Shop` : col ? `${col.name_en} · Zaujyn Shop` : home,
      !filtered ? settings?.seo_description : col?.description_en);
  }, [q, cat, col, filtered, settings?.seo_title, settings?.seo_description]);

  // banners and collections (the shared list is also used for ?col= pages)
  useEffect(() => {
    supabase.from('shop_collections').select('*').eq('is_active', true).order('sort').order('name_en')
      .then(({ data }) => setCols((data ?? []) as ShopCollection[]));
  }, [attempt]);
  useEffect(() => {
    if (filtered) return;
    supabase.from('shop_banners').select('*').order('sort').order('created_at', { ascending: false }).limit(8)
      .then(({ data }) => setBanners(((data ?? []) as ShopBanner[]).filter((b) => b.is_active)));
    supabase.from('shop_products').select(PRODUCT_COLUMNS).eq('is_listed', true).order('created_at', { ascending: false }).limit(12)
      .then(({ data }) => setNewItems((data ?? []) as unknown as ShopProduct[]));
  }, [filtered, attempt]);
  useEffect(() => {
    if (!cols) return;
    const home = filtered ? [] : cols.filter((c) => c.show_on_home).map((c) => c.id);
    collectionProducts(home).then(setColItems);
  }, [cols, filtered]);

  const loadingMore = useRef(false);
  async function load(offset: number) {
    if (catSlug && !cat) { if (cats.length) { setItems([]); setMore(false); } return; }
    if (colSlug) {
      if (!cols) return;
      if (!col) { setItems([]); setMore(false); return; }
      const all = (await collectionProducts([col.id]))[col.id] ?? [];
      setFailed(false);
      const sorted = sort === 'featured' ? all : [...all].sort((a, b) => (sort === 'new' ? b.created_at.localeCompare(a.created_at)
        : sort === 'low' ? shownPrice(a).price_pkr - shownPrice(b).price_pkr : shownPrice(b).price_pkr - shownPrice(a).price_pkr));
      setItems(sorted); setMore(false);
      return;
    }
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
    // Many products share the same created_at or price, so add a unique tie-breaker:
    // without it, pages overlap and the next page repeats toys already on screen.
    req = req.order('id');
    if (offset > 0) { if (loadingMore.current) return; loadingMore.current = true; }
    const { data, error } = await req.range(offset, offset + PAGE - 1).then((r) => r, () => ({ data: null, error: true }));
    if (offset > 0) loadingMore.current = false;
    if (error) { setFailed(true); return; }
    setFailed(false);
    let rows = (data ?? []) as unknown as ShopProduct[];
    if (deals) rows = rows.filter(isDeal);
    setItems((cur) => {
      if (offset === 0) return rows;
      const seen = new Set((cur ?? []).map((p) => p.id));
      return [...(cur ?? []), ...rows.filter((p) => !seen.has(p.id))];
    });
    setMore((data ?? []).length === PAGE);
  }
  useEffect(() => { setItems(null); load(0); }, [q, catSlug, colSlug, deals, sort, attempt, cats.length, cols]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Today's deals" strip on the front page
  useEffect(() => {
    if (filtered) return;
    supabase.from('shop_products').select(PRODUCT_COLUMNS).eq('is_listed', true).or('compare_at_pkr.not.is.null,sale_percent.not.is.null')
      .order('created_at', { ascending: false }).limit(12)
      .then(({ data }) => setDealItems(((data ?? []) as unknown as ShopProduct[]).filter(isDeal)));
  }, [filtered, attempt]);

  const notice = settings ? (lang === 'ur' && settings.notice_ur ? settings.notice_ur : settings.notice_en) : null;
  const title = q ? tr(`Results for "${q}"`, `"${q}" کے نتائج`) : cat ? catName(cat, lang) : col ? colName(col, lang)
    : deals ? tr("Today's deals", 'آج کی آفرز') : tr('All products', 'تمام چیزیں');
  const clear = { q: undefined, cat: undefined, deals: undefined, col: undefined };
  const row = (key: string, head: string, list: ShopProduct[], more?: () => void, sub?: string | null) => (
    <Box key={key}>
      <View style={st.secHead}>
        <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
          <Text style={st.h2}>{head}</Text>
          {sub ? <Text style={st.count}>{sub}</Text> : null}
        </View>
        {more && <Pressable accessibilityRole="link" onPress={more}><Text style={st.link}>{tr('See all', 'سب دیکھیں')}</Text></Pressable>}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap }}>
        {list.map((p) => <ProductCard key={p.id} p={p} width={Math.min(cardWidth, 200)} />)}
      </ScrollView>
    </Box>
  );
  const blocks: Partial<Record<HomeSection, ReactNode>> = filtered ? {} : {
    banners: banners.length ? <BannerCarousel key="banners" banners={banners} /> : <Hero key="banners" freeOver={settings?.free_shipping_over_pkr ?? null} />,
    categories: cats.length > 0 ? <CategoryTiles key="categories" /> : null,
    perks: <Perks key="perks" />,
    deals: dealItems.length > 0 ? row('deals', tr("Today's deals", 'آج کی آفرز'), dealItems, () => router.setParams({ deals: '1' })) : null,
    collections: <View key="collections" style={{ gap: 16 }}>
      {(cols ?? []).filter((c) => c.show_on_home && (colItems[c.id]?.length ?? 0) > 0).map((c) =>
        row(`col-${c.id}`, colName(c, lang), colItems[c.id].slice(0, 12), () => router.setParams({ ...clear, col: c.slug }), colDesc(c, lang)))}
    </View>,
    new: newItems.length > 0 ? row('new', tr('New arrivals', 'نئی آمد'), newItems, () => { setSort('new'); }) : null,
  };
  const before = filtered ? [] : sections.filter((x) => x !== 'all');

  return (
    <ShopScreen>
      {notice ? <View style={st.notice}><Icon name="megaphone-outline" size={18} color="#6B4E00" /><Text style={st.noticeText}>{notice}</Text></View> : null}
      {settings && !settings.is_open && (
        <View style={[st.notice, { backgroundColor: '#FCEDEC' }]}>
          <Icon name="alert-circle-outline" size={18} color="#B3261E" />
          <Text style={[st.noticeText, { color: '#B3261E' }]}>{tr('The shop is not taking new orders right now. You can still look around.', 'دکان ابھی نئے آرڈر نہیں لے رہی۔ آپ چیزیں دیکھ سکتے ہیں۔')}</Text>
        </View>
      )}

      {before.map((k) => blocks[k] ?? null)}

      <View style={{ gap: 12 }}>
        <View style={st.resultsHead}>
          <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
            {filtered && (
              <Pressable accessibilityRole="link" onPress={() => router.setParams(clear)}>
                <Text style={st.link}>‹ {tr('All products', 'تمام چیزیں')}</Text>
              </Pressable>
            )}
            <Text style={st.h1}>{title}</Text>
            {col && colDesc(col, lang) ? <Text style={st.count}>{colDesc(col, lang)}</Text> : null}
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
                onPress={() => router.setParams(clear)} /> : undefined} />
          </Box>
        ) : (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
              {items.map((p) => <ProductCard key={p.id} p={p} width={cardWidth} />)}
            </View>
            {more && <AutoMore key={items.length} onMore={() => load(items.length)} />}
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

// Loads the next page by itself when the shopper scrolls near the end of the list (web).
// It is re-mounted after every page (key), so a short page that leaves it on screen loads the next one too.
// The "Show more" button stays as a fallback for the apps and old browsers.
function AutoMore({ onMore }: { onMore: () => void }) {
  const ref = useRef<unknown>(null);
  const cb = useRef(onMore);
  cb.current = onMore;
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof IntersectionObserver === 'undefined') return;
    const el = ref.current as unknown as Element | null;
    if (!el) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { setBusy(true); cb.current(); }
    }, { rootMargin: '0px 0px 800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <View ref={ref as never} style={{ alignItems: 'center', minHeight: 1 }}>
      {busy ? <ActivityIndicator color={S.nav} /> : null}
    </View>
  );
}

function CategoryTiles() {
  const { lang } = useI18n();
  const tr = useTr();
  const { cats } = useShopMeta();
  const { width } = useWindowDimensions();
  const cols = width < 520 ? 2 : width < 900 ? 3 : Math.min(cats.length, 5);
  // A photo of a featured product for each category, so the tile shows what's inside.
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    supabase.from('shop_products').select('category_id, is_featured, shop_product_images(storage_path, sort)')
      .eq('is_listed', true).order('is_featured', { ascending: false }).order('created_at', { ascending: true }).limit(400)
      .then(({ data }) => {
        if (!live || !data) return;
        const out: Record<string, string> = {};
        for (const p of data as { category_id: string; shop_product_images: { storage_path: string; sort: number }[] | null }[]) {
          if (out[p.category_id]) continue;
          const img = [...(p.shop_product_images ?? [])].sort((a, b) => a.sort - b.sort)[0];
          if (img) out[p.category_id] = imageUrl(img.storage_path);
        }
        setThumbs(out);
      });
    return () => { live = false; };
  }, []);
  return (
    <View style={{ gap: 10 }}>
      <Text style={st.h2}>{tr('Shop by category', 'زمرے کے مطابق خریداری')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {cats.map((c, i) => (
          <Pressable key={c.id} accessibilityRole="link" testID={`cat-${c.slug}`} onPress={() => router.setParams({ cat: c.slug })}
            style={[st.tile, { flexBasis: `${100 / cols - 3}%` as unknown as number, flexGrow: 1 }]}>
            <Text style={st.tileTitle} numberOfLines={1}>{catName(c, lang)}</Text>
            <View style={[st.tileArt, { backgroundColor: catTint(i), overflow: 'hidden' }]}>
              {thumbs[c.id]
                ? <Image source={{ uri: thumbs[c.id] }} style={StyleSheet.absoluteFill} resizeMode="contain" accessibilityLabel={catName(c, lang)} />
                : <Icon name={catIcon(c.slug)} size={44} color={S.nav} />}
            </View>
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
