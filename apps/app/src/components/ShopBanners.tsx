import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useI18n, useTr } from '../lib/i18n';
import { BANNER_THEMES, imageUrl, type ShopBanner } from '../lib/shop';
import { Icon } from './kit';
import { S, ShopButton } from './shop';

// The slides at the top of the shop. They move on every 6 seconds (not for people who turned off motion,
// and not while a finger or mouse is on them). Arrows on big screens, dots everywhere.
export function BannerCarousel({ banners }: { banners: ShopBanner[] }) {
  const { lang } = useI18n();
  const tr = useTr();
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [still, setStill] = useState(false);
  const fade = useRef(new Animated.Value(1)).current;
  const n = banners.length;
  const at = n ? i % n : 0;

  useEffect(() => { AccessibilityInfo.isReduceMotionEnabled?.().then((r) => setStill(!!r)).catch(() => {}); }, []);
  useEffect(() => {
    if (n < 2 || paused || still) return;
    const t = setInterval(() => setI((x) => (x + 1) % n), 6000);
    return () => clearInterval(t);
  }, [n, paused, still]);
  useEffect(() => {
    if (still) return;
    fade.setValue(0.25);
    Animated.timing(fade, { toValue: 1, duration: 450, useNativeDriver: false }).start();
  }, [at, still, fade]);

  if (!n) return null;
  const b = banners[at];
  const th = BANNER_THEMES[b.theme] ?? BANNER_THEMES.gold;
  const title = lang === 'ur' && b.title_ur ? b.title_ur : b.title_en;
  const sub = lang === 'ur' && b.subtitle_ur ? b.subtitle_ur : b.subtitle_en;
  const btn = (lang === 'ur' && b.button_ur ? b.button_ur : b.button_en) || tr('Shop now', 'خریداری کریں');
  const go = () => { if (b.link) router.push(b.link as never); };
  const move = (d: number) => setI((x) => (x + d + n) % n);

  return (
    <View testID="banner-carousel" onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)}
      style={[st.wrap, { backgroundColor: th.bg, borderColor: th.edge }]}>
      <Animated.View style={{ opacity: fade, flexDirection: wide ? 'row' : 'column-reverse', minHeight: wide ? 260 : undefined }}>
        <View style={{ flex: 1, gap: 10, justifyContent: 'center', padding: wide ? 32 : 20, paddingLeft: wide && n > 1 ? 64 : wide ? 32 : 20, paddingBottom: wide ? 40 : 34 }}>
          <Text style={[st.title, { color: th.fg }, !wide && { fontSize: 25, lineHeight: 31 }]} accessibilityRole="header">{title}</Text>
          {sub ? <Text style={[st.sub, { color: th.sub }]}>{sub}</Text> : null}
          {b.link ? (
            <View style={{ flexDirection: 'row', marginTop: 6 }}>
              <ShopButton kind="cart" title={btn} onPress={go} testID={`banner-go-${at}`} />
            </View>
          ) : null}
        </View>
        {b.image_path ? (
          <Pressable accessibilityRole={b.link ? 'link' : undefined} accessibilityLabel={title} onPress={b.link ? go : undefined}
            style={[st.art, wide ? { width: Math.min(460, width * 0.42) } : { height: Math.min(220, width * 0.5) }]}>
            <Image source={{ uri: imageUrl(b.image_path) }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          </Pressable>
        ) : null}
      </Animated.View>
      {n > 1 && (
        <>
          {wide && (
            <>
              <Pressable accessibilityRole="button" accessibilityLabel={tr('Previous slide', 'پچھلی سلائیڈ')} onPress={() => move(-1)} style={[st.arrow, { left: 8 }]}>
                <Icon name="chevron-back" size={22} color={S.text} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={tr('Next slide', 'اگلی سلائیڈ')} onPress={() => move(1)} style={[st.arrow, { right: 8 }]}>
                <Icon name="chevron-forward" size={22} color={S.text} />
              </Pressable>
            </>
          )}
          <View style={st.dots}>
            {banners.map((x, k) => (
              <Pressable key={x.id} accessibilityRole="button" accessibilityLabel={tr(`Slide ${k + 1} of ${n}`, `سلائیڈ ${k + 1} از ${n}`)}
                accessibilityState={{ selected: k === at }} onPress={() => setI(k)} hitSlop={8}
                style={[st.dot, { backgroundColor: k === at ? th.fg : 'transparent', borderColor: th.fg }]} />
            ))}
          </View>
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { borderRadius: 8, overflow: 'hidden', borderWidth: 1 },
  title: { fontSize: 34, fontWeight: '800', lineHeight: 40, letterSpacing: -0.5 },
  sub: { fontSize: 15.5, lineHeight: 22 },
  art: { overflow: 'hidden', backgroundColor: '#00000010' },
  arrow: { position: 'absolute', top: '50%', marginTop: -20, width: 40, height: 40, borderRadius: 20, backgroundColor: '#FFFFFFE6',
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: S.line },
  dots: { position: 'absolute', bottom: 12, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5, borderWidth: 1.5 },
});
