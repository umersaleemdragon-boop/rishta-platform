import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { SetPasswordForm } from '../components/SetPasswordForm';
import { TopBar } from '../components/TopBar';
import { Banner, Button, Card, H1, Screen } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { colors } from '../lib/theme';

// Opened from the "reset password" email. The link signs the person in
// (session arrives in the URL), then they choose a new password here.
export default function ResetPassword() {
  const { t } = useI18n();
  const { session, loading } = useAuth();
  const [waited, setWaited] = useState(false);
  useEffect(() => { const id = setTimeout(() => setWaited(true), 2500); return () => clearTimeout(id); }, []);

  return (
    <Screen>
      <TopBar />
      <H1>{t('newPasswordTitle')}</H1>
      {session ? (
        <Card><SetPasswordForm onDone={() => setTimeout(() => router.replace('/matches'), 1200)} /></Card>
      ) : loading || !waited ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <>
          <Banner kind="error">{t('resetLinkInvalid')}</Banner>
          <Button title={t('forgotPassword')} onPress={() => router.replace('/sign-in')} />
        </>
      )}
    </Screen>
  );
}
