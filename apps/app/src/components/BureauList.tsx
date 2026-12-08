import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { joinDot, useLabels } from '../lib/format';
import { useI18n, useTr, type TKey } from '../lib/i18n';
import { friendlyError } from '../lib/profile';
import { supabase } from '../lib/supabase';
import { colors, radius, space, themeFor } from '../lib/theme';
import { Avatar, BureauTag, EmptyState, GenderCard, Segmented, Tag } from './kit';
import { Banner, Button, Field } from './ui';

export type BureauRow = {
  profile_id: string; public_code: string; first_name: string; gender: 'male' | 'female'; age: number; height_cm: number | null;
  city: string | null; marital_status: string; education_level: string | null; profession: string | null; sect: string | null;
  caste: string | null; status: string; listing_consent: boolean; verification_level: string; has_display_photo: boolean;
  client_has_login: boolean; bureau_id: string; bureau_name: string; bureau_code: string; is_mine: boolean;
  phone: string | null; whatsapp: string | null; created_at: string;
};
const PAGE = 30;

// Profile list for bureau logins: my clients, one bureau's clients, or everyone's.
export function BureauList({ scope, bureauId }: { scope: 'mine' | 'others' | 'all'; bureauId?: string }) {
  const { t, lang, enumLabel } = useI18n();
  const tr = useTr();
  const { lbl } = useLabels();
  const [gender, setGender] = useState<'any' | 'male' | 'female'>('any');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<BureauRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (offset = 0) => {
    setLoading(offset === 0); setError(null);
    const filters: Record<string, unknown> = {};
    if (gender !== 'any') filters.gender = gender;
    if (query) filters.q = query;
    const { data, error: err } = await supabase.rpc('bureau_browse', {
      p_scope: scope, p_bureau: bureauId ?? null, p_filters: filters, p_limit: PAGE, p_offset: offset,
    });
    if (err) setError(friendlyError(err, lang));
    const rows = (data ?? []) as BureauRow[];
    setItems((prev) => (offset === 0 ? rows : [...prev, ...rows]));
    setMore(rows.length === PAGE);
    setLoading(false);
  }, [scope, bureauId, gender, query, lang]);
  useFocusEffect(useCallback(() => { load(0); }, [load]));

  return (
    <>
      <Segmented value={gender} onChange={setGender} options={[
        { value: 'any', label: tr('All', 'سب') },
        { value: 'female', label: tr('Girls', 'لڑکیاں') },
        { value: 'male', label: tr('Boys', 'لڑکے') },
      ]} />
      <Field label={tr('Search name or code', 'نام یا کوڈ تلاش کریں')} value={q} onChangeText={setQ} autoCapitalize="none"
        returnKeyType="search" onSubmitEditing={() => setQuery(q.trim())} onBlur={() => setQuery(q.trim())} />
      {error && <Banner kind="error">{error}</Banner>}
      {loading && <ActivityIndicator color={colors.primary} style={{ marginTop: space(4) }} />}
      {!loading && items.length === 0 && !error && <EmptyState icon="folder-open-outline" text={tr('No profiles yet.', 'ابھی کوئی پروفائل نہیں۔')} />}
      {items.map((c) => (
        <Pressable key={c.profile_id} accessibilityRole="button" onPress={() => router.push(`/bureau-profile/${c.profile_id}`)}
          style={({ pressed }) => pressed && { opacity: 0.9 }}>
          <GenderCard gender={c.gender}>
          <View style={styles.row}>
            <Avatar name={c.first_name} size={48} gender={c.gender} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.name, { color: themeFor(c.gender)?.accent ?? colors.text }]} numberOfLines={1}>{c.first_name}, {c.age}</Text>
              <Text style={styles.sub} numberOfLines={2}>
                {joinDot(c.public_code, enumLabel('gender', c.gender), lbl('city', c.city), c.profession || enumLabel('education_level', c.education_level), lbl('sect', c.sect), lbl('caste', c.caste))}
              </Text>
            </View>
          </View>
          <View style={styles.tags}>
            {c.is_mine
              ? <Tag label={t(`status_${c.status}` as TKey)} tone={c.status === 'active' ? 'green' : c.status === 'pending_review' ? 'gold' : 'grey'} />
              : <BureauTag name={c.bureau_name} />}
            {c.is_mine && c.client_has_login && <Tag label={tr('Filled by client', 'کلائنٹ نے بھرا')} icon="link-outline" />}
            {c.phone
              ? <Tag label={c.phone} tone="navy" icon="call-outline" />
              : !c.is_mine && <Tag label={tr('Number hidden by bureau', 'نمبر بیورو کے پاس')} tone="grey" icon="lock-closed-outline" />}
          </View>
          </GenderCard>
        </Pressable>
      ))}
      {more && <Button title={tr('Show more', 'مزید دکھائیں')} variant="ghost" onPress={() => load(items.length)} />}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  name: { fontSize: 17, fontWeight: '700', color: colors.text },
  sub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
