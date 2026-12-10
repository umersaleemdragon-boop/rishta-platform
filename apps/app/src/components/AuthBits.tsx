import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { authErrorKey, signInWithGoogle } from '../lib/authFlows';
import { useI18n } from '../lib/i18n';
import { Ionicons } from './kit';
import { googleLoginEnabled } from '../lib/supabase';
import { colors, radius, space } from '../lib/theme';

export function GoogleButton({ onError }: { onError: (msg: string) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  if (!googleLoginEnabled) return null;
  return (
    <Pressable accessibilityRole="button" disabled={busy} style={({ pressed }) => [styles.google, pressed && { opacity: 0.85 }]}
      onPress={async () => {
        setBusy(true);
        const { error } = await signInWithGoogle();
        if (error) { setBusy(false); onError(t(authErrorKey(error))); }
      }}>
      {busy ? <ActivityIndicator color={colors.text} /> : <Ionicons name="logo-google" size={20} color="#DB4437" />}
      <Text style={styles.googleText}>{t('continueGoogle')}</Text>
    </Pressable>
  );
}

export function OrDivider() {
  const { t } = useI18n();
  if (!googleLoginEnabled) return null;
  return (
    <View style={styles.or}>
      <View style={styles.line} /><Text style={styles.orText}>{t('or')}</Text><View style={styles.line} />
    </View>
  );
}

const styles = StyleSheet.create({
  google: { minHeight: 50, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border, backgroundColor: '#fff',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space(3) },
  googleText: { fontSize: 16, fontWeight: '700', color: colors.text },
  or: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  line: { flex: 1, height: 1, backgroundColor: colors.border },
  orText: { fontSize: 13, color: colors.muted },
});
