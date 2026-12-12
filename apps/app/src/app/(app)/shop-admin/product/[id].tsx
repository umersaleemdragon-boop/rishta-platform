import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { KV, PageTitle, Panel } from '../../../../components/admin';
import { Chip, Chips } from '../../../../components/shopAdminUi';
import { Banner, Button, Field } from '../../../../components/ui';
import { imageUrl, money, PRODUCT_COLUMNS, slugify, variantLabel, type ShopCategory, type ShopImage, type ShopProduct, type ShopVariant } from '../../../../lib/shop';
import { adminShopError, dayEndExclusive, dayStart, isDate, toDay, useShopPerms, useShopRole } from '../../../../lib/shopAdmin';
import { supabase } from '../../../../lib/supabase';
import { colors, radius, space } from '../../../../lib/theme';
import { pickImage, prepareImage } from '../../../../lib/upload';

type Form = {
  name_en: string; name_ur: string; slug: string; sku: string; category_id: string | null; price: string; compare: string;
  max: string; weight: string; desc_en: string; desc_ur: string; listed: boolean; featured: boolean; opt1: string; opt2: string;
  reorder: string; sale: string; saleFrom: string; saleTo: string; seoTitle: string; seoDesc: string;
};
type Costs = { avg_unit_cost: number; last_unit_cost: number | null; last_landed: number | null; supplier: string | null; notes: string | null };
type Move = { id: number; kind: string; variant_id: string | null; qty: number; unit_cost: number | null; freight_total: number; other_total: number; supplier: string | null; note: string | null; created_at: string };
const empty: Form = { name_en: '', name_ur: '', slug: '', sku: '', category_id: null, price: '', compare: '', max: '10', weight: '', desc_en: '', desc_ur: '', listed: false, featured: false, opt1: '', opt2: '', reorder: '', sale: '', saleFrom: '', saleTo: '', seoTitle: '', seoDesc: '' };
const num = (s: string) => s.replace(/[^\d]/g, '');

