import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BureauList } from '../../../components/BureauList';
import { TopBar } from '../../../components/TopBar';
import { Button, Screen } from '../../../components/ui';
import { useTr } from '../../../lib/i18n';
import { useSession } from '../../../lib/session';
import { colors, radius, space } from '../../../lib/theme';

export default function BureauMine() {
  const tr = useTr();
  const { bureau, refresh } = useSession();
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  if (!bureau) return null;
  return (
    <Screen>
      <TopBar />
      <View style={styles.head}>
        <Text style={styles.kicker}>{bureau.code}</Text>
        <Text style={styles.title}>{bureau.name}</Text>
        <Text style={styles.sub}>
          {tr(`${bureau.profiles_total} profiles · ${bureau.profiles_active} live`, `${bureau.profiles_total} پروفائل · ${bureau.profiles_active} فعال`)}
        </Text>
      </View>
      <Button title={tr('+ Add profile', '+ پروفائل شامل کریں')} onPress={() => router.push('/bureau-add')} />
      <BureauList scope="mine" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { backgroundColor: colors.primary, borderRadius: radius.lg, padding: space(4), gap: 4 },
  kicker: { color: '#E9C766', fontSize: 12, fontWeight: '800', letterSpacing: 0.8 },
  title: { color: '#fff', fontSize: 22, fontWeight: '800' },
  sub: { color: '#C9D3E0', fontSize: 14 },
});
