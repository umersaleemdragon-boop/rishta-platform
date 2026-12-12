import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from '../../../components/ui';
import { money, type ShopSettings } from '../../../lib/shop';
import { itemName, ORDER_COLUMNS, type AdminOrder } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';

// Invoices, packing slips and 4x6 address labels, one per page, ready for the browser's Print.
type Kind = 'invoice' | 'slip' | 'label';
// data-* attributes for the print stylesheet (react-native-web passes dataSet through)
const ds = (d: Record<string, string>) => ({ dataSet: d }) as object;
const KINDS: { code: Kind; label: string }[] = [{ code: 'invoice', label: 'Invoices' }, { code: 'slip', label: 'Packing slips' }, { code: 'label', label: 'Address labels' }];
const PRINT_CSS = `
@media print {
  [data-noprint] { display: none !important; }
  html, body, #root, #root > div, #root div { height: auto !important; min-height: 0 !important; overflow: visible !important; }
  [data-doc] { break-after: page; page-break-after: always; box-shadow: none !important; margin: 0 !important; border: none !important; }
  [data-doc]:last-child { break-after: auto; page-break-after: auto; }
  body { background: #fff !important; }
}`;

export default function PrintOrders() {
  const params = useLocalSearchParams<{ ids?: string; kind?: string }>();
  const ids = String(params.ids ?? '').split(',').filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 200);
  const [kind, setKind] = useState<Kind>((['invoice', 'slip', 'label'].includes(String(params.kind)) ? params.kind : 'invoice') as Kind);
  const [orders, setOrders] = useState<AdminOrder[] | null>(null);
  const [s, setS] = useState<ShopSettings | null>(null);
  const [couriers, setCouriers] = useState<Record<string, string>>({});

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || document.getElementById('zs-print-css')) return;
    const el = document.createElement('style');
    el.id = 'zs-print-css'; el.textContent = PRINT_CSS;
    document.head.appendChild(el);
  }, []);
  useEffect(() => {
    if (!ids.length) { setOrders([]); return; }
    Promise.all([
      supabase.from('shop_orders').select(ORDER_COLUMNS).in('id', ids).order('created_at'),
      supabase.from('shop_settings').select('*').maybeSingle(),
      supabase.from('shop_couriers').select('code,name'),
    ]).then(([o, st, c]) => {
      setOrders((o.data ?? []) as unknown as AdminOrder[]);
      setS(st.data as ShopSettings | null);
      setCouriers(Object.fromEntries(((c.data ?? []) as { code: string; name: string }[]).map((x) => [x.code, x.name])));
    });
  }, [params.ids]); // eslint-disable-line react-hooks/exhaustive-deps

  const shop = s?.business_name || 'Zaujyn Shop';
  const contact = [s?.business_phone || s?.whatsapp, 'zaujyn.com/shop'].filter(Boolean).join(' · ');
  const cod = (o: AdminOrder) => o.payment_method === 'cod' && o.payment_status === 'unpaid';

  return (
    <ScrollView style={{ flex: 1, backgroundColor: '#E9E9E9' }} contentContainerStyle={{ padding: 16, gap: 16, alignItems: 'center' }}>
      <View {...ds({ noprint: '1' })} style={p.bar}>
        <Button variant="ghost" title="← Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/shop-admin/orders'))} />
        {KINDS.map((k) => (
          <View key={k.code} style={{ minWidth: 120 }}>
            <Button variant={kind === k.code ? 'primary' : 'secondary'} title={k.label} onPress={() => setKind(k.code)} />
          </View>
        ))}
        <View style={{ minWidth: 120 }}>
          <Button title="Print" testID="print-now" onPress={() => { if (Platform.OS === 'web') window.print(); }} />
        </View>
      </View>
      {orders === null ? <Text>Loading…</Text> : orders.length === 0 ? <Text>No orders chosen.</Text> : orders.map((o) => (
        kind === 'label' ? (
          <View key={o.id} {...ds({ doc: o.order_no })} style={p.label} testID={`doc-${o.order_no}`}>
            <Text style={p.labelFrom}>From: {shop}{contact ? ` · ${contact}` : ''}</Text>
            <View style={p.rule} />
            <Text style={p.labelTo}>To</Text>
            <Text style={p.labelName}>{o.customer_name}</Text>
            <Text style={p.labelAddr}>{o.address}</Text>
            <Text style={p.labelCity}>{o.city.toUpperCase()}</Text>
            <Text style={p.labelPhone}>{o.phone}{o.phone_alt ? `  /  ${o.phone_alt}` : ''}</Text>
            <View style={p.rule} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
              <View>
                <Text style={p.labelSmall}>Order</Text>
                <Text style={p.labelNo}>{o.order_no}</Text>
                {o.courier ? <Text style={p.labelSmall}>{couriers[o.courier] ?? o.courier}{o.tracking_no ? ` · ${o.tracking_no}` : ''}</Text> : null}
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={p.labelSmall}>{cod(o) ? 'Cash to collect' : 'Paid'}</Text>
                <Text style={p.labelCod}>{cod(o) ? money(o.total_pkr) : 'Rs 0'}</Text>
              </View>
            </View>
            <Text style={p.labelSmall}>{(o.shop_order_items ?? []).reduce((n, i) => n + i.qty, 0)} item(s) · handle with care</Text>
          </View>
        ) : (
          <View key={o.id} {...ds({ doc: o.order_no })} style={p.page} testID={`doc-${o.order_no}`}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
              <View style={{ flex: 1 }}>
                <Text style={p.shop}>{shop}</Text>
                {s?.business_address ? <Text style={p.small}>{s.business_address}</Text> : null}
                {contact ? <Text style={p.small}>{contact}</Text> : null}
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={p.docTitle}>{kind === 'invoice' ? 'INVOICE' : 'PACKING SLIP'}</Text>
                <Text style={p.small}>Order {o.order_no}</Text>
                <Text style={p.small}>{new Date(o.created_at).toLocaleDateString('en-PK', { day: 'numeric', month: 'long', year: 'numeric' })}</Text>
              </View>
            </View>
            <View style={p.rule} />
            <Text style={p.h}>Deliver to</Text>
            <Text style={p.body}>{o.customer_name}</Text>
            <Text style={p.body}>{o.address}, {o.city}</Text>
            <Text style={p.body}>{o.phone}{o.phone_alt ? ` / ${o.phone_alt}` : ''}</Text>
            {o.customer_note ? <Text style={p.small}>Note: {o.customer_note}</Text> : null}
            <View style={[p.row, p.head]}>
              {kind === 'slip' && <Text style={[p.cell, { width: 40 }]}>✓</Text>}
              <Text style={[p.cell, { flex: 1 }]}>Item</Text>
              <Text style={[p.cell, p.num, { width: 50 }]}>Qty</Text>
              {kind === 'invoice' && <Text style={[p.cell, p.num, { width: 100 }]}>Price</Text>}
              {kind === 'invoice' && <Text style={[p.cell, p.num, { width: 110 }]}>Amount</Text>}
            </View>
            {(o.shop_order_items ?? []).map((i) => (
              <View key={i.id} style={p.row}>
                {kind === 'slip' && <Text style={[p.cell, { width: 40 }]}>☐</Text>}
                <Text style={[p.cell, { flex: 1 }]}>{itemName(i)}{i.sku ? `  ·  ${i.sku}` : ''}</Text>
                <Text style={[p.cell, p.num, { width: 50 }]}>{i.qty}</Text>
                {kind === 'invoice' && <Text style={[p.cell, p.num, { width: 100 }]}>{money(i.unit_price_pkr)}</Text>}
                {kind === 'invoice' && <Text style={[p.cell, p.num, { width: 110 }]}>{money(i.unit_price_pkr * i.qty)}</Text>}
              </View>
            ))}
            {kind === 'invoice' ? (
              <View style={{ alignSelf: 'flex-end', width: 280, gap: 3, marginTop: 8 }}>
                <Sum k="Items" v={money(o.subtotal_pkr)} />
                <Sum k="Delivery" v={money(o.shipping_pkr)} />
                {o.cod_fee_pkr ? <Sum k="Cash on delivery fee" v={money(o.cod_fee_pkr)} /> : null}
                {o.discount_pkr ? <Sum k="Discount" v={`− ${money(o.discount_pkr)}`} /> : null}
                <Sum k="Total" v={money(o.total_pkr)} bold />
                <Sum k="Payment" v={cod(o) ? 'Cash on delivery' : 'Paid'} />
              </View>
            ) : (
              <Text style={[p.body, { marginTop: 8 }]}>{(o.shop_order_items ?? []).reduce((n, i) => n + i.qty, 0)} piece(s) in this parcel{cod(o) ? ` · collect ${money(o.total_pkr)}` : ''}</Text>
            )}
            <Text style={[p.small, { marginTop: 16 }]}>{s?.invoice_note || `Thank you for shopping with ${shop}!`}</Text>
          </View>
        )
      ))}
    </ScrollView>
  );
}

