import { SetPasswordForm } from '../../../components/SetPasswordForm';
import { TopBar } from '../../../components/TopBar';
import { Card, H1, P, Screen } from '../../../components/ui';
import { useI18n } from '../../../lib/i18n';

export default function AccountPassword() {
  const { t } = useI18n();
  return (
    <Screen>
      <TopBar back />
      <H1>{t('setPassword')}</H1>
      <P muted>{t('setPasswordHelp')}</P>
      <Card><SetPasswordForm /></Card>
    </Screen>
  );
}
