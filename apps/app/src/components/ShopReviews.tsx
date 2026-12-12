import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useI18n, useTr } from '../lib/i18n';
import { imageUrl, shopError, type OrderView, type ShopProduct, type ShopReview } from '../lib/shop';
import { supabase } from '../lib/supabase';
import { Icon } from './kit';
import { Box, S, ShopButton, Stars } from './shop';
import { Banner, Field } from './ui';

const when = (iso: string, lang: string) =>
  new Date(iso).toLocaleDateString(lang === 'ur' ? 'ur-PK' : 'en-PK', { day: 'numeric', month: 'long', year: 'numeric' });

// Customer reviews on a product page: average, how many of each star, and the reviews with the shop's replies.
export function ProductReviews({ p }: { p: ShopProduct }) {
  const { lang } = useI18n();
  const tr = useTr();
  const [list, setList] = useState<ShopReview[] | null>(null);
  const [dist, setDist] = useState<number[]>([0, 0, 0, 0, 0]);
  const [all, setAll] = useState(false);

  useEffect(() => {
    setList(null);
    supabase.from('shop_reviews').select('id,product_id,rating,body,name,city,reply,replied_at,created_at')
      .eq('product_id', p.id).order('created_at', { ascending: false }).limit(60)
      .then(({ data }) => setList((data ?? []) as ShopReview[]));
    supabase.from('shop_reviews').select('rating').eq('product_id', p.id).limit(5000)
      .then(({ data }) => {
        const d = [0, 0, 0, 0, 0];
        (data ?? []).forEach((r: { rating: number }) => { if (r.rating >= 1 && r.rating <= 5) d[r.rating - 1] += 1; });
        setDist(d);
      });
  }, [p.id]);

  const total = dist.reduce((a, b) => a + b, 0);
  const avg = total ? dist.reduce((a, n, i) => a + n * (i + 1), 0) / total : 0;
  const shown = all ? list ?? [] : (list ?? []).slice(0, 6);

  return (
    <Box pad={20} style={{ gap: 16 }}>
      <Text style={st.h2} nativeID="reviews">{tr('Customer reviews', 'خریداروں کی آراء')}</Text>
      {total === 0 ? (
        <Text style={st.muted}>{tr('No reviews yet. Customers can review an item after their order is delivered, from their order page.',
          'ابھی کوئی رائے نہیں۔ آرڈر پہنچنے کے بعد خریدار اپنے آرڈر کے صفحے سے رائے دے سکتے ہیں۔')}</Text>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 24 }}>
          <View style={{ gap: 8, minWidth: 240, flexBasis: 260, flexGrow: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Stars value={avg} size={20} />
              <Text style={st.avg}>{tr(`${avg.toFixed(1)} out of 5`, `5 میں سے ${avg.toFixed(1)}`)}</Text>
            </View>
            <Text style={st.muted}>{tr(`${total} ${total === 1 ? 'review' : 'reviews'}`, `${total} آراء`)}</Text>
            {[5, 4, 3, 2, 1].map((s) => {
              const n = dist[s - 1];
              const pct = total ? Math.round((n / total) * 100) : 0;
              return (
                <View key={s} style={st.barRow} accessible accessibilityLabel={tr(`${s} stars: ${pct}%`, `${s} ستارے: ${pct}٪`)}>
                  <Text style={st.barLabel}>{tr(`${s} star`, `${s} ستارے`)}</Text>
                  <View style={st.barTrack}><View style={[st.barFill, { width: `${pct}%` }]} /></View>
                  <Text style={st.barPct}>{pct}%</Text>
                </View>
              );
            })}
          </View>
          <View style={{ flex: 1, minWidth: 260, gap: 18 }}>
            {shown.map((r) => (
              <View key={r.id} style={{ gap: 6 }} testID="review">
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={st.avatar}><Icon name="person" size={16} color="#fff" /></View>
                  <Text style={st.name}>{r.name}{r.city ? ` · ${r.city}` : ''}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Stars value={r.rating} size={15} />
                  <Text style={st.verified}>{tr('Verified purchase', 'تصدیق شدہ خریداری')}</Text>
                </View>
                <Text style={st.muted}>{when(r.created_at, lang)}</Text>
                {r.body ? <Text style={st.body}>{r.body}</Text> : null}
                {r.reply ? (
                  <View style={st.reply}>
                    <Text style={st.replyHead}>{tr('Reply from Zaujyn Shop', 'زوجین شاپ کا جواب')}</Text>
                    <Text style={st.body}>{r.reply}</Text>
                  </View>
                ) : null}
              </View>
            ))}
            {(list?.length ?? 0) > 6 && !all && (
              <View style={{ flexDirection: 'row' }}><ShopButton kind="plain" title={tr('See more reviews', 'مزید آراء دیکھیں')} onPress={() => setAll(true)} /></View>
            )}
          </View>
        </View>
      )}
    </Box>
  );
}

// Tap a star (1 to 5)
function StarPicker({ value, onChange, testID }: { value: number; onChange: (n: number) => void; testID?: string }) {
  const tr = useTr();
  return (
    <View style={{ flexDirection: 'row', gap: 4 }} accessibilityRole="radiogroup">
      {[1, 2, 3, 4, 5].map((i) => (
        <Pressable key={i} accessibilityRole="radio" accessibilityState={{ checked: value === i }} testID={`${testID}-${i}`}
          accessibilityLabel={tr(`${i} star${i > 1 ? 's' : ''}`, `${i} ستارے`)} onPress={() => onChange(i)} hitSlop={4}>
          <Icon name={value >= i ? 'star' : 'star-outline'} size={32} color={S.star} />
        </Pressable>
      ))}
    </View>
  );
}

