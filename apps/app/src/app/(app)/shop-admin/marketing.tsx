import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { BarList, fmtInt } from '../../../components/charts';
import { a, Check, Chip, Chips, Col, Cols, H2, Muted, Stat, Stats, TableRow } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { copyText } from '../../../lib/clipboard';
import { money, productUrl, SITE, type ShopCategory, type ShopCollection } from '../../../lib/shop';
import { adminShopError, downloadCsv, pkDate, toCsv, waLink } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Campaign = { source: string; medium: string; campaign: string; orders: number; sold: number; delivered: number; returned: number; revenue: number };
type Summary = {
  campaigns: Campaign[]; by_source: { source: string; orders: number; revenue: number }[]; customers: number; opted_in: number; new_opt_ins: number;
  alerts_waiting: number; alerts_ready: number; reviews: { pending: number; published: number; avg: number | null };
};
type Person = { id: string; name: string | null; phone: string; at: string };
type Alert = { product_id: string; variant_id: string | null; name: string; slug: string; stock: number; in_stock: boolean; waiting: number; people: Person[] };
type Customer = { id: string; name: string; phone: string; city: string | null; opted_in: boolean; orders: number; delivered: number; spent: number; last_order_at: string | null };
type Segment = 'all' | 'recent' | 'lapsed' | 'repeat' | 'never';

const RANGES = [{ d: 7, label: '7 days' }, { d: 30, label: '30 days' }, { d: 90, label: '90 days' }, { d: 365, label: '1 year' }];
const SOURCES = ['facebook', 'instagram', 'whatsapp', 'tiktok', 'youtube', 'google', 'sms'];
const MEDIUMS = [{ code: 'paid', label: 'Paid ad' }, { code: 'post', label: 'Free post' }, { code: 'status', label: 'Status / story' }, { code: 'message', label: 'Message' }];
const SEGMENTS: { code: Segment; label: string; help: string }[] = [
  { code: 'all', label: 'Everyone', help: 'All customers who are not blocked.' },
  { code: 'recent', label: 'Ordered in last 90 days', help: 'Good for new arrivals and add-ons.' },
  { code: 'lapsed', label: 'Not ordered for 90+ days', help: 'Good for a “we miss you” offer.' },
  { code: 'repeat', label: 'Repeat buyers', help: '2 or more delivered orders. Your best customers.' },
  { code: 'never', label: 'No delivered order yet', help: 'Ordered but nothing delivered (cancelled or returned).' },
];
const clean = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9 _.+-]/g, '').replace(/\s+/g, '-').slice(0, 60);

