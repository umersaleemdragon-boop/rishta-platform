import { useState } from 'react';
import { TopBar } from '../../../components/TopBar';
import { Banner, Button, Card, Field, H1, P, Screen } from '../../../components/ui';
import { useI18n } from '../../../lib/i18n';
import { friendlyError } from '../../../lib/profile';
import { supabase } from '../../../lib/supabase';

// In-app account deletion (also required by Google Play).
export default function DeleteAccount() {
  const { t, lang } = useI18n();
  const [reason, setReason] = useState('');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function confirm() {
    if (!sure) return setSure(true);
    setBusy(true); setError(null);
    const { error: err } = await supabase.rpc('request_account_deletion', { p_reason: reason.trim() || null });
    setBusy(false);
    if (err) return setError(friendlyError(err, lang));
    setDone(true);
    setTimeout(() => supabase.auth.signOut(), 2500);
  }

  return (
    <Screen>
      <TopBar />
      <H1>{t('delTitle')}</H1>
      {done ? <Banner kind="success">{t('delDone')}</Banner> : (
        <Card>
          <P>{t('delHelp')}</P>
          <P muted>{t('delMatchedHint')}</P>
          <Field label={t('delReason')} value={reason} onChangeText={setReason} maxLength={300} multiline />
          {sure && <Banner kind="error">{t('delSure')}</Banner>}
          {error && <Banner kind="error">{error}</Banner>}
          <Button title={t('delConfirm')} variant={sure ? 'primary' : 'secondary'} onPress={confirm} loading={busy} testID="delete-account" />
        </Card>
      )}
    </Screen>
  );
}
