import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyState, Icon, Tag } from '../../../components/kit';
import { TopBar } from '../../../components/TopBar';
import { Banner, Button, H1, H2, Row, Screen } from '../../../components/ui';
import { useI18n, useTr } from '../../../lib/i18n';
import { friendlyError } from '../../../lib/profile';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Item = { kind: 'interest' | 'chat'; item_id: string; my_profile_id: string; my_code: string; my_name: string;
  other_profile_id: string; other_code: string; other_name: string; other_age: number; other_city: string | null;
  other_bureau_name: string | null; status: string; message: string | null; at: string; unread: number };

// Interests waiting for an answer and conversations, for all of this bureau's clients.
export default function BureauInbox() {
  const { lang } = useI18n();
  const tr = useTr();
  const [rows, setRows] = useState<Item[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('bureau_activity');
    if (err) setError(friendlyError(err, lang));
    setRows((data ?? []) as Item[]);
  }, [lang]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function respond(r: Item, accept: boolean) {
    setBusy(r.item_id); setError(null);
    const { data, error: err } = await supabase.rpc('respond_interest', { p_interest: r.item_id, p_accept: accept });
    setBusy(null);
    if (err) { setError(friendlyError(err, lang)); return; }
    if (accept && data) router.push(`/chat/${data as string}`); else load();
  }

  const from = (r: Item) => r.other_bureau_name ?? tr('Zaujyn member', 'زوجین ممبر');
  const interests = rows.filter((r) => r.kind === 'interest');
  const chats = rows.filter((r) => r.kind === 'chat');

  return (
    <Screen>
      <TopBar />
      <H1>{tr('Inbox', 'ان باکس')}</H1>
      {error && <Banner kind="error">{error}</Banner>}
      {rows.length === 0 && !error && <EmptyState icon="mail-open-outline" text={tr('No interests or chats yet.', 'ابھی کوئی دلچسپی یا چیٹ نہیں۔')} />}

      {interests.length > 0 && <H2>{tr('New interests', 'نئی دلچسپیاں')}</H2>}
      {interests.map((r) => (
        <View key={r.item_id} style={styles.card}>
          <Text style={styles.kicker}>{tr(`For ${r.my_name} (${r.my_code})`, `${r.my_name} (${r.my_code}) کے لیے`)}</Text>
          <Text style={styles.name}>{r.other_name}, {r.other_age}{r.other_city ? ` · ${r.other_city}` : ''}</Text>
          <Tag label={from(r)} tone={r.other_bureau_name ? 'gold' : 'navy'} icon={r.other_bureau_name ? 'business-outline' : 'person-outline'} />
          {r.message && <Text style={styles.msg}>“{r.message}”</Text>}
          <Row>
            <View style={{ flex: 1 }}><Button title={tr('Decline', 'معذرت')} variant="secondary" disabled={busy === r.item_id} onPress={() => respond(r, false)} /></View>
            <View style={{ flex: 1 }}><Button title={tr('Accept', 'قبول')} loading={busy === r.item_id} onPress={() => respond(r, true)} /></View>
          </Row>
        </View>
      ))}

      {chats.length > 0 && <H2>{tr('Chats', 'چیٹس')}</H2>}
      {chats.map((r) => (
        <Pressable key={r.item_id} accessibilityRole="button" onPress={() => router.push(`/chat/${r.item_id}`)} style={styles.card}>
          <Row style={{ alignItems: 'center', flexWrap: 'nowrap' }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.kicker}>{r.my_name} ({r.my_code}) ↔ {from(r)}</Text>
              <Text style={styles.name}>{r.other_name}, {r.other_age}</Text>
              {r.message && <Text style={styles.last} numberOfLines={1}>{r.message}</Text>}
            </View>
            {r.unread > 0 && <View style={styles.badge}><Text style={styles.badgeText}>{r.unread}</Text></View>}
            <Icon name={lang === 'ur' ? 'chevron-back' : 'chevron-forward'} color={colors.muted} />
          </Row>
          {r.status === 'closed' && <Tag label={tr('Ended', 'ختم')} tone="grey" />}
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4), gap: space(2) },
  kicker: { fontSize: 12.5, color: colors.muted, fontWeight: '700' },
  name: { fontSize: 17, fontWeight: '700', color: colors.text },
  msg: { fontSize: 14, color: '#3C4148', lineHeight: 20 },
  last: { fontSize: 14, color: colors.muted, marginTop: 2 },
  badge: { minWidth: 24, height: 24, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '800' },
});
