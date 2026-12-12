import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { hasOptions, lineKey, PRODUCT_COLUMNS, shownPrice, useCart, variantLabel, type ShopProduct, type ShopSettings, type ShopVariant } from '../lib/shop';
import { supabase } from '../lib/supabase';
import { S } from './shop';

// Loads the products in the cart and drops anything no longer for sale.
export function useCartProducts() {
  const cart = useCart();
  const [products, setProducts] = useState<Record<string, ShopProduct> | null>(null);
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const ids = cart.map((l) => l.id).sort().join(',');
  useEffect(() => {
    supabase.from('shop_settings').select('*').maybeSingle().then(({ data }) => setSettings(data as ShopSettings | null));
  }, []);
  useEffect(() => {
    if (!ids) { setProducts({}); return; }
    supabase.from('shop_products').select(PRODUCT_COLUMNS).in('id', ids.split(',')).then(({ data, error }) => {
      if (error) return;
      setProducts(Object.fromEntries(((data ?? []) as unknown as ShopProduct[]).map((p) => [p.id, p])));
    });
  }, [ids]);
  // each line: the product, the chosen option (if any), its price and stock
  const lines = (products ? cart : []).flatMap((l) => {
    const p = products?.[l.id];
    if (!p?.is_listed) return [];
    let v: ShopVariant | null = null;
    if (hasOptions(p)) {
      v = (p.shop_variants ?? []).find((x) => x.id === l.v && x.is_active) ?? null;
      if (!v) return [];
    } else if (l.v) return [];
    return [{ ...l, p, v, key: lineKey(l), price: shownPrice(p, v).price_pkr, stock: v ? v.stock : p.stock,
      option: v ? variantLabel(v) : null }];
  });
  const subtotal = lines.reduce((n, l) => n + l.price * l.qty, 0);
  const shipping = !settings || lines.length === 0 ? 0
    : settings.free_shipping_over_pkr && subtotal >= settings.free_shipping_over_pkr ? 0 : settings.shipping_fee_pkr;
  const problems = lines.filter((l) => l.stock < l.qty);
  return { cart, products, settings, lines, subtotal, shipping, problems, loading: products === null };
}

export function SumRow({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text style={[{ color: S.text, fontSize: 14.5 }, bold && { color: S.warn, fontWeight: '800', fontSize: 18 }]}>{k}</Text>
      <Text style={[{ color: S.text, fontSize: 14.5 }, bold && { fontWeight: '800', fontSize: 18, color: S.warn }]}>{v}</Text>
    </View>
  );
}