// Marketing: which ads and posts bring orders, phone lists of customers who agreed to WhatsApp offers,
// a link maker for ads, and people waiting for an item to come back in stock.
export default function Marketing() {
  const [days, setDays] = useState(30);
  const [sum, setSum] = useState<Summary | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  // link maker
  const [cats, setCats] = useState<ShopCategory[]>([]);
  const [cols, setCols] = useState<ShopCollection[]>([]);
  const [page, setPage] = useState('/shop');
  const [slug, setSlug] = useState('');
  const [src, setSrc] = useState('facebook');
  const [med, setMed] = useState('paid');
  const [camp, setCamp] = useState('');
  // customer lists
  const [seg, setSeg] = useState<Segment>('all');
  const [optedOnly, setOptedOnly] = useState(true);
  const [city, setCity] = useState('');
  const [list, setList] = useState<Customer[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const to = pkDate(); const from = pkDate(new Date(Date.now() - (days - 1) * 86400000));
    const [m, al, c, k] = await Promise.all([
      supabase.rpc('shop_admin_marketing', { p_from: from, p_to: to }),
      supabase.rpc('shop_admin_stock_alerts'),
      supabase.from('shop_categories').select('*').order('sort'),
      supabase.from('shop_collections').select('*').eq('is_active', true).order('sort'),
    ]);
    if (m.error) { setMsg({ kind: 'error', text: adminShopError(m.error.message) }); return; }
    setSum(m.data as Summary); setAlerts((al.data ?? []) as Alert[]); setCats((c.data ?? []) as ShopCategory[]); setCols((k.data ?? []) as ShopCollection[]);
  }, [days]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => { setList(null); }, [seg, optedOnly, city]);

  // ---- link maker ----
  const base = page === 'product' ? (slug.trim() ? productUrl(slug.trim().toLowerCase()) : `${SITE}/shop/p/…`) : `${SITE}${page}`;
  const params = [['utm_source', clean(src)], ['utm_medium', clean(med)], ['utm_campaign', clean(camp)]].filter(([, v]) => v);
  const link = `${base}${base.includes('?') ? '&' : '?'}${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
  async function copyLink() {
    if (page === 'product' && !slug.trim()) { setMsg({ kind: 'error', text: 'Write the product web name (the end of its link), for example kundan-set.' }); return; }
    setMsg((await copyText(link)) ? { kind: 'success', text: 'Link copied. Paste it in your ad or post.' } : { kind: 'error', text: 'Could not copy. Press and hold the link to copy it.' });
  }

  // ---- customer lists ----
  async function loadList() {
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc('shop_admin_customer_list', { p_segment: seg, p_opted_only: optedOnly, p_city: city.trim() || null });
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminShopError(error.message) }); return; }
    setList((data ?? []) as Customer[]);
  }
  function download() {
    if (!list) return;
    downloadCsv(`zaujyn-customers-${seg}-${pkDate()}.csv`, toCsv(['Name', 'Phone', 'WhatsApp', 'City', 'Agreed to offers', 'Orders', 'Delivered', 'Spent (Rs)', 'Last order'],
      list.map((c) => [c.name, c.phone, `+92${c.phone.replace(/^0/, '')}`, c.city ?? '', c.opted_in ? 'Yes' : 'No', c.orders, c.delivered, c.spent, c.last_order_at?.slice(0, 10) ?? ''])));
  }
  async function copyNumbers() {
    if (!list) return;
    const okc = await copyText(list.map((c) => `+92${c.phone.replace(/^0/, '')}`).join('\n'));
    setMsg(okc ? { kind: 'success', text: `${list.length} numbers copied, one per line. You can paste them into a WhatsApp broadcast list.` } : { kind: 'error', text: 'Could not copy.' });
  }

  // ---- back in stock ----
  async function markDone(ids: string[], text: string) {
    const { error } = await supabase.rpc('shop_admin_stock_alerts_done', { p_ids: ids });
    if (error) setMsg({ kind: 'error', text: adminShopError(error.message) }); else { setMsg({ kind: 'success', text }); load(); }
  }
  const alertText = (x: Alert, p: Person) =>
    `Assalam o Alaikum${p.name ? ` ${p.name}` : ''}! Good news from Zaujyn Shop: “${x.name}” is back in stock. Order here: ${productUrl(x.slug)}\n\nخوشخبری! “${x.name}” دوبارہ دستیاب ہے۔`;

  const s = sum;
  const sources = s?.by_source ?? [];
  return (
    <View style={{ gap: space(4) }}>
      <PageTitle title="Marketing" sub="See which ads bring orders, make tracked links, and reach customers who agreed to WhatsApp offers." />
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}

      <Panel>
        <Chips label="Period">{RANGES.map((r) => <Chip key={r.d} label={r.label} on={days === r.d} onPress={() => setDays(r.d)} testID={`mk-range-${r.d}`} />)}</Chips>
        {s ? (
          <View style={{ marginTop: space(4) }}>
            <Stats>
              <Stat label="Customers" value={fmtInt(s.customers)} sub={`${fmtInt(s.opted_in)} agreed to WhatsApp offers`} />
              <Stat label="New WhatsApp sign-ups" value={fmtInt(s.new_opt_ins)} sub={`in the last ${days} days`} />
              <Stat label="Waiting for stock" value={fmtInt(s.alerts_waiting)} sub={s.alerts_ready ? `${fmtInt(s.alerts_ready)} can be told now` : 'none in stock yet'} tone={s.alerts_ready ? 'good' : undefined} />
              <Stat label="Reviews" value={s.reviews.avg ? `${s.reviews.avg} ★` : '—'} sub={`${fmtInt(s.reviews.published)} on the shop · ${fmtInt(s.reviews.pending)} waiting`} />
            </Stats>
          </View>
        ) : null}
      </Panel>

      <Panel>
        <H2>Where website orders came from</H2>
        <Muted>Orders from links made with the link maker below show their source. “(direct)” means the customer came without a tracked link.</Muted>
        {s && sources.length ? (
          <View style={{ marginTop: space(3), gap: space(4) }}>
            <BarList label="Sales" money rows={sources.map((x) => ({ label: x.source, value: x.revenue, extra: [{ label: 'Orders', value: fmtInt(x.orders) }] }))} />
            <View testID="mk-campaigns">
              <TableRow head widths={[3, 1, 1, 1, 1, 1.4]} cells={['Source / type / campaign', 'Orders', 'Sold', 'Delivered', 'Returned', 'Sales']} />
              {s.campaigns.map((c, i) => (
                <TableRow key={i} widths={[3, 1, 1, 1, 1, 1.4]} cells={[
                  <Text key="n" style={a.td} numberOfLines={2}>{[c.source, c.medium, c.campaign].filter(Boolean).join(' · ')}</Text>,
                  fmtInt(c.orders), fmtInt(c.sold), fmtInt(c.delivered), fmtInt(c.returned), money(c.revenue)]} />
              ))}
            </View>
          </View>
        ) : <View style={{ marginTop: space(3) }}><Muted>No website orders in this period.</Muted></View>}
      </Panel>

      <Panel>
        <H2>Link maker</H2>
        <Muted>Use these links in ads and posts. Orders from them are counted above, so you can see which ad works.</Muted>
        <View style={{ gap: space(3), marginTop: space(3) }}>
          <Chips label="Page">
            <Chip label="Shop home" on={page === '/shop'} onPress={() => setPage('/shop')} />
            <Chip label="Today's deals" on={page === '/shop?deals=1'} onPress={() => setPage('/shop?deals=1')} />
            {cats.map((c) => <Chip key={c.id} label={c.name_en} on={page === `/shop?cat=${c.slug}`} onPress={() => setPage(`/shop?cat=${c.slug}`)} />)}
            {cols.map((c) => <Chip key={c.id} label={c.name_en} on={page === `/shop?col=${c.slug}`} onPress={() => setPage(`/shop?col=${c.slug}`)} />)}
            <Chip label="One product" on={page === 'product'} onPress={() => setPage('product')} testID="mk-page-product" />
          </Chips>
          {page === 'product' ? <Field label="Product web name" help="The end of the product's link, for example kundan-set." value={slug} onChangeText={setSlug} autoCapitalize="none" testID="mk-slug" /> : null}
          <Chips label="Where will you post it?">{SOURCES.map((x) => <Chip key={x} label={x} on={src === x} onPress={() => setSrc(x)} testID={`mk-src-${x}`} />)}</Chips>
          <Chips label="Type">{MEDIUMS.map((x) => <Chip key={x.code} label={x.label} on={med === x.code} onPress={() => setMed(x.code)} />)}</Chips>
          <Field label="Campaign name" placeholder="eid-2027" help="Any short name, so you can tell your ads apart." value={camp} onChangeText={setCamp} autoCapitalize="none" maxLength={60} testID="mk-camp" />
          <View style={st.link}><Text selectable style={st.linkText} testID="mk-link">{link}</Text></View>
          <Row style={{ gap: space(3), flexWrap: 'wrap' }}>
            <Button title="Copy link" onPress={copyLink} testID="mk-copy" />
            <Button title="Share on WhatsApp" variant="secondary" onPress={() => Linking.openURL(`https://wa.me/?text=${encodeURIComponent(link)}`)} />
          </Row>
        </View>
      </Panel>

      <Panel>
        <H2>Customer lists for WhatsApp offers</H2>
        <Muted>Only send offers to people who agreed. Each download is written in the activity log.</Muted>
        <View style={{ gap: space(3), marginTop: space(3) }}>
          <Chips>{SEGMENTS.map((x) => <Chip key={x.code} label={x.label} on={seg === x.code} onPress={() => setSeg(x.code)} testID={`mk-seg-${x.code}`} />)}</Chips>
          <Muted>{SEGMENTS.find((x) => x.code === seg)!.help}</Muted>
          <Cols>
            <Col><Field label="City" value={city} onChangeText={setCity} maxLength={60} testID="mk-city" /></Col>
          </Cols>
          <Check on={optedOnly} onPress={() => setOptedOnly(!optedOnly)} label="Only customers who agreed to WhatsApp offers" testID="mk-opted" />
          <Button title="Show list" onPress={loadList} loading={busy} testID="mk-load" />
          {list ? (
            <View style={{ gap: space(3) }}>
              <Text style={a.label} testID="mk-count">{fmtInt(list.length)} customer{list.length === 1 ? '' : 's'}{list.length >= 5000 ? ' (first 5,000)' : ''}</Text>
              {list.length ? (
                <>
                  <Row style={{ gap: space(3), flexWrap: 'wrap' }}>
                    <Button title="Download (Excel / CSV)" onPress={download} testID="mk-download" />
                    <Button title="Copy numbers" variant="secondary" onPress={copyNumbers} />
                  </Row>
                  <View>
                    <TableRow head widths={[2, 1.6, 1.2, 0.8, 1.2]} cells={['Name', 'Phone', 'City', 'Orders', 'Spent']} />
                    {list.slice(0, 50).map((c) => <TableRow key={c.id} widths={[2, 1.6, 1.2, 0.8, 1.2]} cells={[
                      <Text key="n" style={a.td} numberOfLines={1}>{c.name}</Text>, c.phone, c.city ?? '', fmtInt(c.orders), money(c.spent)]} />)}
                  </View>
                  {list.length > 50 ? <Muted>Showing the first 50. The download has all of them.</Muted> : null}
                </>
              ) : null}
            </View>
          ) : null}
        </View>
      </Panel>

      <Panel>
        <H2>Back in stock requests</H2>
        <Muted>People who tapped “Tell me when it's back”. When the item is in stock, message them and tap “Done”.</Muted>
        <View style={{ gap: space(3), marginTop: space(3) }}>
          {alerts.length === 0 ? <Muted>Nobody is waiting right now.</Muted> : null}
          {alerts.map((x) => (
            <View key={`${x.product_id}${x.variant_id ?? ''}`} style={st.card} testID="mk-alert">
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space(3), flexWrap: 'wrap' }}>
                <Text style={st.name}>{x.name}</Text>
                <Text style={[st.badge, x.in_stock ? { color: colors.success } : { color: colors.muted }]}>
                  {x.in_stock ? `In stock (${fmtInt(x.stock)})` : 'Still out of stock'} · {fmtInt(x.waiting)} waiting</Text>
              </View>
              {x.people.map((p) => (
                <View key={p.id} style={st.person}>
                  <Text style={[a.td, { flex: 1 }]}>{p.name || 'Customer'} · {p.phone}</Text>
                  {x.in_stock ? <Chip label="WhatsApp" onPress={() => Linking.openURL(waLink(p.phone, alertText(x, p)))} testID="mk-alert-wa" /> : null}
                  <Chip label="Done" onPress={() => markDone([p.id], 'Marked as told.')} />
                </View>
              ))}
              {x.in_stock && x.people.length > 1
                ? <Button title={`Mark all ${x.people.length} as told`} variant="secondary" onPress={() => markDone(x.people.map((p) => p.id), `${x.people.length} people marked as told.`)} /> : null}
            </View>
          ))}
        </View>
      </Panel>
    </View>
  );
}

const st = StyleSheet.create({
  link: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3), backgroundColor: colors.bg },
  linkText: { fontSize: 13.5, color: colors.text, fontFamily: 'monospace' },
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(4), gap: space(2), backgroundColor: '#fff' },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  badge: { fontSize: 13, fontWeight: '700' },
  person: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingVertical: 4, borderTopWidth: 1, borderTopColor: colors.border },
});
