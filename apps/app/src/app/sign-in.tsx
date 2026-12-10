import { Link, router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GoogleButton, OrDivider } from '../components/AuthBits';
import { Segmented } from '../components/kit';
import { TopBar } from '../components/TopBar';
import { Banner, Button, Card, Field, H1, P, Screen } from '../components/ui';
import { authErrorKey, EMAIL_RE, sendPasswordReset, signInWithPassword } from '../lib/authFlows';
import { useI18n } from '../lib/i18n';
import { normalizePkMobile, otpErrorKey } from '../lib/phone';
import { emailRedirectTo, isBackendConfigured, otpChannels, phoneLoginReady, supabase, type OtpChannel } from '../lib/supabase';
import { colors, space } from '../lib/theme';

type EmailMode = 'password' | 'code' | 'forgot';

export default function SignIn() {
  const { t } = useI18n();
  const [tab, setTab] = useState<'email' | 'phone'>('email');
  const [mode, setMode] = useState<EmailMode>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const channels: OtpChannel[] = otpChannels.length ? otpChannels : ['sms'];

  const addr = email.trim().toLowerCase();
  const switchMode = (m: EmailMode) => { setMode(m); setError(null); setInfo(null); };

  async function passwordSignIn() {
    if (busy) return;
    if (!EMAIL_RE.test(addr)) return setError(t('invalidEmail'));
    if (!password) return setError(t('passwordTooShort'));
    setError(null); setBusy('password');
    const { error: err } = await signInWithPassword(addr, password);
    setBusy(null);
    if (err) return setError(t(authErrorKey(err)));
    router.replace('/');
  }

  async function sendCode() {
    if (!EMAIL_RE.test(addr)) return setError(t('invalidEmail'));
    setError(null); setBusy('code');
    const { error: err } = await supabase.auth.signInWithOtp({ email: addr, options: { shouldCreateUser: true, emailRedirectTo } });
    setBusy(null);
    if (err) return setError(t(otpErrorKey(err)));
    router.push({ pathname: '/verify', params: { email: addr } });
  }

  async function sendReset() {
    if (!EMAIL_RE.test(addr)) return setError(t('invalidEmail'));
    setError(null); setBusy('reset');
    const { error: err } = await sendPasswordReset(addr);
    setBusy(null);
    if (err) return setError(t(otpErrorKey(err)));
    setInfo(t('resetSent', { email: addr }));
  }

  async function sendPhone(channel: OtpChannel) {
    const e164 = normalizePkMobile(phone);
    if (!e164) return setError(t('invalidPhone'));
    setError(null); setBusy(channel);
    const { error: err } = await supabase.auth.signInWithOtp({ phone: e164, options: { channel } });
    setBusy(null);
    if (err) return setError(t(otpErrorKey(err)));
    router.push({ pathname: '/verify', params: { phone: e164, channel } });
  }

  return (
    <Screen>
      <TopBar />
      <View>
        <H1>{mode === 'forgot' ? t('forgotTitle') : t('signInBtn')}</H1>
        <P muted>{t('tagline')}</P>
      </View>
      {!isBackendConfigured && <Banner kind="error">{t('backendMissing')}</Banner>}

      <Card>
        {mode !== 'forgot' && (
          <Segmented value={tab} onChange={(v) => { setTab(v); setError(null); setInfo(null); }}
            options={[{ value: 'email', label: t('tabEmail') }, { value: 'phone', label: t('tabMobile') }]} />
        )}

        {tab === 'email' ? (
          <>
            <Field label={t('emailLabel')} required value={email} onChangeText={setEmail} placeholder={t('emailPlaceholder')}
              keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email"
              textContentType="emailAddress" maxLength={200} testID="email-input"
              help={mode === 'code' ? t('emailHelp') : mode === 'forgot' ? t('forgotHelp') : undefined} />

            {mode === 'password' && (
              <>
                <Field label={t('password')} required value={password} onChangeText={setPassword} secureTextEntry
                  autoComplete="current-password" textContentType="password" maxLength={128} onSubmitEditing={passwordSignIn} testID="password-input" />
                {error && <Banner kind="error">{error}</Banner>}
                <Button title={t('signInBtn')} onPress={passwordSignIn} loading={busy === 'password'} disabled={!isBackendConfigured} testID="sign-in" />
                <View style={styles.links}>
                  <Button title={t('forgotPassword')} variant="ghost" onPress={() => switchMode('forgot')} />
                  <Button title={t('useCodeInstead')} variant="ghost" onPress={() => switchMode('code')} />
                </View>
              </>
            )}
            {mode === 'code' && (
              <>
                {error && <Banner kind="error">{error}</Banner>}
                <Button title={t('sendEmailCode')} onPress={sendCode} loading={busy === 'code'} disabled={!isBackendConfigured} testID="send-email" />
                <Button title={t('usePasswordInstead')} variant="ghost" onPress={() => switchMode('password')} />
              </>
            )}
            {mode === 'forgot' && (
              <>
                {error && <Banner kind="error">{error}</Banner>}
                {info && <Banner kind="success">{info}</Banner>}
                <Button title={t('sendResetLink')} onPress={sendReset} loading={busy === 'reset'} disabled={!!info} />
                <Button title={t('back')} variant="ghost" onPress={() => switchMode('password')} />
              </>
            )}
          </>
        ) : (
          <>
            <Field label={t('phoneLabel')} required value={phone} onChangeText={setPhone} placeholder={t('phonePlaceholder')}
              keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={16}
              help={phoneLoginReady ? t('signInHelp') : undefined} editable={phoneLoginReady} testID="phone-input" />
            {!phoneLoginReady && <Banner>{t('phoneSoon')}</Banner>}
            {error && <Banner kind="error">{error}</Banner>}
            {channels.map((c, i) => (
              <Button key={c} variant={i === 0 ? 'primary' : 'ghost'}
                title={c === 'whatsapp' ? t('sendWhatsApp') : i === 0 ? t('sendCode') : t('sendSmsInstead')}
                onPress={() => sendPhone(c)} loading={busy === c} disabled={!phoneLoginReady || (busy !== null && busy !== c)} />
            ))}
          </>
        )}

        {mode !== 'forgot' && (
          <>
            <OrDivider />
            <GoogleButton onError={setError} />
          </>
        )}
      </Card>

      {mode !== 'forgot' && (
        <View style={styles.footer}>
          <Text style={styles.footerText}>{t('noAccount')}</Text>
          <Link href="/sign-up" style={styles.footerLink}>{t('createAccount')}</Link>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space(2) },
  footer: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: space(2), flexWrap: 'wrap' },
  footerText: { fontSize: 15, color: colors.muted },
  footerLink: { fontSize: 15, fontWeight: '700', color: colors.primary, textDecorationLine: 'underline', padding: space(2) },
});
