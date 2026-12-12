import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { a, Check, Chip, Chips, Col, Cols, H2, Muted } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { activeVariants, hasOptions, money, PRODUCT_COLUMNS, variantLabel, type ShopProduct, type ShopSettings } from '../../../lib/shop';
import { adminShopError, deliveryFor, ORDER_COLUMNS, SOURCES, useShopRole, type AdminOrder, type Zone } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

// New order taken on WhatsApp / phone / in person, an edit of an order before it is sent,
// or the replacement order of an exchange.
type Line = { key: string; product_id: string; variant_id: string | null; qty: number; price: string };
type Cust = { name: string; phone: string; phone_alt: string; city: string; address: string; note: string };
const emptyCust: Cust = { name: '', phone: '', phone_alt: '', city: '', address: '', note: '' };
const digits = (s: string) => s.replace(/\D/g, '');
const PAY = [{ code: 'cod', label: 'Cash on delivery' }, { code: 'bank_transfer', label: 'Bank transfer' }, { code: 'easypaisa', label: 'Easypaisa' }, { code: 'jazzcash', label: 'JazzCash' }];

export default function OrderForm() {
  const params = useLocalSearchParams<{ id?: string; exchange?: string; customer?: string }>();
  const editId = params.id ? String(params.id) : null;
  const exchangeFor = params.exchange ? String(params.exchange) : null;
  const role = useShopRole();
  const [products, setProducts] = useState<ShopProduct[]>([]);
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [zones, setZones] = useState<Zone[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [c, setC] = useState<Cust>(emptyCust);
  const [source, setSource] = useState('whatsapp');
  const [ship, setShip] = useState<string | null>(null);
  const [discount, setDiscount] = useState('');
  const [pay, setPay] = useState('cod');
  const [paid, setPaid] = useState(false);
  const [confirmed, setConfirmed] = useState(true);
  const [find, setFind] = useState('');
  const [known, setKnown] = useState<{ name: string; is_blocked: boolean; block_reason: string | null; orders: number } | null>(null);
  const [orig, setOrig] = useState<AdminOrder | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.from('shop_products').select(PRODUCT_COLUMNS).order('name_en').limit(1000)
      .then(({ data }) => setProducts((data ?? []) as unknown as ShopProduct[]));
    supabase.from('shop_settings').select('*').maybeSingle().then(({ data }) => setSettings(data as ShopSettings | null));
    supabase.from('shop_delivery_zones').select('*').then(({ data }) => setZones((data ?? []) as Zone[]));
  }, []);
  // load the order being edited, or the order being exchanged (for the customer's details)
  useEffect(() => {
    const id = editId ?? exchangeFor;
    if (!id) {
      if (params.customer) {
        supabase.from('shop_customers').select('name,phone,city,address').eq('id', String(params.customer)).maybeSingle().then(({ data }) => {
          const k = data as { name: string; phone: string; city: string | null; address: string | null } | null;
          if (k) setC({ ...emptyCust, name: k.name, phone: k.phone, city: k.city ?? '', address: k.address ?? '' });
        });
      }
      return;
    }
    supabase.from('shop_orders').select(ORDER_COLUMNS).eq('id', id).maybeSingle().then(({ data }) => {
      const o = data as unknown as AdminOrder | null;
      if (!o) return;
      setOrig(o);
      setC({ name: o.customer_name, phone: o.phone, phone_alt: o.phone_alt ?? '', city: o.city, address: o.address, note: editId ? o.customer_note ?? '' : '' });
      if (editId) {
        setLines((o.shop_order_items ?? []).filter((i) => i.product_id).map((i) => ({
          key: i.id, product_id: i.product_id!, variant_id: i.variant_id, qty: i.qty, price: String(i.unit_price_pkr) })));
        setShip(String(o.shipping_pkr)); setDiscount(o.discount_pkr ? String(o.discount_pkr) : '');
      } else {
        setShip('0');
      }
    });
  }, [editId, exchangeFor, params.customer]);

  // a known phone number: show the customer's name, warn if blocked
  useEffect(() => {
    const p = digits(c.phone);
    if (p.length < 10) { setKnown(null); return; }
    const phone = p.startsWith('92') ? `0${p.slice(2)}` : p.startsWith('3') ? `0${p}` : p;
    const t = setTimeout(async () => {
      const { data } = await supabase.from('shop_customers').select('id,name,city,address,is_blocked,block_reason').eq('phone', phone).maybeSingle();
      const k = data as { id: string; name: string; city: string | null; address: string | null; is_blocked: boolean; block_reason: string | null } | null;
      if (!k) { setKnown(null); return; }
      const { count } = await supabase.from('shop_orders').select('id', { count: 'exact', head: true }).eq('customer_id', k.id);
      setKnown({ name: k.name, is_blocked: k.is_blocked, block_reason: k.block_reason, orders: count ?? 0 });
      setC((x) => ({ ...x, name: x.name || k.name, city: x.city || (k.city ?? ''), address: x.address || (k.address ?? '') }));
    }, 400);
    return () => clearTimeout(t);
  }, [c.phone]);

  const byId = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])), [products]);
  const matches = useMemo(() => {
    const s = find.trim().toLowerCase();
    if (s.length < 2) return [];
    return products.filter((p) => p.name_en.toLowerCase().includes(s) || (p.sku ?? '').toLowerCase().includes(s) || (p.name_ur ?? '').includes(find.trim())).slice(0, 8);
  }, [find, products]);

  const listPrice = (l: Line) => {
    const p = byId[l.product_id]; if (!p) return 0;
    const v = p.shop_variants?.find((x) => x.id === l.variant_id);
    return v?.price_pkr ?? p.price_pkr;
  };
  const sub = lines.reduce((n, l) => n + (Number(l.price) || 0) * l.qty, 0);
  const grams = lines.reduce((n, l) => n + (byId[l.product_id]?.weight_grams ?? 0) * l.qty, 0);
  const auto = settings ? deliveryFor(zones, settings, c.city, sub, grams) : null;
  const autoShip = auto?.fee ?? 0;
  const shipping = ship === null ? autoShip : Number(ship) || 0;
  const codFee = editId ? orig?.cod_fee_pkr ?? 0 : pay === 'cod' && !paid ? auto?.cod_fee ?? 0 : 0;
  const total = sub + shipping + codFee - (Number(discount) || 0);

  function add(p: ShopProduct) {
    const vs = activeVariants(p);
    const v = vs.length === 1 ? vs[0] : null;
    setLines((ls) => [...ls, { key: `${p.id}-${Date.now()}`, product_id: p.id, variant_id: v?.id ?? null, qty: 1,
      price: exchangeFor ? '0' : String(v?.price_pkr ?? p.price_pkr) }]);
    setFind('');
  }
  const setLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  async function save() {
    if (busy) return;
    setMsg(null);
    if (lines.length === 0) { setMsg('Add at least one product.'); return; }
    const noOpt = lines.find((l) => byId[l.product_id] && hasOptions(byId[l.product_id]) && !l.variant_id);
    if (noOpt) { setMsg(`Choose the option (size / colour) for ${byId[noOpt.product_id].name_en}.`); return; }
    if (c.name.trim().length < 2 || digits(c.phone).length < 10 || c.city.trim().length < 2 || c.address.trim().length < 10) {
      setMsg('Write the customer’s name, mobile number, city and full address (at least 10 letters).'); return;
    }
    if (total < 0) { setMsg('The discount is bigger than the order.'); return; }
    const items = lines.map((l) => ({ product_id: l.product_id, variant_id: l.variant_id, qty: l.qty, unit_price_pkr: Number(l.price) || 0 }));
    const customer = { name: c.name.trim(), phone: c.phone, phone_alt: c.phone_alt || null, city: c.city.trim(), address: c.address.trim(), note: c.note.trim() || null };
    setBusy(true);
    if (editId) {
      const itemsChanged = JSON.stringify(items) !== JSON.stringify((orig?.shop_order_items ?? []).filter((i) => i.product_id)
        .map((i) => ({ product_id: i.product_id, variant_id: i.variant_id, qty: i.qty, unit_price_pkr: i.unit_price_pkr })));
      const { error } = await supabase.rpc('shop_admin_edit_order', {
        p_order: editId, p_items: itemsChanged ? items : null, p_customer: customer,
        p_shipping_pkr: shipping, p_discount_pkr: Number(discount) || 0,
      });
      setBusy(false);
      if (error) { setMsg(adminShopError(error.message, error.hint)); return; }
      router.replace(`/shop-admin/orders?q=${orig?.order_no ?? ''}` as never);
      return;
    }
    const { data, error } = await supabase.rpc('shop_admin_create_order', {
      p_items: items, p_customer: customer, p_source: exchangeFor ? 'exchange' : source, p_shipping_pkr: ship === null ? null : shipping,
      p_discount_pkr: Number(discount) || 0, p_payment: pay, p_paid: role === 'owner' && paid,
      p_status: confirmed ? 'confirmed' : 'pending', p_exchange_for: exchangeFor,
    });
    setBusy(false);
    if (error) { setMsg(adminShopError(error.message, error.hint)); return; }
    router.replace(`/shop-admin/orders?q=${(data as { order_no: string }).order_no}` as never);
  }

  const title = editId ? `Edit ${orig?.order_no ?? 'order'}` : exchangeFor ? `Replacement for ${orig?.order_no ?? ''}` : 'New order';
  return (
    <>
      <Button variant="ghost" title="← Orders" onPress={() => router.push('/shop-admin/orders')} />
      <PageTitle title={title} sub={editId ? 'Changing items puts the old ones back in stock and takes the new ones.'
        : exchangeFor ? 'Add the items you are sending instead. Set the price to 0 for a free swap, or charge the difference.'
          : 'For orders taken on WhatsApp, a call or in person. Stock is taken when you save.'} />
      {msg && <Banner kind="error">{msg}</Banner>}

      <Panel>
        <H2>Items</H2>
        <Field label="Find a product" placeholder="Type a name or code" value={find} onChangeText={setFind} testID="find-product" />
        {matches.map((p) => (
          <Pressable key={p.id} onPress={() => add(p)} style={styles.match} accessibilityRole="button" testID={`add-${p.slug}`}>
            <Text style={{ flex: 1, color: colors.text, fontWeight: '600' }}>{p.name_en}{p.sku ? ` · ${p.sku}` : ''}{p.is_listed ? '' : ' (hidden)'}</Text>
            <Text style={a.muted}>{money(p.price_pkr)} · stock {p.stock}</Text>
          </Pressable>
        ))}
        {lines.length === 0 ? <Muted>No items yet.</Muted> : lines.map((l) => {
          const p = byId[l.product_id];
          const vs = p ? [...(p.shop_variants ?? [])].sort((x, y) => x.sort - y.sort) : [];
          const v = vs.find((x) => x.id === l.variant_id);
          const stock = v ? v.stock : p?.stock ?? 0;
          return (
            <View key={l.key} style={styles.line}>
              <Row style={{ justifyContent: 'space-between', gap: space(2), flexWrap: 'wrap' }}>
                <Text style={{ fontWeight: '700', color: colors.text, flex: 1 }}>{p?.name_en ?? 'Product'}</Text>
                <Text style={a.link} onPress={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>Remove</Text>
              </Row>
              {vs.length > 0 && (
                <Chips label={[p?.option1_name, p?.option2_name].filter(Boolean).join(' / ') || 'Option'}>
                  {vs.map((x) => <Chip key={x.id} label={`${variantLabel(x)} (${x.stock})${x.is_active ? '' : ' hidden'}`} on={l.variant_id === x.id}
                    onPress={() => setLine(l.key, { variant_id: x.id, price: exchangeFor ? l.price : String(x.price_pkr ?? p!.price_pkr) })} />)}
                </Chips>
              )}
              <Cols>
                <Col><Field label="Quantity" value={String(l.qty)} keyboardType="number-pad"
                  onChangeText={(t) => setLine(l.key, { qty: Math.max(1, Math.min(999, Number(digits(t)) || 1)) })} /></Col>
                <Col><Field label={`Price each (Rs)${Number(l.price) !== listPrice(l) ? ` — list ${money(listPrice(l))}` : ''}`} value={l.price}
                  keyboardType="number-pad" onChangeText={(t) => setLine(l.key, { price: digits(t) })} /></Col>
              </Cols>
              <Text style={[a.muted, l.qty > stock && !editId && { color: colors.danger, fontWeight: '700' }]}>
                In stock: {stock}{l.qty > stock && !editId ? ' — not enough' : ''} · line total {money((Number(l.price) || 0) * l.qty)}
              </Text>
            </View>
          );
        })}
      </Panel>

      <Panel>
        <H2>Customer</H2>
        <Cols>
          <Col><Field label="Mobile number" required value={c.phone} onChangeText={(t) => setC({ ...c, phone: t })} keyboardType="phone-pad" testID="o-phone" /></Col>
          <Col><Field label="Name" required value={c.name} onChangeText={(t) => setC({ ...c, name: t })} testID="o-name" /></Col>
        </Cols>
        {known && (
          <Banner kind={known.is_blocked ? 'error' : 'info'}>
            {known.is_blocked ? `Blocked customer${known.block_reason ? ` (${known.block_reason})` : ''}. You can still save the order.`
              : `Known customer: ${known.name} · ${known.orders} earlier order(s).`}
          </Banner>
        )}
        <Cols>
          <Col><Field label="City" required value={c.city} onChangeText={(t) => setC({ ...c, city: t })} testID="o-city" /></Col>
          <Col><Field label="Other number" value={c.phone_alt} onChangeText={(t) => setC({ ...c, phone_alt: t })} keyboardType="phone-pad" /></Col>
        </Cols>
        <Field label="Full address" required value={c.address} onChangeText={(t) => setC({ ...c, address: t })} multiline testID="o-address" />
        <Field label="Note" value={c.note} onChangeText={(t) => setC({ ...c, note: t })} />
      </Panel>

      <Panel>
        <H2>Order</H2>
        {!editId && !exchangeFor && (
          <Chips label="Order came from">{SOURCES.map((s) => <Chip key={s.code} label={s.label} on={source === s.code} onPress={() => setSource(s.code)} />)}</Chips>
        )}
        <Cols>
          <Col><Field label={`Delivery charge (Rs)${ship === null ? ' — automatic' : ''}`} value={ship ?? String(autoShip)} keyboardType="number-pad"
            onChangeText={(t) => setShip(digits(t))} testID="o-ship" />
            {ship === null && auto && (
              <Text style={[a.muted, !auto.cod_allowed && { color: colors.danger, fontWeight: '700' }]}>
                {auto.zone ? `Area: ${auto.zone}` : 'Normal charge'}{auto.cod_allowed ? '' : ' · no cash on delivery here'}
              </Text>
            )}</Col>
          <Col><Field label="Discount (Rs)" value={discount} keyboardType="number-pad" onChangeText={(t) => setDiscount(digits(t))} testID="o-discount" /></Col>
        </Cols>
        {!editId && (
          <>
            <Chips label="Payment">{PAY.map((m) => <Chip key={m.code} label={m.label} on={pay === m.code} onPress={() => { setPay(m.code); if (m.code === 'cod') setPaid(false); }} />)}</Chips>
            {role === 'owner' && pay !== 'cod' && <Check on={paid} onPress={() => setPaid(!paid)} label="Already paid (I have checked the money arrived)" />}
            <Chips label="Status">
              <Chip label="Confirmed with customer" on={confirmed} onPress={() => setConfirmed(true)} />
              <Chip label="Still to confirm" on={!confirmed} onPress={() => setConfirmed(false)} />
            </Chips>
          </>
        )}
        <View style={styles.sum}>
          <Text style={styles.sumRow}>Items {money(sub)} · Delivery {money(shipping)}{codFee ? ` · COD fee ${money(codFee)}` : ''}{Number(discount) ? ` · Discount −${money(Number(discount))}` : ''}</Text>
          <Text style={styles.total}>Total {money(total)}</Text>
        </View>
        <Button title={editId ? 'Save changes' : 'Save order'} loading={busy} onPress={save} testID="o-save" />
      </Panel>
    </>
  );
}

const styles = StyleSheet.create({
  match: { flexDirection: 'row', gap: space(3), alignItems: 'center', padding: space(3), borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: '#FAF8F4' },
  line: { gap: space(2), borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space(3) },
  sum: { backgroundColor: '#FAF8F4', borderRadius: radius.md, padding: space(3), gap: 4 },
  sumRow: { color: colors.muted, fontSize: 13.5 },
  total: { fontSize: 18, fontWeight: '800', color: colors.text },
});
