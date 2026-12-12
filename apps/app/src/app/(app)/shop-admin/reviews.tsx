import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { Stars } from '../../../components/shop';
import { a, Check, Chip, Chips, H2, Muted } from '../../../components/shopAdminUi';
import { Banner, Button, Field, Row } from '../../../components/ui';
import { adminShopError, useShopRole } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Status = 'pending' | 'published' | 'hidden' | 'all';
type Item = {
  id: string; rating: number; body: string | null; name: string; city: string | null; status: Exclude<Status, 'all'>; reply: string | null;
  replied_at: string | null; created_at: string; product: string; slug: string; order_no: string; phone: string;
};
const TABS: { code: Status; label: string }[] = [
  { code: 'pending', label: 'Waiting' }, { code: 'published', label: 'On the shop' }, { code: 'hidden', label: 'Hidden' }, { code: 'all', label: 'All' },
];
const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// Customer reviews. Only people whose order was delivered can write one (from their order page), so every review
// is from a real buyer. New reviews wait here until you put them on the shop, unless "publish straight away" is on.
export default function Reviews() {
  const owner = useShopRole() === 'owner';
  const [tab, setTab] = useState<Status>('pending');
  const [items, setItems] = useState<Item[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [enabled, setEnabled] = useState(true);
  const [auto, setAuto] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [r, s] = await Promise.all([
      supabase.rpc('shop_admin_reviews', { p_status: tab, p_limit: 200 }),
      supabase.from('shop_settings').select('reviews_enabled,reviews_auto_publish').maybeSingle(),
    ]);
    if (r.error) { setMsg({ kind: 'error', text: adminShopError(r.error.message) }); return; }
    const d = r.data as { counts: Record<string, number>; items: Item[] };
    setItems(d.items ?? []); setCounts(d.counts ?? {});
    setReplies(Object.fromEntries((d.items ?? []).map((x) => [x.id, x.reply ?? ''])));
    if (s.data) { setEnabled(s.data.reviews_enabled); setAuto(s.data.reviews_auto_publish); }
  }, [tab]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function act(x: Item, status: Item['status'] | 'deleted', okText: string) {
    setMsg(null);
    const { error } = await supabase.rpc('shop_admin_review_set', { p_id: x.id, p_status: status, p_reply: replies[x.id] ?? null });
    if (error) setMsg({ kind: 'error', text: adminShopError(error.message) }); else { setMsg({ kind: 'success', text: okText }); load(); }
  }
  async function saveSettings(next: { reviews_enabled?: boolean; reviews_auto_publish?: boolean }) {
    const { error } = await supabase.from('shop_settings').update({ ...next, updated_at: new Date().toISOString() }).eq('id', true);
    if (error) setMsg({ kind: 'error', text: adminShopError(error.message) }); else load();
  }
  const total = Object.values(counts).reduce((s, n) => s + n, 0);

  return (
    <View style={{ gap: space(4) }}>
      <PageTitle title="Reviews" sub="Star ratings and comments from customers whose order was delivered." />
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}

      {owner ? (
        <Panel>
          <H2>Review settings</H2>
          <View style={{ gap: space(3), marginTop: space(3) }}>
            <Check on={enabled} onPress={() => saveSettings({ reviews_enabled: !enabled })} label="Customers can write reviews" testID="rv-enabled" />
            <Check on={auto} onPress={() => saveSettings({ reviews_auto_publish: !auto })} label="Put new reviews on the shop straight away (without checking first)" testID="rv-auto" />
            <Muted>After delivery, customers see “Rate your items” on their order page. Ask for a review in the “Delivered” WhatsApp message.</Muted>
          </View>
        </Panel>
      ) : null}

      <Panel>
        <Chips>
          {TABS.map((t) => (
            <Chip key={t.code} label={`${t.label} (${t.code === 'all' ? total : counts[t.code] ?? 0})`} on={tab === t.code} onPress={() => setTab(t.code)} testID={`rv-tab-${t.code}`} />
          ))}
        </Chips>
        <View style={{ gap: space(3), marginTop: space(4) }}>
          {items.length === 0 ? <Muted>{tab === 'pending' ? 'No reviews are waiting.' : 'Nothing here yet.'}</Muted> : null}
          {items.map((x) => (
            <View key={x.id} style={st.card} testID="rv-item">
              <View style={st.head}>
                <Stars value={x.rating} size={16} />
                <Text style={st.status}>{x.status === 'pending' ? 'Waiting' : x.status === 'published' ? 'On the shop' : 'Hidden'}</Text>
              </View>
              <Text style={st.product} numberOfLines={1}>{x.product}</Text>
              {x.body ? <Text style={st.body}>{x.body}</Text> : <Muted>(Stars only, no comment)</Muted>}
              <Text style={a.muted}>{x.name}{x.city ? `, ${x.city}` : ''} · {when(x.created_at)} · order {x.order_no} · {x.phone}</Text>
              <Field label="Shop reply, shown under the review" value={replies[x.id] ?? ''} maxLength={600} multiline
                onChangeText={(v) => setReplies((r) => ({ ...r, [x.id]: v }))} testID="rv-reply" />
              <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
                {x.status !== 'published'
                  ? <Button title="Put on the shop" onPress={() => act(x, 'published', 'Review is now on the shop.')} testID="rv-publish" />
                  : <Button title="Save reply" variant="secondary" onPress={() => act(x, 'published', 'Reply saved.')} testID="rv-save" />}
                {x.status !== 'hidden' ? <Button title="Hide" variant="secondary" onPress={() => act(x, 'hidden', 'Review hidden from the shop.')} testID="rv-hide" /> : null}
                {owner ? <Button title="Delete" variant="danger" onPress={() => act(x, 'deleted', 'Review deleted.')} testID="rv-delete" /> : null}
              </Row>
            </View>
          ))}
        </View>
      </Panel>
    </View>
  );
}

const st = StyleSheet.create({
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(4), gap: space(2), backgroundColor: '#fff' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  status: { fontSize: 12.5, fontWeight: '700', color: colors.muted },
  product: { fontSize: 15, fontWeight: '700', color: colors.text },
  body: { fontSize: 14.5, color: colors.text, lineHeight: 21 },
});
