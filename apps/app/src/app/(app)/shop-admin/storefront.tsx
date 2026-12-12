import { useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useCallback, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Icon } from '../../../components/kit';
import { BannerCarousel } from '../../../components/ShopBanners';
import { a, Check, Chip, Chips, Col, Cols, H2, Muted } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import {
  BANNER_THEMES, DEFAULT_SECTIONS, HOME_SECTIONS, imageUrl, type BannerTheme, type HomeSection, type ShopBanner, type ShopCategory,
  type ShopCollection, type ShopSettings,
} from '../../../lib/shop';
import { adminShopError, dayEndExclusive, dayStart, isDate, toDay } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';
import { pickImage, prepareImage } from '../../../lib/upload';

type Form = {
  id: string | null; title_en: string; title_ur: string; subtitle_en: string; subtitle_ur: string; button_en: string; button_ur: string;
  link: string; image_path: string | null; theme: BannerTheme; from: string; to: string; sort: string; active: boolean;
};
const blank: Form = { id: null, title_en: '', title_ur: '', subtitle_en: '', subtitle_ur: '', button_en: 'Shop now', button_ur: 'ابھی خریدیں',
  link: '/shop', image_path: null, theme: 'gold', from: '', to: '', sort: '0', active: true };
const LINK_RE = /^\/shop(\/[a-z0-9/-]*)?(\?[A-Za-z0-9=&%_.+-]*)?$/;
const now = () => Date.now();
const live = (b: ShopBanner) => b.is_active && (!b.starts_at || Date.parse(b.starts_at) <= now()) && (!b.ends_at || Date.parse(b.ends_at) > now());