function Sum({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <Text style={[p.body, bold && { fontWeight: '800', fontSize: 16 }]}>{k}</Text>
      <Text style={[p.body, bold && { fontWeight: '800', fontSize: 16 }]}>{v}</Text>
    </View>
  );
}

const p = StyleSheet.create({
  bar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', width: '100%', maxWidth: 794 },
  page: { width: '100%', maxWidth: 794, backgroundColor: '#fff', padding: 36, gap: 4 },
  shop: { fontSize: 22, fontWeight: '800', color: '#111' },
  docTitle: { fontSize: 20, fontWeight: '800', color: '#111', letterSpacing: 1 },
  small: { fontSize: 12, color: '#444' },
  body: { fontSize: 14, color: '#111' },
  h: { fontSize: 12, fontWeight: '700', color: '#444', textTransform: 'uppercase', marginTop: 4 },
  rule: { height: 1, backgroundColor: '#999', marginVertical: 10 },
  row: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#DDD', paddingVertical: 6, gap: 8 },
  head: { borderBottomColor: '#111', borderBottomWidth: 2, marginTop: 14 },
  cell: { fontSize: 13.5, color: '#111' },
  num: { textAlign: 'right' },
  label: { width: 384, height: 576, backgroundColor: '#fff', padding: 20, gap: 4, borderWidth: 1, borderColor: '#999' },
  labelFrom: { fontSize: 12, color: '#333' },
  labelTo: { fontSize: 12, fontWeight: '700', color: '#333', textTransform: 'uppercase' },
  labelName: { fontSize: 24, fontWeight: '800', color: '#000' },
  labelAddr: { fontSize: 18, color: '#000', lineHeight: 24 },
  labelCity: { fontSize: 26, fontWeight: '800', color: '#000', marginTop: 6 },
  labelPhone: { fontSize: 20, fontWeight: '700', color: '#000', marginTop: 4 },
  labelSmall: { fontSize: 12, color: '#333' },
  labelNo: { fontSize: 22, fontWeight: '800', color: '#000' },
  labelCod: { fontSize: 26, fontWeight: '800', color: '#000' },
});
