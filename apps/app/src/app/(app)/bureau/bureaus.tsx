import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { BureauList } from '../../../components/BureauList';
import { EmptyState, Icon } from '../../../components/kit';
import { TopBar } from '../../../components/TopBar';
import { Banner, Button, H1, P, Row, Screen } from '../../../components/ui';
import { useI18n, useTr } from '../../../lib/i18n';
import { friendlyError } from '../../../lib/profile';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Bureau = { bureau_id: string; code: string; name: string; city: string | null; phone: string | null; whatsapp: string | null;
  is_platform: boolean; active_profiles: number; is_mine: boolean };

const waLink = (n: string) => `https://wa.me/${n.replace(/\D/g, '').replace(/^0/, '92')}`;

// Directory of other bureaus; tap one to see its profiles.
export default function OtherBureaus() {
  const { lang } = useI18n();
  const tr = useTr();
  const [rows, setRows] = useState<Bureau[]>([]);
  const [open, setOpen] = useState<Bureau | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    supabase.rpc('bureau_directory').then(({ data, error: err }) => {
      if (err) setError(friendlyError(err, lang));
      setRows(((data ?? []) as Bureau[]).filter((b) => !b.is_mine));
    });
  }, [lang]));

  if (open) {
    return (
      <Screen>
        <TopBar />
        <Pressable accessibilityRole="button" onPress={() => setOpen(null)} hitSlop={10}>
          <Text style={styles.link}>{lang === 'ur' ? '→ ' : '← '}{tr('All bureaus', 'تمام بیورو')}</Text>
        </Pressable>
        <View style={styles.card}>
          <Text style={styles.name}>{open.name}</Text>
          <P muted>{[open.code, open.city].filter(Boolean).join(' · ')}</P>
          <Row>
            {open.phone && <View style={{ flexGrow: 1 }}><Button title={open.phone} variant="secondary" onPress={() => Linking.openURL(`tel:${open.phone}`)} /></View>}
            {open.whatsapp && <View style={{ flexGrow: 1 }}><Button title="WhatsApp" variant="secondary" onPress={() => Linking.openURL(waLink(open.whatsapp!))} /></View>}
          </Row>
        </View>
        <BureauList scope="others" bureauId={open.bureau_id} />
      </Screen>
    );
  }

  return (
    <Screen>
      <TopBar />
      <H1>{tr('Other bureaus', 'دوسرے بیورو')}</H1>
      <P muted>{tr('Tap a bureau to see its profiles. Send interests from one of your clients; numbers stay with each bureau unless it shares them.',
        'کسی بیورو پر ٹیپ کر کے اس کے پروفائل دیکھیں۔ اپنے کلائنٹ کی طرف سے دلچسپی بھیجیں؛ نمبر ہر بیورو کے پاس رہتے ہیں جب تک وہ شیئر نہ کرے۔')}</P>
      {error && <Banner kind="error">{error}</Banner>}
      {rows.length === 0 && !error && <EmptyState icon="business-outline" text={tr('No other bureaus yet.', 'ابھی کوئی اور بیورو نہیں۔')} />}
      {rows.map((b) => (
        <Pressable key={b.bureau_id} accessibilityRole="button" onPress={() => setOpen(b)} style={styles.card}>
          <Row style={{ alignItems: 'center', flexWrap: 'nowrap' }}>
            <Icon name={b.is_platform ? 'ribbon' : 'business'} size={26} color={b.is_platform ? '#B08A2E' : colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{b.name}</Text>
              <Text style={styles.sub}>{[b.code, b.city, tr(`${b.active_profiles} live profiles`, `${b.active_profiles} فعال پروفائل`)].filter(Boolean).join(' · ')}</Text>
            </View>
            <Icon name={lang === 'ur' ? 'chevron-back' : 'chevron-forward'} color={colors.muted} />
          </Row>
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4), gap: space(2) },
  name: { fontSize: 17, fontWeight: '700', color: colors.text },
  sub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  link: { fontSize: 15, color: colors.primary, fontWeight: '600' },
});