export default function Storefront() {
  const [sections, setSections] = useState<HomeSection[]>(DEFAULT_SECTIONS);
  const [seoTitle, setSeoTitle] = useState('');
  const [seoDesc, setSeoDesc] = useState('');
  const [banners, setBanners] = useState<ShopBanner[]>([]);
  const [cats, setCats] = useState<ShopCategory[]>([]);
  const [cols, setCols] = useState<ShopCollection[]>([]);
  const [f, setF] = useState<Form>(blank);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [s, b, c, k] = await Promise.all([
      supabase.from('shop_settings').select('*').maybeSingle(),
      supabase.from('shop_banners').select('*').order('sort').order('created_at'),
      supabase.from('shop_categories').select('*').order('sort'),
      supabase.from('shop_collections').select('*').order('sort'),
    ]);
    const st = s.data as ShopSettings | null;
    if (st) { setSections((st.home_sections?.length ? st.home_sections : DEFAULT_SECTIONS) as HomeSection[]); setSeoTitle(st.seo_title ?? ''); setSeoDesc(st.seo_description ?? ''); }
    if (b.error) setMsg({ kind: 'error', text: adminShopError(b.error.message) });
    setBanners((b.data ?? []) as ShopBanner[]); setCats((k.data ?? []) as ShopCategory[]); setCols((c.data ?? []) as ShopCollection[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const ok = (text: string) => { setMsg({ kind: 'success', text }); load(); };
  const fail = (text: string) => setMsg({ kind: 'error', text });

  // ---- home page order ----
  const all = HOME_SECTIONS.map((h) => h.code);
  const ordered = [...sections, ...all.filter((c) => !sections.includes(c))];
  const toggle = (c: HomeSection) => c !== 'all' && setSections((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c]));
  const move = (c: HomeSection, d: -1 | 1) => setSections((x) => {
    const i = x.indexOf(c); const j = i + d;
    if (i < 0 || j < 0 || j >= x.length) return x;
    const y = [...x]; [y[i], y[j]] = [y[j], y[i]]; return y;
  });
  async function saveHome() {
    if (seoTitle.trim().length > 70 || seoDesc.trim().length > 170) { fail('The Google title can be up to 70 letters and the description up to 170.'); return; }
    setBusy(true);
    const { error } = await supabase.rpc('shop_set_storefront', { p_sections: sections, p_seo_title: seoTitle.trim() || null, p_seo_description: seoDesc.trim() || null });
    setBusy(false);
    if (error) fail(adminShopError(error.message)); else ok('Home page and search text saved. Customers see it straight away.');
  }

  // ---- banners ----
  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const edit = (b: ShopBanner) => setF({
    id: b.id, title_en: b.title_en, title_ur: b.title_ur ?? '', subtitle_en: b.subtitle_en ?? '', subtitle_ur: b.subtitle_ur ?? '',
    button_en: b.button_en ?? '', button_ur: b.button_ur ?? '', link: b.link ?? '', image_path: b.image_path, theme: b.theme,
    from: toDay(b.starts_at), to: toDay(b.ends_at, true), sort: String(b.sort), active: b.is_active,
  });
  async function upload() {
    const picked = await pickImage();
    if (!picked) return;
    setBusy(true);
    try {
      const img = await prepareImage(picked, { max: 1600 });
      const path = `banners/${randomUUID()}.${img.ext}`;
      const up = await supabase.storage.from('shop-images').upload(path, img.body, { contentType: img.type, cacheControl: '31536000', upsert: false });
      if (up.error) throw up.error;
      set('image_path')(path);
    } catch (e) { fail(adminShopError((e as Error).message || 'Could not upload the picture.')); } finally { setBusy(false); }
  }
  async function saveBanner() {
    setMsg(null);
    const link = f.link.trim();
    if (f.title_en.trim().length < 2) { fail('Write a title for the banner.'); return; }
    if (link && !LINK_RE.test(link)) { fail('The link must be a shop page, for example /shop?cat=jewellery or /shop/p/kundan-set.'); return; }
    if ((f.from && !isDate(f.from)) || (f.to && !isDate(f.to)) || (f.from && f.to && f.to < f.from)) { fail('Write dates like 2026-12-20, and the end on or after the start.'); return; }
    const row = {
      title_en: f.title_en.trim(), title_ur: f.title_ur.trim() || null, subtitle_en: f.subtitle_en.trim() || null, subtitle_ur: f.subtitle_ur.trim() || null,
      button_en: f.button_en.trim() || null, button_ur: f.button_ur.trim() || null, link: link || null, image_path: f.image_path, theme: f.theme,
      starts_at: f.from ? dayStart(f.from) : null, ends_at: f.to ? dayEndExclusive(f.to) : null, sort: Number(f.sort) || 0, is_active: f.active,
    };
    setBusy(true);
    const { error } = f.id ? await supabase.from('shop_banners').update(row).eq('id', f.id) : await supabase.from('shop_banners').insert(row);
    setBusy(false);
    if (error) { fail(adminShopError(error.message)); return; }
    setF(blank); ok(f.id ? 'Banner saved.' : 'Banner added.');
  }
  async function remove(b: ShopBanner) {
    const { error } = await supabase.from('shop_banners').delete().eq('id', b.id);
    if (error) fail(adminShopError(error.message)); else { if (f.id === b.id) setF(blank); ok(`“${b.title_en}” removed.`); }
  }

  const preview: ShopBanner = {
    id: 'preview', title_en: f.title_en || 'Your banner title', title_ur: f.title_ur || null, subtitle_en: f.subtitle_en || null,
    subtitle_ur: f.subtitle_ur || null, button_en: f.button_en || null, button_ur: f.button_ur || null, link: null, image_path: f.image_path,
    theme: f.theme, starts_at: null, ends_at: null, sort: 0, is_active: true,
  };
  const presets = [
    { label: 'Shop home', link: '/shop' }, { label: "Today's deals", link: '/shop?deals=1' },
    ...cats.map((c) => ({ label: c.name_en, link: `/shop?cat=${c.slug}` })),
    ...cols.filter((c) => c.is_active).map((c) => ({ label: `Collection: ${c.name_en}`, link: `/shop?col=${c.slug}` })),
  ];
  const gTitle = seoTitle.trim() || 'Zaujyn Shop — wedding items, clothes, jewellery, gifts & toys';
  const gDesc = seoDesc.trim() || 'Shop wedding items, clothes, jewellery, gifts and kids’ toys with cash on delivery all over Pakistan.';

  return (
    <View style={{ gap: space(4) }}>
      <PageTitle title="Storefront" sub="What customers see on the shop's home page, and how the shop shows on Google." />
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}

      <Panel>
        <H2>Home page sections</H2>
        <Muted>Tick what to show and use the arrows to change the order. “All products” is always shown.</Muted>
        <View style={{ gap: space(2), marginTop: space(3) }}>
          {ordered.map((c) => {
            const h = HOME_SECTIONS.find((x) => x.code === c)!;
            const on = sections.includes(c);
            const i = sections.indexOf(c);
            return (
              <View key={c} style={[st.secRow, !on && { opacity: 0.6 }]} testID={`sec-${c}`}>
                <Check on={on} onPress={() => toggle(c)} testID={`sec-on-${c}`} label={h.en} />
                <Text style={st.secHelp} numberOfLines={2}>{h.help}</Text>
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  <Pressable accessibilityLabel={`Move ${h.en} up`} disabled={!on || i <= 0} onPress={() => move(c, -1)} style={st.arrow} testID={`sec-up-${c}`}>
                    <Icon name="chevron-up" size={18} color={on && i > 0 ? colors.text : colors.border} /></Pressable>
                  <Pressable accessibilityLabel={`Move ${h.en} down`} disabled={!on || i >= sections.length - 1} onPress={() => move(c, 1)} style={st.arrow} testID={`sec-down-${c}`}>
                    <Icon name="chevron-down" size={18} color={on && i < sections.length - 1 ? colors.text : colors.border} /></Pressable>
                </View>
              </View>
            );
          })}
        </View>

        <View style={{ marginTop: space(5), gap: space(3) }}>
          <H2>Google search text</H2>
          <Muted>The shop's title and short description on Google and in WhatsApp link previews. Leave empty to use the standard text.</Muted>
          <Field label={`Title (${seoTitle.trim().length}/70)`} value={seoTitle} onChangeText={setSeoTitle} maxLength={70} testID="seo-title" />
          <Field label={`Description (${seoDesc.trim().length}/170)`} value={seoDesc} onChangeText={setSeoDesc} maxLength={170} multiline testID="seo-desc" />
          <View style={st.google}>
            <Text style={st.gUrl}>zaujyn.com › shop</Text>
            <Text style={st.gTitle} numberOfLines={1}>{gTitle}</Text>
            <Text style={st.gDesc} numberOfLines={2}>{gDesc}</Text>
          </View>
          <Button title="Save home page" onPress={saveHome} loading={busy} testID="save-home" />
        </View>
      </Panel>

      <Panel>
        <H2>Banners</H2>
        <Muted>The big slides at the top of the shop. They change every 6 seconds. Without any live banner, the standard welcome panel shows.</Muted>
        <View style={{ gap: space(2), marginTop: space(3) }}>
          {banners.length === 0 ? <Muted>No banners yet. Add your first one below.</Muted> : null}
          {banners.map((b) => (
            <View key={b.id} style={st.bRow} testID="banner-row">
              <View style={[st.swatch, { backgroundColor: BANNER_THEMES[b.theme].bg, borderColor: BANNER_THEMES[b.theme].edge }]}>
                {b.image_path ? <Image source={{ uri: imageUrl(b.image_path) }} style={{ width: '100%', height: '100%', borderRadius: 6 }} /> : null}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={st.bTitle} numberOfLines={1}>{b.title_en}</Text>
                <Text style={a.muted} numberOfLines={1}>
                  {live(b) ? 'Showing now' : !b.is_active ? 'Switched off' : b.starts_at && Date.parse(b.starts_at) > now() ? `Starts ${toDay(b.starts_at)}` : 'Ended'}
                  {b.ends_at ? ` · until ${toDay(b.ends_at, true)}` : ''} · {b.link ?? 'no link'}
                </Text>
              </View>
              <Chip label="Edit" onPress={() => edit(b)} testID="banner-edit" />
              <Chip label="Remove" tone="danger" on onPress={() => remove(b)} testID="banner-remove" />
            </View>
          ))}
        </View>

        <View style={{ marginTop: space(5), gap: space(3) }}>
          <H2>{f.id ? 'Edit banner' : 'New banner'}</H2>
          <Cols>
            <Col><Field label="Title (English)" value={f.title_en} onChangeText={set('title_en')} maxLength={80} testID="b-title" /></Col>
            <Col><Field label="Title (Urdu)" value={f.title_ur} onChangeText={set('title_ur')} maxLength={80} /></Col>
          </Cols>
          <Cols>
            <Col><Field label="Small text (English)" value={f.subtitle_en} onChangeText={set('subtitle_en')} maxLength={160} testID="b-sub" /></Col>
            <Col><Field label="Small text (Urdu)" value={f.subtitle_ur} onChangeText={set('subtitle_ur')} maxLength={160} /></Col>
          </Cols>
          <Cols>
            <Col><Field label="Button (English)" value={f.button_en} onChangeText={set('button_en')} maxLength={30} /></Col>
            <Col><Field label="Button (Urdu)" value={f.button_ur} onChangeText={set('button_ur')} maxLength={30} /></Col>
          </Cols>
          <Field label="Button opens" help="A shop page. Tap a choice below or write your own." value={f.link} onChangeText={set('link')} autoCapitalize="none" testID="b-link" />
          <Chips>{presets.map((p) => <Chip key={p.link} label={p.label} on={f.link === p.link} onPress={() => set('link')(p.link)} />)}</Chips>
          <Chips label="Colour">
            {(Object.keys(BANNER_THEMES) as BannerTheme[]).map((t) => <Chip key={t} label={BANNER_THEMES[t].label} on={f.theme === t} onPress={() => set('theme')(t)} testID={`b-theme-${t}`} />)}
          </Chips>
          <Row style={{ alignItems: 'center', flexWrap: 'wrap', gap: space(3) }}>
            <Button title={f.image_path ? 'Change picture' : 'Add picture (optional)'} variant="secondary" onPress={upload} loading={busy} testID="b-image" />
            {f.image_path ? <Chip label="Remove picture" onPress={() => set('image_path')(null)} /> : null}
          </Row>
          <Muted>A wide picture works best (about 1600 × 600). It shows on the right on computers and behind the text on phones.</Muted>
          <Cols>
            <Col><Field label="Show from" placeholder="2026-12-20" value={f.from} onChangeText={set('from')} testID="b-from" /></Col>
            <Col><Field label="Show until" placeholder="2026-12-31" value={f.to} onChangeText={set('to')} testID="b-to" /></Col>
            <Col><Field label="Order" help="Smaller numbers show first." value={f.sort} onChangeText={(v) => set('sort')(v.replace(/[^\d-]/g, ''))} keyboardType="number-pad" /></Col>
          </Cols>
          <Check on={f.active} onPress={() => set('active')(!f.active)} label="Switched on" />
          <Text style={a.label}>Preview</Text>
          <BannerCarousel banners={[preview]} />
          <Row style={{ gap: space(3), flexWrap: 'wrap' }}>
            <Button title={f.id ? 'Save banner' : 'Add banner'} onPress={saveBanner} loading={busy} testID="b-save" />
            {f.id ? <Button title="Cancel" variant="secondary" onPress={() => setF(blank)} /> : null}
          </Row>
        </View>
      </Panel>
    </View>
  );
}

const st = StyleSheet.create({
  secRow: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3), borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: '#fff', flexWrap: 'wrap' },
  secHelp: { flex: 1, minWidth: 140, fontSize: 12.5, color: colors.muted },
  arrow: { width: 36, height: 36, borderRadius: 8, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  google: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(4), backgroundColor: '#fff', gap: 2 },
  gUrl: { fontSize: 12.5, color: '#202124' },
  gTitle: { fontSize: 18, color: '#1a0dab' },
  gDesc: { fontSize: 13.5, color: '#4d5156' },
  bRow: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3), borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: '#fff', flexWrap: 'wrap' },
  swatch: { width: 64, height: 36, borderRadius: 6, borderWidth: 1 },
  bTitle: { fontSize: 14.5, fontWeight: '700', color: colors.text },
});