type ReviewItem = { product_id: string; name: string; name_ur: string | null; slug: string; image: string | null;
  review: { rating: number; body: string | null; name: string; status: string } | null };

// On a delivered order's page: rate each item.
export function OrderReviews({ o }: { o: OrderView }) {
  const { lang } = useI18n();
  const tr = useTr();
  const [data, setData] = useState<{ can_review: boolean; name: string; items: ReviewItem[] } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    supabase.rpc('shop_order_reviews', { p_order_no: o.order_no, p_token: o.token })
      .then(({ data: d }) => setData((d as typeof data) ?? null));
  }, [o.order_no, o.token, o.status, attempt]);
  if (!data || !data.can_review || !data.items.length) return null;
  return (
    <Box>
      <Text style={st.h2}>{tr('How were your items?', 'آپ کو چیزیں کیسی لگیں؟')}</Text>
      <Text style={st.muted}>{tr('Your review helps other families shop with confidence.', 'آپ کی رائے دوسرے خاندانوں کی خریداری میں مدد کرتی ہے۔')}</Text>
      {data.items.map((it) => (
        <ReviewForm key={it.product_id} o={o} it={it} defaultName={data.name} lang={lang} onDone={() => setAttempt((n) => n + 1)} />
      ))}
    </Box>
  );
}

function ReviewForm({ o, it, defaultName, lang, onDone }: { o: OrderView; it: ReviewItem; defaultName: string; lang: string; onDone: () => void }) {
  const tr = useTr();
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState('');
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const title = lang === 'ur' && it.name_ur ? it.name_ur : it.name;
  async function send() {
    if (!rating) { setErr(tr('Please choose 1 to 5 stars.', 'براہِ کرم 1 سے 5 ستارے منتخب کریں۔')); return; }
    setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc('shop_submit_review', { p_order_no: o.order_no, p_token: o.token, p_product: it.product_id,
      p_rating: rating, p_body: body.trim() || null, p_name: name.trim() || null });
    setBusy(false);
    if (error) { setErr(shopError(error.message, tr)); return; }
    setDone((data as { status: string }).status);
    onDone();
  }
  return (
    <View style={st.item} testID={`review-item-${it.slug}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={st.thumb}>
          {it.image ? <Image source={{ uri: imageUrl(it.image) }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            : <Icon name="image-outline" size={22} color="#B8BDBD" />}
        </View>
        <Text style={[st.name, { flex: 1 }]} numberOfLines={2}>{title}</Text>
      </View>
      {it.review ? (
        <View style={{ gap: 4 }}>
          <Stars value={it.review.rating} size={18} />
          {it.review.body ? <Text style={st.body}>{it.review.body}</Text> : null}
          <Text style={st.muted}>{it.review.status === 'published' ? tr('Thank you! Your review is on the product page.', 'شکریہ! آپ کی رائے چیز کے صفحے پر لگ گئی ہے۔')
            : tr('Thank you! Your review will appear after we check it.', 'شکریہ! جانچ کے بعد آپ کی رائے لگا دی جائے گی۔')}</Text>
        </View>
      ) : done ? (
        <Text style={{ color: S.ok, fontWeight: '700' }}>{tr('Thank you for your review!', 'آپ کی رائے کا شکریہ!')}</Text>
      ) : (
        <View style={{ gap: 8 }}>
          <StarPicker value={rating} onChange={(n) => { setRating(n); setErr(null); }} testID={`rate-${it.slug}`} />
          <Field label={tr('Your review (optional)', 'آپ کی رائے (اختیاری)')} value={body} onChangeText={setBody} multiline maxLength={1000}
            placeholder={tr('What did you like? How was the quality and packing?', 'کیا اچھا لگا؟ معیار اور پیکنگ کیسی تھی؟')} testID={`review-body-${it.slug}`} />
          <Field label={tr('Name shown with your review', 'رائے کے ساتھ دکھایا جانے والا نام')} value={name} onChangeText={setName} maxLength={40} />
          {err && <Banner kind="error">{err}</Banner>}
          <View style={{ flexDirection: 'row' }}>
            <ShopButton kind="cart" title={tr('Send review', 'رائے بھیجیں')} loading={busy} onPress={send} testID={`review-send-${it.slug}`} />
          </View>
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  h2: { fontSize: 20, fontWeight: '800', color: S.text },
  avg: { fontSize: 17, fontWeight: '700', color: S.text },
  muted: { color: S.muted, fontSize: 13.5 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barLabel: { width: 52, color: S.link, fontSize: 13.5 },
  barTrack: { flex: 1, height: 18, borderRadius: 4, backgroundColor: '#F0F2F2', borderWidth: 1, borderColor: '#D5D9D9', overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: S.star },
  barPct: { width: 38, textAlign: 'right', color: S.link, fontSize: 13.5 },
  avatar: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#B8BDBD', alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 14.5, fontWeight: '600', color: S.text },
  verified: { fontSize: 12.5, fontWeight: '700', color: S.warn },
  body: { fontSize: 14.5, lineHeight: 21, color: S.text },
  reply: { backgroundColor: S.soft, borderLeftWidth: 3, borderLeftColor: S.nav3, padding: 10, borderRadius: 4, gap: 4 },
  replyHead: { fontSize: 13, fontWeight: '800', color: S.text },
  item: { gap: 10, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#E3E6E6' },
  thumb: { width: 52, height: 52, borderRadius: 6, backgroundColor: S.soft, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
