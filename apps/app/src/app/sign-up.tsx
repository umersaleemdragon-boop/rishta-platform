import { Link } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { GoogleButton, OrDivider } from '../components/AuthBits';
import { TopBar } from '../components/TopBar';
import { Banner, Button, Card, Field, H1, P, Screen } from '../components/ui';
import { authErrorKey, EMAIL_RE, MIN_PASSWORD, signUpWithPassword } from '../lib/authFlows';
import { useI18n } from '../lib/i18n';
import { isBackendConfigured } from '../lib/supabase';
import { colors, space } from '../lib/theme';

export default function SignUp() {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    const addr = email.trim().toLowerCase();
    if (!EMAIL_RE.test(addr)) return setError(t('invalidEmail'));
    if (password.length < MIN_PASSWORD) return setError(t('passwordTooShort'));
    if (password !== confirm) return setError(t('passwordsDontMatch'));
    setError(null); setBusy(true);
    const res = await signUpWithPassword(addr, password);
    setBusy(false);
    if ('error' in res && res.error) return setError(t(authErrorKey(res.error)));
    if (res.result === 'exists') return setError(t('alreadyRegistered'));
    if (res.result === 'confirm') setSentTo(addr);
    // 'session': signed in straight away; the root layout moves to the app.
  }

  return (
    <Screen>
      <TopBar back />
      <View>
        <H1>{t('signUpTitle')}</H1>
        <P muted>{t('signUpSub')}</P>
      </View>
      {sentTo ? (
        <Banner kind="success">{t('checkEmailConfirm', { email: sentTo })}</Banner>
      ) : (
        <Card>
          <GoogleButton onError={setError} />
          <OrDivider />
          <Field label={t('emailLabel')} required value={email} onChangeText={setEmail} placeholder={t('emailPlaceholder')}
            keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" maxLength={200} testID="su-email" />
          <Field label={t('password')} required value={password} onChangeText={setPassword} secureTextEntry placeholder={t('passwordPh')}
            autoComplete="new-password" textContentType="newPassword" maxLength={128} testID="su-password" />
          <Field label={t('confirmPassword')} required value={confirm} onChangeText={setConfirm} secureTextEntry
            autoComplete="new-password" textContentType="newPassword" maxLength={128} onSubmitEditing={submit} testID="su-confirm" />
          {error && <Banner kind="error">{error}</Banner>}
          <Button title={t('signUpBtn')} onPress={submit} loading={busy} disabled={!isBackendConfigured} testID="sign-up" />
          <Text style={styles.agree}>
            {t('agreePrefix')}{' '}
            <Text style={styles.agreeLink} onPress={() => Linking.openURL('https://zaujyn.com/terms')}>{t('termsLink')}</Text>
            {' '}{t('agreeAnd')}{' '}
            <Text style={styles.agreeLink} onPress={() => Linking.openURL('https://zaujyn.com/privacy')}>{t('privacyLink')}</Text>.
          </Text>
          <P muted>{t('agreeTerms')}</P>
        </Card>
      )}
      <View style={styles.footer}>
        <Text style={styles.footerText}>{t('haveAccount')}</Text>
        <Link href="/sign-in" style={styles.footerLink}>{t('signInBtn')}</Link>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  agree: { fontSize: 13.5, color: colors.muted, textAlign: 'center', lineHeight: 20 },
  agreeLink: { color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' },
  footer: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: space(2), flexWrap: 'wrap' },
  footerText: { fontSize: 15, color: colors.muted },
  footerLink: { fontSize: 15, fontWeight: '700', color: colors.primary, textDecorationLine: 'underline', padding: space(2) },
});
