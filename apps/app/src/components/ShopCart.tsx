import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { PRODUCT_COLUMNS, useCart, type ShopProduct, type ShopSettings } from '../lib/shop';
import { supabase } from '../lib/supabase';
import { colors, space } from '../lib/theme';
import { shopColors } from './shop';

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
  const lines = products ? cart.filter((l) => products[l.id]?.is_listed).map((l) => ({ ...l, p: products[l.id] })) : [];
  const subtotal = lines.reduce((n, l) => n + l.p.price_pkr * l.qty, 0);
  const shipping = !settings || lines.length === 0 ? 0
    : settings.free_shipping_over_pkr && subtotal >= settings.free_shipping_over_pkr ? 0 : settings.shipping_fee_pkr;
  const problems = lines.filter((l) => l.p.stock < l.qty);
  return { cart, products, settings, lines, subtotal, shipping, problems, loading: products === null };
}

export function SumRow({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space(3) }}>
      <Text style={[{ color: colors.muted, fontSize: 15 }, bold && { color: colors.text, fontWeight: '800', fontSize: 17 }]}>{k}</Text>
      <Text style={[{ color: colors.text, fontSize: 15, fontWeight: '600' }, bold && { fontWeight: '800', fontSize: 17, color: shopColors.maroon }]}>{v}</Text>
    </View>
  );
}