export default function ProductEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const role = useShopRole();
  const owner = role === 'owner';
  const canPrice = useShopPerms().includes('prices');
  const [p, setP] = useState<ShopProduct | null>(null);
  const [f, setF] = useState<Form>(empty);
  const [slugTouched, setSlugTouched] = useState(false);
  const [cats, setCats] = useState<ShopCategory[]>([]);
  const [costs, setCosts] = useState<Costs | null>(null);
  const [moves, setMoves] = useState<Move[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (isNew) return;
    const { data } = await supabase.from('shop_products').select(PRODUCT_COLUMNS).eq('id', id).maybeSingle();
    const prod = data as unknown as ShopProduct | null;
    setP(prod);
    if (prod) {
      setF({ name_en: prod.name_en, name_ur: prod.name_ur ?? '', slug: prod.slug, sku: prod.sku ?? '', category_id: prod.category_id,
        price: String(prod.price_pkr), compare: prod.compare_at_pkr ? String(prod.compare_at_pkr) : '', max: String(prod.max_per_order),
        weight: prod.weight_grams ? String(prod.weight_grams) : '', desc_en: prod.description_en ?? '', desc_ur: prod.description_ur ?? '',
        listed: prod.is_listed, featured: prod.is_featured, opt1: prod.option1_name ?? '', opt2: prod.option2_name ?? '',
        reorder: prod.reorder_level != null ? String(prod.reorder_level) : '', sale: prod.sale_percent ? String(prod.sale_percent) : '',
        saleFrom: toDay(prod.sale_starts_at), saleTo: toDay(prod.sale_ends_at, true),
        seoTitle: prod.seo_title ?? '', seoDesc: prod.seo_description ?? '' });
      setSlugTouched(true);
    }
    if (owner) {
      const [{ data: c }, { data: m }] = await Promise.all([
        supabase.from('shop_product_costs').select('avg_unit_cost,last_unit_cost,last_landed,supplier,notes').eq('product_id', id).maybeSingle(),
        supabase.from('shop_stock_moves').select('id,kind,variant_id,qty,unit_cost,freight_total,other_total,supplier,note,created_at').eq('product_id', id).order('created_at', { ascending: false }).limit(30),
      ]);
      setCosts(c as Costs | null); setMoves((m ?? []) as Move[]);
    }
  }, [id, isNew, owner]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { supabase.from('shop_categories').select('*').order('sort').then(({ data }) => setCats((data ?? []) as ShopCategory[])); }, []);

  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => setF((x) => ({ ...x, [k]: v, ...(k === 'name_en' && !slugTouched ? { slug: slugify(String(v)) } : {}) }));

  async function save() {
    if (busy) return;
    setMsg(null);
    const price = Number(num(f.price));
    const compare = f.compare ? Number(num(f.compare)) : null;
    if (f.name_en.trim().length < 2 || !f.price || !/^[a-z0-9-]{1,90}$/.test(f.slug)) {
      setMsg({ kind: 'error', text: 'Write the name and price. The web address may use only small letters, numbers and dashes.' }); return;
    }
    const sale = f.sale ? Number(num(f.sale)) : null;
    if (sale !== null && (sale < 1 || sale > 90)) { setMsg({ kind: 'error', text: 'Sale must be between 1% and 90% off.' }); return; }
    if ((f.saleFrom && !isDate(f.saleFrom)) || (f.saleTo && !isDate(f.saleTo)) || (f.saleFrom && f.saleTo && f.saleTo < f.saleFrom)) {
      setMsg({ kind: 'error', text: 'Write sale dates like 2026-12-20, and the end on or after the start.' }); return;
    }
    if (compare !== null && compare <= price) { setMsg({ kind: 'error', text: '“Was” price must be higher than the selling price (or leave it empty).' }); return; }
    const row = {
      name_en: f.name_en.trim(), name_ur: f.name_ur.trim() || null, slug: f.slug, sku: f.sku.trim() || null, category_id: f.category_id,
      price_pkr: price, compare_at_pkr: compare, max_per_order: Math.max(1, Math.min(100, Number(num(f.max)) || 10)),
      weight_grams: f.weight ? Number(num(f.weight)) : null, description_en: f.desc_en.trim() || null, description_ur: f.desc_ur.trim() || null,
      is_listed: f.listed, is_featured: f.featured,
      option1_name: f.opt1.trim().slice(0, 30) || null, option2_name: f.opt1.trim() ? f.opt2.trim().slice(0, 30) || null : null,
      reorder_level: f.reorder ? Number(num(f.reorder)) : null, sale_percent: sale,
      seo_title: f.seoTitle.trim().slice(0, 70) || null, seo_description: f.seoDesc.trim().slice(0, 170) || null,
      sale_starts_at: sale && f.saleFrom ? dayStart(f.saleFrom) : null, sale_ends_at: sale && f.saleTo ? dayEndExclusive(f.saleTo) : null,
    };
    setBusy(true);
    if (isNew) {
      const { data, error } = await supabase.from('shop_products').insert(row).select('id').single();
      setBusy(false);
      if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
      router.replace(`/shop-admin/product/${(data as { id: string }).id}`);
      return;
    }
    const { error } = await supabase.from('shop_products').update({ ...row, updated_at: new Date().toISOString() }).eq('id', id);
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
    setMsg({ kind: 'success', text: 'Saved.' }); load();
  }

  return (
    <>
      <Button variant="ghost" title="← All products" onPress={() => router.push('/shop-admin/products')} />
      <PageTitle title={isNew ? 'New product' : f.name_en || 'Product'} sub={isNew ? 'Save first, then add photos and stock.' : `zaujyn.com/shop/p/${f.slug}`} />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        <Field label="Name (English)" required value={f.name_en} onChangeText={set('name_en')} testID="p-name" />
        <Field label="Name (Urdu)" value={f.name_ur} onChangeText={set('name_ur')} />
        <Text style={styles.label}>Category</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
          {cats.map((c) => (
            <Pressable key={c.id} onPress={() => set('category_id')(f.category_id === c.id ? null : c.id)} style={[styles.chip, f.category_id === c.id && styles.chipOn]}>
              <Text style={[styles.chipText, f.category_id === c.id && { color: '#fff' }]}>{c.name_en}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.two}>
          <View style={styles.col}><Field label="Selling price (Rs)" required value={f.price} onChangeText={(v) => set('price')(num(v))} keyboardType="number-pad" testID="p-price" /></View>
          <View style={styles.col}><Field label="“Was” price (Rs)" help="Shows a discount when higher" value={f.compare} onChangeText={(v) => set('compare')(num(v))} keyboardType="number-pad" /></View>
        </View>
        {!isNew && !canPrice && <Text style={styles.muted}>Only the owner (or a manager the owner allows) can change prices and sales. Other changes save as normal.</Text>}
        <View style={styles.two}>
          <View style={styles.col}><Field label="Product code (SKU)" value={f.sku} onChangeText={set('sku')} autoCapitalize="characters" /></View>
          <View style={styles.col}><Field label="Most per order" value={f.max} onChangeText={(v) => set('max')(num(v))} keyboardType="number-pad" /></View>
          <View style={styles.col}><Field label="Weight (grams)" help="For courier charges" value={f.weight} onChangeText={(v) => set('weight')(num(v))} keyboardType="number-pad" /></View>
          <View style={styles.col}><Field label="Reorder at" help="Warn when stock falls to this (empty = shop setting)" value={f.reorder} onChangeText={(v) => set('reorder')(num(v))} keyboardType="number-pad" testID="p-reorder" /></View>
        </View>
        <View style={styles.two}>
          <View style={styles.col}><Field label="Sale: % off" help="Empty = no sale. Applies to every option." value={f.sale} onChangeText={(v) => set('sale')(num(v))} keyboardType="number-pad" testID="p-sale" /></View>
          <View style={styles.col}><Field label="Sale starts (YYYY-MM-DD)" help="Empty = now" value={f.saleFrom} onChangeText={set('saleFrom')} placeholder="2026-12-20" /></View>
          <View style={styles.col}><Field label="Sale ends on (YYYY-MM-DD)" help="Empty = until you remove it" value={f.saleTo} onChangeText={set('saleTo')} placeholder="2026-12-31" /></View>
        </View>
        <Field label="Description (English)" value={f.desc_en} onChangeText={set('desc_en')} multiline />
        <Field label="Description (Urdu)" value={f.desc_ur} onChangeText={set('desc_ur')} multiline />
        <SeoFields f={f} set={set} />
        <Field label="Web address" help="Small letters, numbers and dashes" value={f.slug} onChangeText={(v) => { setSlugTouched(true); set('slug')(v.toLowerCase().replace(/[^a-z0-9-]/g, '')); }} autoCapitalize="none" />
        <View style={styles.two}>
          <View style={styles.col}><Field label="Option name (for example Size)" help="Leave empty if this product has no sizes or colours" value={f.opt1} onChangeText={set('opt1')} testID="p-opt1" /></View>
          <View style={styles.col}><Field label="Second option name (for example Colour)" value={f.opt2} onChangeText={set('opt2')} /></View>
        </View>
        <Toggle label="Show in the shop" help={isNew || (p?.stock ?? 0) > 0 ? undefined : 'Customers see “Sold out” until you add stock.'} value={f.listed} onChange={set('listed')} testID="p-listed" />
        <Toggle label="Featured (shown first)" value={f.featured} onChange={set('featured')} />
        <Button title={isNew ? 'Save product' : 'Save changes'} loading={busy} onPress={save} testID="p-save" />
      </Panel>

      {!isNew && p && <Photos product={p} onChange={load} onError={(t) => setMsg({ kind: 'error', text: t })} />}
      {!isNew && p && (p.option1_name || (p.shop_variants ?? []).length > 0) && <Options product={p} onChange={(t) => { if (t) setMsg({ kind: 'success', text: t }); load(); }}
        onError={(t) => setMsg({ kind: 'error', text: t })} />}
      {!isNew && p && <Stock product={p} owner={owner} costs={costs} moves={moves} onDone={(t) => { setMsg({ kind: 'success', text: t }); load(); }}
        onError={(t) => setMsg({ kind: 'error', text: t })} />}
      {!isNew && p && owner && <DangerZone product={p} sold={moves.length > 0} onError={(t) => setMsg({ kind: 'error', text: t })} />}
    </>
  );
}

function Toggle({ label, help, value, onChange, testID }: { label: string; help?: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
      <Switch value={value} onValueChange={onChange} testID={testID} accessibilityLabel={label} />
      <View style={{ flex: 1 }}><Text style={{ fontSize: 15, color: colors.text, fontWeight: '600' }}>{label}</Text>{help ? <Text style={{ fontSize: 13, color: colors.muted }}>{help}</Text> : null}</View>
    </View>
  );
}

function Photos({ product, onChange, onError }: { product: ShopProduct; onChange: () => void; onError: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  const imgs = [...(product.shop_product_images ?? [])].sort((a, b) => a.sort - b.sort);

  async function add() {
    if (imgs.length >= 8) { onError('Up to 8 photos per product.'); return; }
    const picked = await pickImage();
    if (!picked) return;
    setBusy(true);
    try {
      const img = await prepareImage(picked, { max: 1400 });
      const path = `${product.id}/${randomUUID()}.${img.ext}`;
      const up = await supabase.storage.from('shop-images').upload(path, img.body, { contentType: img.type, cacheControl: '31536000', upsert: false });
      if (up.error) throw up.error;
      const { error } = await supabase.from('shop_product_images').insert({ product_id: product.id, storage_path: path, sort: (imgs.at(-1)?.sort ?? -1) + 1 });
      if (error) { await supabase.storage.from('shop-images').remove([path]); throw error; }
      onChange();
    } catch (e) {
      onError(adminShopError((e as Error).message || 'Could not upload the photo.'));
    } finally { setBusy(false); }
  }
  async function makeFirst(m: ShopImage) {
    const { error } = await supabase.from('shop_product_images').update({ sort: (imgs[0]?.sort ?? 0) - 1 }).eq('id', m.id);
    if (error) onError(error.message); else onChange();
  }
  async function remove(m: ShopImage) {
    const { error } = await supabase.from('shop_product_images').delete().eq('id', m.id);
    if (error) { onError(error.message); return; }
    await supabase.storage.from('shop-images').remove([m.storage_path]);
    onChange();
  }
  return (
    <Panel>
      <Text style={styles.h2}>Photos</Text>
      <Text style={styles.muted}>The first photo is the one shown in the shop. Photos are made smaller before upload so pages load fast.</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(3) }}>
        {imgs.map((m, i) => (
          <View key={m.id} style={{ width: 130, gap: 6 }}>
            <Image source={{ uri: imageUrl(m.storage_path) }} style={styles.photo} />
            {i > 0 && <Text style={styles.link} onPress={() => makeFirst(m)}>Make first</Text>}
            <Text style={[styles.link, { color: colors.danger }]} onPress={() => remove(m)}>Remove</Text>
          </View>
        ))}
      </View>
      <Button variant="secondary" title="+ Add photo" loading={busy} onPress={add} testID="p-photo" />
    </Panel>
  );
}

