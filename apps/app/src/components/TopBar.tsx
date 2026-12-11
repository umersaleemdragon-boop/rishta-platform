import { router } from 'expo-router';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useI18n, useTr } from '../lib/i18n';
import { colors, space } from '../lib/theme';
import { Icon } from './kit';

export function TopBar({ title, back }: { title?: string; back?: boolean }) {
  const { t, lang, setLang } = useI18n();
  const tr = useTr();
  return (
    <View style={styles.bar}>
      <View style={styles.side}>
        {back ? (
          <Pressable accessibilityRole="button" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={12}>
            <Text style={styles.link}>{lang === 'ur' ? '→ ' : '← '}{t('back')}</Text>
          </Pressable>
        ) : (
          <View style={styles.brandRow}>
            <Image source={require('../../assets/logo-mark.png')} style={styles.logo} accessibilityIgnoresInvertColors />
            <Text style={styles.brand}>{t('appName')}</Text>
          </View>
        )}
      </View>
      {title ? <Text style={styles.title} numberOfLines={1}>{title}</Text> : <View style={{ flex: 1 }} />}
      <View style={[styles.side, { alignItems: 'center', justifyContent: 'flex-end', flexDirection: 'row', gap: space(2) }]}>
        <Pressable accessibilityRole="link" testID="shop-button" onPress={() => router.push('/shop')} style={styles.shop} hitSlop={6}>
          <Icon name="bag-handle-outline" size={16} color="#7B1E3A" />
          <Text style={styles.shopText}>{tr('Shop', 'شاپ')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Change language / زبان تبدیل کریں"
          onPress={() => setLang(lang === 'en' ? 'ur' : 'en')} style={styles.lang} hitSlop={8}>
          <Text style={styles.langText}>{t('language')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: space(2), minHeight: 44 },
  side: { minWidth: 80 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logo: { width: 30, height: 30 },
  brand: { fontSize: 20, fontWeight: '800', color: '#7B1E3A', letterSpacing: 0.5 },
  title: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '600', color: colors.text },
  link: { fontSize: 15, color: colors.primary, fontWeight: '600' },
  lang: { paddingHorizontal: space(3), paddingVertical: space(1.5), borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  shop: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: space(3), paddingVertical: space(1.5), borderRadius: 999, backgroundColor: '#FBEFF2', borderWidth: 1, borderColor: '#F1D3DC' },
  shopText: { fontSize: 14, color: '#7B1E3A', fontWeight: '700' },
  langText: { fontSize: 14, color: colors.primary, fontWeight: '600' },
});
