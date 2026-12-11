import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { EmptyState, Icon } from '../../../components/kit';
import { Banner, Button, Field } from '../../../components/ui';
import { firstImage, money, PRODUCT_COLUMNS, type ShopCategory, type ShopProduct } from '../../../lib/shop';
import { useShopRole } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Cost = { product_id: string; avg_unit_cost: number };
type Filter = 'all' | 'listed' | 'hidden' | 'low';

export default function ShopProducts() {
  const role = useShopRole();
  const [rows, setRows] = useState<ShopProduct[]>([]);
  const [cats, setCats] = useState<Record<string, string>>({});
  const [costs, setCosts] = useState<Record<string, number>>({});
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('shop_products').select(PRODUCT_COLUMNS).order('created_at', { ascending: false }).limit(1000);
    if (error) { setErr(error.message); return; }
    setRows((data ?? []) as unknown as ShopProduct[]);
    if (role === 'owner') {
      const { data: c } = await supabase.from('shop_product_costs').select('product_id,avg_unit_cost');
      setCosts(Object.fromEntries(((c ?? []) as Cost[]).map((x) => [x.product_id, Number(x.avg_unit_cost)])));
    }
  }, [role]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    supabase.from('shop_categories').select('*').then(({ data }) => setCats(Object.fromEntries(((data ?? []) as ShopCategory[]).map((c) => [c.id, c.name_en]))));
  }, []);

  const s = q.trim().toLowerCase();
  const list = rows.filter((p) => (filter === 'all' || (filter === 'listed' && p.is_listed) || (filter === 'hidden' && !p.is_listed) || (filter === 'low' && p.stock <= 3))
    && (!s || p.name_en.toLowerCase().includes(s) || (p.sku ?? '').toLowerCase().includes(s) || (p.name_ur ?? '').includes(q.trim())));

  return (
    <>
      <PageTitle title="Products" sub="Add products, photos and prices. Stock is added with “Stock in” on each product so buying cost and freight are recorded." />
      <View style={{ flexDirection: 'row', gap: space(2), flexWrap: 'wrap', alignItems: 'center' }}>
        <View style={{ minWidth: 200 }}><Button testID="new-product" title="+ New product" onPress={() => router.push('/shop-admin/product/new')} /></View>
        {(['all', 'listed', 'hidden', 'low'] as Filter[]).map((f) => (
          <Pressable key={f} onPress={() => setFilter(f)} style={[styles.chip, filter === f && styles.chipOn]}>
            <Text style={[styles.chipText, filter === f && { color: '#fff' }]}>{{ all: 'All', listed: 'On sale', hidden: 'Hidden', low: 'Low stock' }[f]}</Text>
          </Pressable>
        ))}
      </View>
      <Field label="Search" placeholder="Name or code" value={q} onChangeText={setQ} />
      {err && <Banner kind="error">{err}</Banner>}
      {list.length === 0 ? <EmptyState icon="pricetags-outline" text={rows.length ? 'No products match.' : 'No products yet. Add your first product.'} /> : (
        <Panel style={{ padding: 0, gap: 0 }}>
          {list.map((p) => {
            const img = firstImage(p);
            const cost = costs[p.id];
            return (
              <Pressable key={p.id} onPress={() => router.push(`/shop-admin/product/${p.id}`)} style={styles.row}>
                <View style={styles.img}>{img ? <Image source={{ uri: img }} style={StyleSheet.absoluteFill} /> : <Icon name="image-outline" color={colors.muted} />}</View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.name} numberOfLines={1}>{p.name_en}</Text>
                  <Text style={styles.sub}>{[p.sku, p.category_id ? cats[p.category_id] : null, p.is_listed ? 'On sale' : 'Hidden'].filter(Boolean).join(' · ')}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 2 }}>
                  <Text style={styles.price}>{money(p.price_pkr)}</Text>
                  {role === 'owner' && cost ? <Text style={styles.sub}>cost {money(cost)} · profit {money(p.price_pkr - cost)}</Text> : null}
                  <Text style={[styles.sub, { color: p.stock === 0 ? colors.danger : p.stock <= 3 ? '#8A5A00' : colors.muted, fontWeight: '700' }]}>{p.stock} in stock</Text>
                </View>
              </Pressable>
            );
          })}
        </Panel>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  chip: { paddingHorizontal: space(3.5), minHeight: 36, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff' },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 13.5, fontWeight: '600', color: colors.primary },
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3), borderBottomWidth: 1, borderBottomColor: colors.border },
  img: { width: 52, height: 52, borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#F4F2ED', alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  sub: { fontSize: 12.5, color: colors.muted },
  price: { fontSize: 15, fontWeight: '800', color: colors.primary },
});
