import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Icon } from '../../../components/kit';
import { a, Check, Chip, Col, Cols, H2, Muted } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { firstImage, money, slugify, type ShopCollection, type ShopProduct } from '../../../lib/shop';
import { adminShopError } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Item = { collection_id: string; product_id: string; sort: number };
type Lite = Pick<ShopProduct, 'id' | 'name_en' | 'slug' | 'price_pkr' | 'is_listed' | 'shop_product_images'>;
type Form = { id: string | null; name_en: string; name_ur: string; slug: string; desc_en: string; desc_ur: string; home: boolean; active: boolean; sort: string };
const blank: Form = { id: null, name_en: '', name_ur: '', slug: '', desc_en: '', desc_ur: '', home: true, active: true, sort: '0' };

// Collections: hand-picked groups of products ("Eid gifts", "Bridal set") shown as rows on the shop's home page
// and at zaujyn.com/shop?col=<name>.
export default function Collections() {
  const [cols, setCols] = useState<ShopCollection[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [products, setProducts] = useState<Lite[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState<Form>(blank);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [c, i, p] = await Promise.all([
      supabase.from('shop_collections').select('*').order('sort').order('created_at'),
      supabase.from('shop_collection_items').select('collection_id,product_id,sort').order('sort'),
      supabase.from('shop_products').select('id,name_en,slug,price_pkr,is_listed,shop_product_images(id,storage_path,sort)').order('name_en').limit(1000),
    ]);
    if (c.error) { setMsg({ kind: 'error', text: adminShopError(c.error.message) }); return; }
    setCols((c.data ?? []) as ShopCollection[]); setItems((i.data ?? []) as Item[]); setProducts((p.data ?? []) as Lite[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const ok = (text: string) => { setMsg({ kind: 'success', text }); load(); };
  const fail = (text: string) => setMsg({ kind: 'error', text });
  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  async function save() {
    setMsg(null);
    const slug = (f.slug.trim() || slugify(f.name_en)).slice(0, 60);
    if (f.name_en.trim().length < 2) { fail('Write a name for the collection.'); return; }
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) { fail('The web name can only have small English letters, numbers and dashes, for example eid-gifts.'); return; }
    const row = { name_en: f.name_en.trim(), name_ur: f.name_ur.trim() || null, slug, description_en: f.desc_en.trim() || null,
      description_ur: f.desc_ur.trim() || null, show_on_home: f.home, is_active: f.active, sort: Number(f.sort) || 0 };
    setBusy(true);
    const r = f.id ? await supabase.from('shop_collections').update(row).eq('id', f.id).select('id').single()
      : await supabase.from('shop_collections').insert(row).select('id').single();
    setBusy(false);
    if (r.error) { fail(r.error.message.includes('duplicate') ? 'Another collection already uses this web name.' : adminShopError(r.error.message)); return; }
    setF(blank); setOpen(r.data.id); ok(f.id ? 'Collection saved.' : 'Collection made. Now add products to it.');
  }
  async function remove(c: ShopCollection) {
    const { error } = await supabase.from('shop_collections').delete().eq('id', c.id);
    if (error) fail(adminShopError(error.message)); else { if (open === c.id) setOpen(null); ok(`“${c.name_en}” removed. The products themselves are not changed.`); }
  }
  async function addItem(c: string, p: string) {
    const mine = items.filter((x) => x.collection_id === c);
    const { error } = await supabase.from('shop_collection_items').insert({ collection_id: c, product_id: p, sort: (mine.at(-1)?.sort ?? -1) + 1 });
    if (error) fail(adminShopError(error.message)); else load();
  }
  async function removeItem(c: string, p: string) {
    const { error } = await supabase.from('shop_collection_items').delete().eq('collection_id', c).eq('product_id', p);
    if (error) fail(adminShopError(error.message)); else load();
  }
  async function moveItem(c: string, p: string, d: -1 | 1) {
    const mine = items.filter((x) => x.collection_id === c);
    const i = mine.findIndex((x) => x.product_id === p); const j = i + d;
    if (i < 0 || j < 0 || j >= mine.length) return;
    const order = [...mine]; [order[i], order[j]] = [order[j], order[i]];
    const res = await Promise.all(order.map((x, k) => supabase.from('shop_collection_items').update({ sort: k }).eq('collection_id', c).eq('product_id', x.product_id)));
    const e = res.find((r) => r.error)?.error;
    if (e) fail(adminShopError(e.message)); else load();
  }

  const current = cols.find((c) => c.id === open) ?? null;
  const inCol = current ? items.filter((x) => x.collection_id === current.id) : [];
  const picked = new Set(inCol.map((x) => x.product_id));
  const qq = q.trim().toLowerCase();
  const choices = current ? products.filter((p) => !picked.has(p.id) && (!qq || p.name_en.toLowerCase().includes(qq))).slice(0, 30) : [];

  return (
    <View style={{ gap: space(4) }}>
      <PageTitle title="Collections" sub="Hand-picked groups of products, like “Eid gifts” or “Bridal set”. Each shows as a row on the shop's home page." />
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}

      <Panel>
        <H2>Your collections</H2>
        <View style={{ gap: space(2), marginTop: space(3) }}>
          {cols.length === 0 ? <Muted>No collections yet. Make your first one below.</Muted> : null}
          {cols.map((c) => {
            const n = items.filter((x) => x.collection_id === c.id).length;
            return (
              <View key={c.id} style={[st.row, open === c.id && { borderColor: colors.primary }]} testID="col-row">
                <View style={{ flex: 1, minWidth: 160 }}>
                  <Text style={st.name}>{c.name_en}{c.name_ur ? ` · ${c.name_ur}` : ''}</Text>
                  <Text style={a.muted}>{n} product{n === 1 ? '' : 's'} · {c.is_active ? (c.show_on_home ? 'On the home page' : 'Only by link') : 'Switched off'} · /shop?col={c.slug}</Text>
                </View>
                <Chip label={open === c.id ? 'Close' : 'Products'} on={open === c.id} onPress={() => setOpen(open === c.id ? null : c.id)} testID="col-open" />
                <Chip label="Edit" onPress={() => setF({ id: c.id, name_en: c.name_en, name_ur: c.name_ur ?? '', slug: c.slug, desc_en: c.description_en ?? '',
                  desc_ur: c.description_ur ?? '', home: c.show_on_home, active: c.is_active, sort: String(c.sort) })} testID="col-edit" />
                <Chip label="Remove" tone="danger" on onPress={() => remove(c)} />
              </View>
            );
          })}
        </View>
      </Panel>

      {current ? (
        <Panel>
          <H2>Products in “{current.name_en}”</H2>
          <Muted>They show in this order. Hidden or unlisted products are skipped on the shop.</Muted>
          <View style={{ gap: space(2), marginTop: space(3) }}>
            {inCol.length === 0 ? <Muted>No products yet. Search below and tap Add.</Muted> : null}
            {inCol.map((x, i) => {
              const p = byId.get(x.product_id);
              if (!p) return null;
              return (
                <View key={x.product_id} style={st.row} testID="col-item">
                  <Thumb p={p} />
                  <View style={{ flex: 1, minWidth: 120 }}>
                    <Text style={st.name} numberOfLines={1}>{p.name_en}</Text>
                    <Text style={a.muted}>{money(p.price_pkr)}{p.is_listed ? '' : ' · not listed'}</Text>
                  </View>
                  <Pressable accessibilityLabel="Move up" disabled={i === 0} onPress={() => moveItem(current.id, x.product_id, -1)} style={st.arrow}>
                    <Icon name="chevron-up" size={18} color={i === 0 ? colors.border : colors.text} /></Pressable>
                  <Pressable accessibilityLabel="Move down" disabled={i === inCol.length - 1} onPress={() => moveItem(current.id, x.product_id, 1)} style={st.arrow}>
                    <Icon name="chevron-down" size={18} color={i === inCol.length - 1 ? colors.border : colors.text} /></Pressable>
                  <Chip label="Take out" onPress={() => removeItem(current.id, x.product_id)} testID="col-item-remove" />
                </View>
              );
            })}
          </View>
          <View style={{ marginTop: space(4), gap: space(2) }}>
            <Field label="Add products" placeholder="Search by name" value={q} onChangeText={setQ} testID="col-search" />
            {choices.map((p) => (
              <View key={p.id} style={st.row}>
                <Thumb p={p} />
                <Text style={[st.name, { flex: 1 }]} numberOfLines={1}>{p.name_en}</Text>
                <Chip label="Add" onPress={() => addItem(current.id, p.id)} testID="col-add" />
              </View>
            ))}
          </View>
        </Panel>
      ) : null}

      <Panel>
        <H2>{f.id ? 'Edit collection' : 'New collection'}</H2>
        <View style={{ gap: space(3), marginTop: space(3) }}>
          <Cols>
            <Col><Field label="Name (English)" value={f.name_en} onChangeText={set('name_en')} maxLength={60} testID="col-name" /></Col>
            <Col><Field label="Name (Urdu)" value={f.name_ur} onChangeText={set('name_ur')} maxLength={60} /></Col>
          </Cols>
          <Field label="Web name" help={`The end of the link. Leave empty to make it from the name${f.name_en ? ` (${slugify(f.name_en)})` : ''}.`}
            value={f.slug} onChangeText={(v) => set('slug')(v.toLowerCase())} autoCapitalize="none" maxLength={60} />
          <Cols>
            <Col><Field label="Short description (English)" value={f.desc_en} onChangeText={set('desc_en')} maxLength={300} multiline /></Col>
            <Col><Field label="Short description (Urdu)" value={f.desc_ur} onChangeText={set('desc_ur')} maxLength={300} multiline /></Col>
          </Cols>
          <Field label="Order" help="Smaller numbers show first on the home page." value={f.sort} onChangeText={(v) => set('sort')(v.replace(/[^\d-]/g, ''))} keyboardType="number-pad" />
          <Check on={f.home} onPress={() => set('home')(!f.home)} label="Show as a row on the home page" />
          <Check on={f.active} onPress={() => set('active')(!f.active)} label="Switched on" />
          <Row style={{ gap: space(3), flexWrap: 'wrap' }}>
            <Button title={f.id ? 'Save collection' : 'Make collection'} onPress={save} loading={busy} testID="col-save" />
            {f.id ? <Button title="Cancel" variant="secondary" onPress={() => setF(blank)} /> : null}
          </Row>
        </View>
      </Panel>
    </View>
  );
}

function Thumb({ p }: { p: Lite }) {
  const src = firstImage(p as ShopProduct);
  return src ? <Image source={{ uri: src }} style={st.thumb} /> : <View style={[st.thumb, { backgroundColor: colors.bg }]} />;
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3), borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: '#fff', flexWrap: 'wrap' },
  name: { fontSize: 14.5, fontWeight: '700', color: colors.text },
  arrow: { width: 34, height: 34, borderRadius: 8, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  thumb: { width: 40, height: 40, borderRadius: 6 },
});
