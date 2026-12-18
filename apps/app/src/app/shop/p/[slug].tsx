import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { EmptyState, Icon } from '../../../components/kit';
import { Box, catName, Loading, Price, ProductCard, QtyStepper, S, ShopButton, ShopScreen, Stars, useGrid, useShopMeta } from '../../../components/shop';
import { ProductReviews } from '../../../components/ShopReviews';
import { Field } from '../../../components/ui';
import { copyText } from '../../../lib/clipboard';
import { useI18n, useTr } from '../../../lib/i18n';
import {
  activeVariants, cartApi, hasOptions, imageUrl, useCart, money, pdesc, pname, PRODUCT_COLUMNS, productUrl, shareOnWhatsApp, shopError, shownPrice,
  variantLabel, webMeta, type ShopProduct, type ShopVariant,
} from '../../../lib/shop';
import { supabase } from '../../../lib/supabase';

export default function ProductPage() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { lang, isRTL } = useI18n();
  const tr = useTr();
  const { width } = useWindowDimensions();
  const { cats, settings } = useShopMeta();
  const wide = width >= 980;
  const mid = width >= 700;
  const [p, setP] = useState<ShopProduct | null | undefined>(undefined);
  const [img, setImg] = useState(0);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const cartLines = useCart();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [o1, setO1] = useState<string | null>(null);
  const [o2, setO2] = useState<string | null>(null);
  const [needPick, setNeedPick] = useState(false);

  useEffect(() => {
    setP(undefined);
    supabase.from('shop_products').select(PRODUCT_COLUMNS).eq('slug', String(slug ?? '')).maybeSingle()
      .then(({ data, error }) => {
        setFailed(!!error);
        setP((data as unknown as ShopProduct) ?? null);
        setImg(0); setQty(1); setAdded(false); setNeedPick(false);
        const vs = data ? activeVariants(data as unknown as ShopProduct) : [];
        setO1(vs.length === 1 ? vs[0].option1 : null); setO2(vs.length === 1 ? vs[0].option2 : null);
      });
  }, [slug, attempt]);
  useEffect(() => {
    if (p) webMeta(p.seo_title || `${p.name_en} · Zaujyn Shop`, p.seo_description || p.description_en?.replace(/\s+/g, ' ').slice(0, 160));
  }, [p]);
  const scroll = () => { if (typeof document !== 'undefined') document.getElementById('reviews')?.scrollIntoView({ behavior: 'smooth' }); };

  if (p === undefined) return <ShopScreen><Loading /></ShopScreen>;
  if (failed) {
    return (
      <ShopScreen><Box>
        <EmptyState icon="cloud-offline-outline" text={tr('Could not load this product. Please try again.', 'یہ چیز لوڈ نہیں ہو سکی۔ دوبارہ کوشش کریں۔')}
          action={<ShopButton title={tr('Try again', 'دوبارہ کوشش کریں')} onPress={() => setAttempt((n) => n + 1)} />} />
      </Box></ShopScreen>
    );
  }
  if (!p || !p.is_listed) {
    return (
      <ShopScreen><Box>
        <EmptyState icon="bag-handle-outline" text={tr('This product is not available.', 'یہ چیز دستیاب نہیں۔')}
          action={<ShopButton kind="plain" title={tr('See all products', 'سب چیزیں دیکھیں')} onPress={() => router.replace('/shop')} />} />
      </Box></ShopScreen>
    );
  }

  const imgs = [...(p.shop_product_images ?? [])].sort((a, b) => a.sort - b.sort);
  // options (size / colour): the customer picks one before adding to the cart
  const opts = hasOptions(p);
  const vs = activeVariants(p);
  const two = vs.some((v) => v.option2);
  const v = vs.find((x) => x.option1 === o1 && (x.option2 ?? null) === (two ? o2 : null)) ?? null;
  const values1 = [...new Set(vs.map((x) => x.option1))];
  const values2 = [...new Set(vs.filter((x) => !o1 || x.option1 === o1).map((x) => x.option2).filter((x): x is string => !!x))];
  const stock = opts ? (v ? v.stock : p.stock) : p.stock;
  const shown = shownPrice(p, v);
  const max = Math.max(0, Math.min(stock, p.max_per_order));
  function pick1(x: string) {
    setO1(x); setNeedPick(false); setQty(1);
    if (two && !vs.some((y) => y.option1 === x && y.option2 === o2)) setO2(null);
    const m = vs.find((y) => y.option1 === x && y.image_id);
    const at = m ? imgs.findIndex((i) => i.id === m.image_id) : -1;
    if (at >= 0) setImg(at);
  }
  const inCart = cartLines.some((l) => l.id === p.id && (l.v ?? '') === (v?.id ?? ''));
  function addToCart(go: boolean) {
    if (opts && !v) { setNeedPick(true); return; }
    cartApi.add(p!.id, qty, max, v?.id);
    if (go) router.push('/shop/checkout'); else setAdded(true);
  }
  const cat = cats.find((c) => c.id === p.category_id);
  const low = settings?.low_stock_at ?? 3;
  const free = settings?.free_shipping_over_pkr && shown.price_pkr >= settings.free_shipping_over_pkr;
  const galleryW = wide ? 460 : mid ? Math.min(420, width * 0.48) : Math.min(width, 640) - 24;
  const align = isRTL ? { textAlign: 'right' as const } : null;

  const gallery = (
    <View style={{ width: galleryW, gap: 10 }}>
      <View style={[st.main, { height: galleryW }]}>
        {imgs[img] ? <Image source={{ uri: imageUrl(imgs[img].storage_path) }} style={st.mainImg} resizeMode="contain" accessibilityLabel={pname(p, lang)} />
          : <Icon name="image-outline" size={64} color="#B8BDBD" />}
      </View>
      {imgs.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {imgs.map((m, i) => (
            <Pressable key={m.id} accessibilityRole="button" accessibilityLabel={tr(`Photo ${i + 1}`, `تصویر ${i + 1}`)} onPress={() => setImg(i)}
              style={[st.thumb, i === img && st.thumbOn]}>
              <Image source={{ uri: imageUrl(m.storage_path) }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );

  const info = (
    <View style={{ flex: 1, minWidth: 0, gap: 10 }}>
      <Text style={[st.name, align]}>{pname(p, lang)}</Text>
      {p.rating_count ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 14, color: S.text }}>{Number(p.rating_avg ?? 0).toFixed(1)}</Text>
          <Stars value={Number(p.rating_avg ?? 0)} count={p.rating_count} size={16} onPress={scroll} />
        </View>
      ) : null}
      <Text style={st.byline}>{tr('Sold by', 'فروخت کنندہ')} <Text style={{ color: S.link, fontWeight: '600' }}>Zaujyn Shop</Text>
        {p.sku ? `  ·  ${tr('Code', 'کوڈ')}: ${p.sku}` : ''}</Text>
      <View style={st.hr} />
      <Price p={shown} big />
      <Text style={st.small}>{free ? tr('FREE delivery on this item', 'اس چیز پر مفت ڈیلیوری')
        : tr(`Delivery ${money(settings?.shipping_fee_pkr ?? 0)}`, `ڈیلیوری ${money(settings?.shipping_fee_pkr ?? 0)}`)}</Text>
      <View style={st.badges}>
        {([['cash-outline', tr('Cash on delivery', 'کیش آن ڈیلیوری')], ['call-outline', tr('Confirmed by phone', 'فون پر تصدیق')],
          ['cube-outline', tr('Courier delivery', 'کورئیر ڈیلیوری')], ['shield-checkmark-outline', tr('Sold by Zaujyn', 'زوجین کی طرف سے')]] as const).map(([i, t]) => (
          <View key={i} style={st.badge}>
            <View style={st.badgeIcon}><Icon name={i} size={22} color={S.link} /></View>
            <Text style={st.badgeText}>{t}</Text>
          </View>
        ))}
      </View>
      <View style={st.hr} />
      {pdesc(p, lang) ? (
        <View style={{ gap: 6 }}>
          <Text style={st.h3}>{tr('About this item', 'اس چیز کے بارے میں')}</Text>
          <Text style={[st.desc, align]}>{pdesc(p, lang)}</Text>
        </View>
      ) : null}
      {p.weight_grams ? <Text style={st.small}>{tr('Weight', 'وزن')}: {p.weight_grams >= 1000 ? `${p.weight_grams / 1000} kg` : `${p.weight_grams} g`}</Text> : null}
    </View>
  );

  const chips = (label: string, values: string[], cur: string | null, onPick: (x: string) => void, inStock: (x: string) => boolean, id: string) => (
    <View style={{ gap: 6 }}>
      <Text style={st.optLabel}>{label}: <Text style={{ fontWeight: '700' }}>{cur ?? tr('choose', 'منتخب کریں')}</Text></Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {values.map((x) => {
          const ok = inStock(x);
          return (
            <Pressable key={x} testID={`${id}-${x}`} accessibilityRole="radio" accessibilityState={{ selected: cur === x }}
              onPress={() => onPick(x)} style={[st.opt, cur === x && st.optOn, !ok && st.optOut]}>
              <Text style={[st.optText, !ok && { color: S.muted, textDecorationLine: 'line-through' }]}>{x}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
  const picker = opts && vs.length > 0 ? (
    <View style={{ gap: 10 }}>
      {chips(p.option1_name || tr('Option', 'انتخاب'), values1, o1, pick1,
        (x) => vs.some((y) => y.option1 === x && y.stock > 0), 'opt1')}
      {two && chips(p.option2_name || tr('Option', 'انتخاب'), values2, o2, (x) => { setO2(x); setNeedPick(false); setQty(1); },
        (x) => vs.some((y) => y.option2 === x && (!o1 || y.option1 === o1) && y.stock > 0), 'opt2')}
      {needPick && <Text style={{ color: S.warn, fontWeight: '700' }}>{tr(`Please choose ${[p.option1_name, two ? p.option2_name : null].filter(Boolean).join(' and ') || 'an option'}.`, 'براہِ کرم انتخاب کریں۔')}</Text>}
    </View>
  ) : null;

  const buyBox = (
    <View style={[st.buy, wide ? { width: 270 } : { width: '100%' }]}>
      <Price p={shown} />
      <Text style={st.small}>{free ? tr('FREE delivery', 'مفت ڈیلیوری') : tr('Cash on delivery all over Pakistan', 'پورے پاکستان میں کیش آن ڈیلیوری')}</Text>
      {picker}
      <Text style={[st.stock, { color: stock <= 0 ? S.warn : stock <= low ? S.warn : S.ok }]}>
        {stock <= 0 ? tr(v ? 'This option is out of stock' : 'Currently out of stock', 'فی الحال ختم ہے') : stock <= low ? tr(`Only ${stock} left in stock`, `صرف ${stock} باقی`) : tr('In stock', 'دستیاب')}
      </Text>
      {v ? <Text style={st.small}>{tr('Selected', 'منتخب')}: {variantLabel(v)}</Text> : null}
      {max > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{ color: S.text, fontSize: 14 }}>{tr('Quantity', 'تعداد')}:</Text>
          <QtyStepper qty={qty} max={max} onChange={(n) => setQty(Math.max(1, n))} />
        </View>
      )}
      {added && (
        <View style={st.added}><Icon name="checkmark-circle" size={20} color={S.ok} /><Text style={{ color: S.ok, fontWeight: '700' }}>{tr('Added to cart', 'ٹوکری میں ڈال دیا')}</Text></View>
      )}
      <ShopButton testID="add-to-cart" kind={inCart ? 'added' : 'cart'} icon={inCart ? 'checkmark' : undefined}
        disabled={max <= 0 && !(opts && !v)} title={inCart ? tr('Added to cart', 'ٹوکری میں ڈال دیا') : tr('Add to cart', 'ٹوکری میں ڈالیں')}
        onPress={() => addToCart(false)} />
      <ShopButton testID="buy-now" kind="buy" disabled={(max <= 0 && !(opts && !v)) || settings?.is_open === false} title={tr('Buy now', 'ابھی خریدیں')}
        onPress={() => addToCart(true)} />
      {added && <ShopButton kind="plain" title={tr('Go to cart', 'ٹوکری دیکھیں')} onPress={() => router.push('/shop/cart')} />}
      {stock <= 0 && (!opts || v) ? <NotifyMe p={p} v={v} /> : null}
      <ShareRow p={p} />
      <View style={st.facts}>
        <Fact k={tr('Ships from', 'ترسیل')} v="Zaujyn Shop" />
        <Fact k={tr('Sold by', 'فروخت کنندہ')} v="Zaujyn Shop" />
        <Fact k={tr('Payment', 'ادائیگی')} v={tr('Cash on delivery', 'کیش آن ڈیلیوری')} />
      </View>
    </View>
  );

  return (
    <ShopScreen>
      <View style={st.crumbs}>
        <Pressable accessibilityRole="link" onPress={() => router.push('/shop')}><Text style={st.crumb}>{tr('Shop', 'شاپ')}</Text></Pressable>
        {cat && <>
          <Text style={st.crumbSep}>›</Text>
          <Pressable accessibilityRole="link" onPress={() => router.push(`/shop?cat=${cat.slug}`)}><Text style={st.crumb}>{catName(cat, lang)}</Text></Pressable>
        </>}
      </View>
      <Box pad={mid ? 20 : 12} style={{ gap: 20 }}>
        <View style={{ flexDirection: mid ? 'row' : 'column', gap: 24, alignItems: 'flex-start' }}>
          {gallery}
          {wide ? <>{info}{buyBox}</> : <View style={{ flex: 1, width: mid ? undefined : '100%', gap: 16 }}>{info}{buyBox}</View>}
        </View>
      </Box>
      <ProductReviews p={p} />
      <MoreLikeThis p={p} />
    </ShopScreen>
  );
}

// Out of stock: leave a mobile number and the shop sends a WhatsApp when it is back.
function NotifyMe({ p, v }: { p: ShopProduct; v: ShopVariant | null }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => { setDone(false); setErr(null); }, [p.id, v?.id]);
  if (done) {
    return (
      <View style={st.notify}><Icon name="checkmark-circle" size={20} color={S.ok} />
        <Text style={{ flex: 1, color: S.ok, fontWeight: '700' }}>{tr('Done! We will send you a WhatsApp when it is back.', 'ہو گیا! واپس آنے پر ہم آپ کو واٹس ایپ کریں گے۔')}</Text></View>
    );
  }
  if (!open) return <ShopButton kind="dark" icon="notifications-outline" testID="notify-open" title={tr('Tell me when it is back', 'واپس آنے پر بتائیں')} onPress={() => setOpen(true)} />;
  async function send() {
    if (!/^(0?3\d{9}|923\d{9})$/.test(phone.replace(/\D/g, ''))) { setErr(tr('Write a mobile number like 03001234567', 'موبائل نمبر اس طرح لکھیں: 03001234567')); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc('shop_request_stock_alert', { p_product: p.id, p_variant: v?.id ?? null, p_phone: phone, p_name: name.trim() || null });
    setBusy(false);
    if (error) { setErr(shopError(error.message, tr)); return; }
    setDone(true);
  }
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 13.5, color: S.text }}>{tr('Leave your WhatsApp number. We will message you once when this is back in stock.',
        'اپنا واٹس ایپ نمبر لکھیں۔ یہ چیز واپس آنے پر ہم آپ کو ایک بار پیغام بھیجیں گے۔')}</Text>
      <Field label={tr('Your name', 'آپ کا نام')} value={name} onChangeText={setName} maxLength={60} />
      <Field label={tr('WhatsApp number', 'واٹس ایپ نمبر')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="03001234567"
        error={err} testID="notify-phone" />
      <ShopButton kind="dark" title={tr('Notify me', 'مجھے بتائیں')} loading={busy} onPress={send} testID="notify-send" />
    </View>
  );
}

function ShareRow({ p }: { p: ShopProduct }) {
  const { lang } = useI18n();
  const tr = useTr();
  const [copied, setCopied] = useState(false);
  const url = productUrl(p.slug);
  return (
    <View style={{ flexDirection: 'row', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
      <Pressable accessibilityRole="link" testID="share-whatsapp" style={st.share}
        onPress={() => { if (typeof window !== 'undefined') window.open(shareOnWhatsApp(`${pname(p, lang)} – ${url}`), '_blank', 'noopener'); }}>
        <Icon name="logo-whatsapp" size={18} color="#1DA851" /><Text style={st.shareText}>{tr('Share', 'شیئر کریں')}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" testID="share-copy" style={st.share}
        onPress={() => copyText(url).then((ok) => { if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1800); } })}>
        <Icon name={copied ? 'checkmark' : 'link-outline'} size={18} color={S.link} />
        <Text style={st.shareText}>{copied ? tr('Link copied', 'لنک کاپی ہو گیا') : tr('Copy link', 'لنک کاپی کریں')}</Text>
      </Pressable>
    </View>
  );
}

// Other products from the same category
function MoreLikeThis({ p }: { p: ShopProduct }) {
  const tr = useTr();
  const { gap, cardWidth } = useGrid();
  const [items, setItems] = useState<ShopProduct[]>([]);
  useEffect(() => {
    let req = supabase.from('shop_products').select(PRODUCT_COLUMNS).eq('is_listed', true).neq('id', p.id);
    if (p.category_id) req = req.eq('category_id', p.category_id);
    req.order('is_featured', { ascending: false }).order('created_at', { ascending: false }).limit(10)
      .then(({ data }) => setItems((data ?? []) as unknown as ShopProduct[]));
  }, [p.id, p.category_id]);
  if (!items.length) return null;
  return (
    <Box>
      <Text style={{ fontSize: 20, fontWeight: '800', color: S.text }}>{tr('More like this', 'اسی طرح کی مزید چیزیں')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap }}>
        {items.map((x) => <ProductCard key={x.id} p={x} width={Math.min(cardWidth, 200)} />)}
      </ScrollView>
    </Box>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return <View style={{ flexDirection: 'row', gap: 8 }}><Text style={{ color: S.muted, fontSize: 13, width: 80 }}>{k}</Text><Text style={{ color: S.text, fontSize: 13, flex: 1 }}>{v}</Text></View>;
}

const st = StyleSheet.create({
  optLabel: { fontSize: 14, color: S.text },
  opt: { minWidth: 44, minHeight: 36, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: S.line, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  optOn: { borderColor: S.link, borderWidth: 2, backgroundColor: '#EDF7FA' },
  optOut: { backgroundColor: S.soft, borderStyle: 'dashed' },
  optText: { fontSize: 14, color: S.text, fontWeight: '600' },
  crumbs: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  crumb: { color: S.link, fontSize: 13.5 },
  crumbSep: { color: S.muted },
  main: { width: '100%', backgroundColor: S.soft, borderRadius: 6, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  mainImg: { position: 'absolute', top: 10, left: 10, right: 10, bottom: 10 },
  thumb: { width: 64, height: 64, borderRadius: 6, overflow: 'hidden', borderWidth: 2, borderColor: S.line, backgroundColor: S.soft },
  thumbOn: { borderColor: S.orangeEdge },
  name: { fontSize: 24, fontWeight: '500', color: S.text, lineHeight: 31 },
  byline: { fontSize: 13.5, color: S.muted },
  hr: { height: 1, backgroundColor: '#E3E6E6' },
  small: { fontSize: 13.5, color: S.muted },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingVertical: 4 },
  badge: { width: 82, alignItems: 'center', gap: 6 },
  badgeIcon: { width: 46, height: 46, borderRadius: 23, backgroundColor: '#EAF4F8', alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 12, color: S.link, textAlign: 'center' },
  h3: { fontSize: 17, fontWeight: '800', color: S.text },
  desc: { fontSize: 15, lineHeight: 23, color: S.text },
  buy: { borderWidth: 1, borderColor: S.line, borderRadius: 8, padding: 16, gap: 10, backgroundColor: '#fff' },
  stock: { fontSize: 17, fontWeight: '600' },
  added: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  facts: { gap: 4, marginTop: 4 },
  notify: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#E6F4EA', borderRadius: 6, padding: 10 },
  share: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
  shareText: { color: S.link, fontSize: 14, fontWeight: '600' },
});