function Stock({ product, owner, costs, moves, onDone, onError }: {
  product: ShopProduct; owner: boolean; costs: Costs | null; moves: Move[]; onDone: (t: string) => void; onError: (t: string) => void;
}) {
  const [qty, setQty] = useState('');
  const [unit, setUnit] = useState('');
  const [freight, setFreight] = useState('');
  const [other, setOther] = useState('');
  const [supplier, setSupplier] = useState('');
  const [note, setNote] = useState('');
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const variants = [...(product.shop_variants ?? [])].sort((x, y) => x.sort - y.sort);
  const [vid, setVid] = useState<string | null>(null);
  const cur = variants.find((v) => v.id === vid) ?? null;
  const needV = variants.length > 0;
  const q = Number(qty) || 0;
  const landed = q > 0 && unit ? Number(unit) + ((Number(freight) || 0) + (Number(other) || 0)) / q : null;

  async function stockIn() {
    if (busy || q < 1 || unit === '') { onError('Write how many you bought and the buying price per piece.'); return; }
    if (needV && !cur) { onError('Choose which option (size / colour) the stock is for.'); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_stock_in', { p_product: product.id, p_qty: q, p_unit_cost: Number(unit),
      p_freight_total: Number(freight) || 0, p_other_total: Number(other) || 0, p_supplier: supplier.trim() || null, p_note: note.trim() || null,
      p_variant: cur?.id ?? null });
    setBusy(false);
    if (error) { onError(adminShopError(error.message, error.hint)); return; }
    const r = data as { stock: number; landed_unit_cost: number; avg_unit_cost: number };
    setQty(''); setUnit(''); setFreight(''); setOther(''); setNote('');
    onDone(`Added ${q}${cur ? ` of ${variantLabel(cur)}` : ''}. Product stock is now ${r.stock}. Cost per piece with freight: ${money(r.landed_unit_cost)} (average ${money(r.avg_unit_cost)}).`);
  }
  async function adjust() {
    const d = parseInt(delta, 10);
    if (busy || !d || reason.trim().length < 3) { onError('Write the change (for example -2 or 3) and the reason.'); return; }
    if (needV && !cur) { onError('Choose which option (size / colour) to correct.'); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc('shop_adjust_stock', { p_product: product.id, p_delta: d, p_note: reason.trim(), p_variant: cur?.id ?? null });
    setBusy(false);
    if (error) { onError(adminShopError(error.message, error.hint)); return; }
    setDelta(''); setReason('');
    onDone(`Stock${cur ? ` of ${variantLabel(cur)}` : ''} is now ${data}.`);
  }

  const avg = costs ? Number(costs.avg_unit_cost) : 0;
  return (
    <Panel>
      <Text style={styles.h2}>Stock{owner ? ', cost and profit' : ''}</Text>
      <KV k="In stock now" v={`${product.stock}`} />
      {needV && <KV k="By option" v={variants.map((v) => `${variantLabel(v)}: ${v.stock}${v.is_active ? '' : ' (hidden)'}`).join(' · ')} />}
      {needV && (
        <Chips label="Stock in / correction is for">
          {variants.map((v) => <Chip key={v.id} label={`${variantLabel(v)} (${v.stock})`} on={vid === v.id} onPress={() => setVid(v.id)} testID={`sv-${v.option1}`} />)}
        </Chips>
      )}
      {owner && costs && (
        <>
          <KV k="Average cost per piece" v={`${money(avg)} (buying price + freight + other costs)`} />
          <KV k="Last buying price" v={costs.last_unit_cost != null ? `${money(costs.last_unit_cost)} · with freight ${money(costs.last_landed)}` : '—'} />
          <KV k="Profit per piece" v={avg ? `${money(product.price_pkr - avg)} (${Math.round(((product.price_pkr - avg) / product.price_pkr) * 100)}% of price)` : 'Add stock to see it'} />
          <KV k="Stock value" v={money((needV ? variants.reduce((n, v) => n + v.stock, 0) : product.stock) * avg)} />
          {costs.supplier ? <KV k="Supplier" v={costs.supplier} /> : null}
        </>
      )}
      {owner && (
        <View style={styles.sub}>
          <Text style={styles.h3}>Stock in (new purchase)</Text>
          <View style={styles.two}>
            <View style={styles.col}><Field label="Pieces bought" required value={qty} onChangeText={(v) => setQty(num(v))} keyboardType="number-pad" testID="si-qty" /></View>
            <View style={styles.col}><Field label="Buying price per piece (Rs)" required value={unit} onChangeText={(v) => setUnit(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" testID="si-unit" /></View>
          </View>
          <View style={styles.two}>
            <View style={styles.col}><Field label="Freight / transport, total (Rs)" value={freight} onChangeText={(v) => setFreight(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" testID="si-freight" /></View>
            <View style={styles.col}><Field label="Other costs, total (Rs)" help="Packing, customs, labour…" value={other} onChangeText={(v) => setOther(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" /></View>
          </View>
          <View style={styles.two}>
            <View style={styles.col}><Field label="Supplier" value={supplier} onChangeText={setSupplier} /></View>
            <View style={styles.col}><Field label="Note" value={note} onChangeText={setNote} /></View>
          </View>
          {landed !== null && <Text style={styles.calc}>Cost per piece with freight: {money(landed)} · profit at {money(product.price_pkr)}: {money(product.price_pkr - landed)}</Text>}
          <Button title="Add stock" loading={busy} onPress={stockIn} testID="si-save" />
        </View>
      )}
      <View style={styles.sub}>
        <Text style={styles.h3}>Correct stock count</Text>
        <Text style={styles.muted}>For damaged, lost or found pieces. Use a minus for fewer (for example -2).</Text>
        <View style={styles.two}>
          <View style={styles.col}><Field label="Change" value={delta} onChangeText={(v) => setDelta(v.replace(/[^\d-]/g, ''))} /></View>
          <View style={[styles.col, { flexGrow: 2 }]}><Field label="Reason" required value={reason} onChangeText={setReason} /></View>
        </View>
        <Button variant="secondary" title="Save correction" loading={busy} onPress={adjust} />
      </View>
      {owner && moves.length > 0 && (
        <View style={styles.sub}>
          <Text style={styles.h3}>Stock history</Text>
          {moves.map((m) => (
            <Text key={m.id} style={styles.move}>
              {new Date(m.created_at).toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: '2-digit' })} · {
                { purchase: 'Bought', sale: 'Sold', restock: 'Back in stock', adjust: 'Correction', return: 'Returned', edit: 'Order edited' }[m.kind] ?? m.kind}{
                m.variant_id ? ` (${variants.find((v) => v.id === m.variant_id) ? variantLabel(variants.find((v) => v.id === m.variant_id)!) : 'option'})` : ''} {m.qty > 0 ? '+' : ''}{m.qty}
              {m.kind === 'purchase' ? ` @ ${money(m.unit_cost)}${Number(m.freight_total) ? ` + freight ${money(m.freight_total)}` : ''}${Number(m.other_total) ? ` + other ${money(m.other_total)}` : ''}` : ''}
              {m.supplier ? ` · ${m.supplier}` : ''}{m.note ? ` · ${m.note}` : ''}
            </Text>
          ))}
        </View>
      )}
    </Panel>
  );
}

// Sizes / colours. Each option has its own stock; its price is the product price unless set.
function Options({ product, onChange, onError }: { product: ShopProduct; onChange: (t?: string) => void; onError: (t: string) => void }) {
  const vs = [...(product.shop_variants ?? [])].sort((x, y) => x.sort - y.sort);
  const imgs = [...(product.shop_product_images ?? [])].sort((x, y) => x.sort - y.sort);
  const two = !!product.option2_name;
  const [list1, setList1] = useState('');
  const [list2, setList2] = useState('');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Record<string, { sku: string; price: string; compare: string }>>({});

  async function addMany() {
    const a1 = [...new Set(list1.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 30);
    const a2 = two ? [...new Set(list2.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 30) : [null];
    if (!a1.length || (two && !a2.length)) { onError(`Write the ${product.option1_name ?? 'option'} values${two ? ` and ${product.option2_name} values` : ''}, with commas between them.`); return; }
    const exists = new Set(vs.map((v) => `${v.option1}|${v.option2 ?? ''}`));
    const rows = a1.flatMap((x, i) => a2.map((y, j) => ({ product_id: product.id, option1: x.slice(0, 40), option2: y ? y.slice(0, 40) : null, sort: vs.length + i * a2.length + j + 1 })))
      .filter((r) => !exists.has(`${r.option1}|${r.option2 ?? ''}`));
    if (!rows.length) { onError('These options already exist.'); return; }
    setBusy(true);
    const { error } = await supabase.from('shop_variants').insert(rows);
    setBusy(false);
    if (error) { onError(adminShopError(error.message)); return; }
    setList1(''); setList2('');
    onChange(vs.length === 0 && product.stock > 0 ? `Options added. The ${product.stock} piece(s) already in stock were put on “${variantLabel(rows[0])}”. Correct the stock below if needed.` : 'Options added.');
  }
  async function patch(v: ShopVariant, row: Partial<ShopVariant>) {
    const { error } = await supabase.from('shop_variants').update(row).eq('id', v.id);
    if (error) onError(adminShopError(error.message)); else onChange();
  }
  async function saveRow(v: ShopVariant) {
    const e = edit[v.id]; if (!e) return;
    const price = e.price ? Number(e.price) : null;
    const compare = e.compare ? Number(e.compare) : null;
    if (compare !== null && compare <= (price ?? product.price_pkr)) { onError('“Was” price must be higher than the selling price.'); return; }
    await patch(v, { sku: e.sku.trim() || null, price_pkr: price, compare_at_pkr: compare });
    setEdit((x) => { const n = { ...x }; delete n[v.id]; return n; });
  }
  async function remove(v: ShopVariant) {
    const { error } = await supabase.from('shop_variants').delete().eq('id', v.id);
    if (error) onError(adminShopError(error.message, error.hint)); else onChange('Option removed.');
  }

  return (
    <Panel>
      <Text style={styles.h2}>Options ({[product.option1_name, product.option2_name].filter(Boolean).join(' / ') || 'sizes / colours'})</Text>
      <Text style={styles.muted}>Customers must choose one before adding to the cart. Each option has its own stock. Leave the price empty to use the product price ({money(product.price_pkr)}).</Text>
      {vs.map((v) => {
        const e = edit[v.id];
        return (
          <View key={v.id} style={[styles.sub, !v.is_active && { opacity: 0.6 }]}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3) }}>
              <Text style={{ fontWeight: '800', fontSize: 15, color: colors.text, minWidth: 120 }}>{variantLabel(v)}</Text>
              <Text style={styles.muted}>Stock {v.stock} · {v.price_pkr != null ? money(v.price_pkr) : 'product price'}{v.sku ? ` · ${v.sku}` : ''}</Text>
              <View style={{ flex: 1 }} />
              <Text style={styles.link} onPress={() => setEdit((x) => ({ ...x, [v.id]: { sku: v.sku ?? '', price: v.price_pkr != null ? String(v.price_pkr) : '', compare: v.compare_at_pkr ? String(v.compare_at_pkr) : '' } }))}>Edit</Text>
              <Text style={styles.link} onPress={() => patch(v, { is_active: !v.is_active })}>{v.is_active ? 'Hide' : 'Show'}</Text>
              {v.stock === 0 && <Text style={[styles.link, { color: colors.danger }]} onPress={() => remove(v)}>Delete</Text>}
            </View>
            {e && (
              <View style={styles.two}>
                <View style={styles.col}><Field label="Code (SKU)" value={e.sku} onChangeText={(t) => setEdit((x) => ({ ...x, [v.id]: { ...e, sku: t } }))} autoCapitalize="characters" /></View>
                <View style={styles.col}><Field label="Price (Rs)" help="Empty = product price" value={e.price} onChangeText={(t) => setEdit((x) => ({ ...x, [v.id]: { ...e, price: num(t) } }))} keyboardType="number-pad" /></View>
                <View style={styles.col}><Field label="“Was” price (Rs)" value={e.compare} onChangeText={(t) => setEdit((x) => ({ ...x, [v.id]: { ...e, compare: num(t) } }))} keyboardType="number-pad" /></View>
                <View style={[styles.col, { justifyContent: 'flex-end' }]}><Button variant="secondary" title="Save option" onPress={() => saveRow(v)} /></View>
              </View>
            )}
            {imgs.length > 0 && (
              <Chips label="Photo for this option">
                <Chip label="None" on={!v.image_id} onPress={() => patch(v, { image_id: null })} />
                {imgs.map((m, i) => <Chip key={m.id} label={`Photo ${i + 1}`} on={v.image_id === m.id} onPress={() => patch(v, { image_id: m.id })} />)}
              </Chips>
            )}
          </View>
        );
      })}
      <View style={styles.sub}>
        <Text style={styles.h3}>Add options</Text>
        <View style={styles.two}>
          <View style={styles.col}><Field label={`${product.option1_name ?? 'Option'} values`} placeholder="S, M, L, XL" value={list1} onChangeText={setList1} testID="opt-values1" /></View>
          {two && <View style={styles.col}><Field label={`${product.option2_name} values`} placeholder="Red, Green" value={list2} onChangeText={setList2} /></View>}
        </View>
        {two && <Text style={styles.muted}>Every combination is added (for example S / Red, S / Green, M / Red…).</Text>}
        <Button variant="secondary" title="Add options" loading={busy} onPress={addMany} testID="opt-add" />
      </View>
    </Panel>
  );
}

function DangerZone({ product, sold, onError }: { product: ShopProduct; sold: boolean; onError: (t: string) => void }) {
  const [sure, setSure] = useState(false);
  async function del() {
    if (!sure) { setSure(true); return; }
    const paths = (product.shop_product_images ?? []).map((i) => i.storage_path);
    const { error } = await supabase.from('shop_products').delete().eq('id', product.id);
    if (error) { onError(adminShopError(error.message)); return; }
    if (paths.length) await supabase.storage.from('shop-images').remove(paths);
    router.replace('/shop-admin/products');
  }
  return (
    <Panel>
      <Text style={styles.h2}>Remove product</Text>
      {sold ? <Text style={styles.muted}>This product has stock history (bought or sold), so it is kept for your accounts. Turn off “Show in the shop” to hide it.</Text> : (
        <Button variant="danger" title={sure ? 'Tap again to delete for ever' : 'Delete product'} onPress={del} />
      )}
    </Panel>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
  chip: { paddingHorizontal: space(3.5), minHeight: 36, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff' },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 13.5, fontWeight: '600', color: colors.primary },
  two: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  col: { flexGrow: 1, flexBasis: 200 },
  h2: { fontSize: 18, fontWeight: '800', color: colors.text },
  h3: { fontSize: 15, fontWeight: '800', color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  photo: { width: 130, height: 130, borderRadius: radius.md, backgroundColor: '#F4F2ED' },
  link: { color: colors.primary, fontWeight: '700', fontSize: 13.5 },
  sub: { gap: space(2), borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space(3) },
  calc: { fontSize: 14, color: colors.success, fontWeight: '700' },
  move: { fontSize: 13, color: colors.text },
});

// How this product shows on Google and in WhatsApp link previews (empty = made from the name and description).
function SeoFields({ f, set }: { f: Form; set: <K extends keyof Form>(k: K) => (v: Form[K]) => void }) {
  const title = f.seoTitle.trim() || `${f.name_en.trim() || 'Product name'} | Zaujyn Shop`;
  const desc = f.seoDesc.trim() || f.desc_en.trim().replace(/\s+/g, ' ').slice(0, 160) || 'Cash on delivery all over Pakistan.';
  return (
    <View style={{ gap: space(2), marginTop: space(2) }}>
      <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>Google search text (optional)</Text>
      <Field label={`Title (${f.seoTitle.trim().length}/70)`} value={f.seoTitle} onChangeText={set('seoTitle')} maxLength={70} testID="p-seo-title" />
      <Field label={`Description (${f.seoDesc.trim().length}/170)`} value={f.seoDesc} onChangeText={set('seoDesc')} maxLength={170} multiline testID="p-seo-desc" />
      <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: space(3), backgroundColor: '#fff', gap: 2 }}>
        <Text style={{ fontSize: 12.5, color: '#202124' }}>zaujyn.com › shop › p › {f.slug || '…'}</Text>
        <Text style={{ fontSize: 17, color: '#1a0dab' }} numberOfLines={1}>{title}</Text>
        <Text style={{ fontSize: 13, color: '#4d5156' }} numberOfLines={2}>{desc}</Text>
      </View>
    </View>
  );
}
