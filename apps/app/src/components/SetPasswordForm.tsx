import { useState } from 'react';
import { authErrorKey, MIN_PASSWORD } from '../lib/authFlows';
import { useI18n } from '../lib/i18n';
import { supabase } from '../lib/supabase';
import { Banner, Button, Field } from './ui';

// Used by "reset password" (after the email link) and "Me → set / change password".
export function SetPasswordForm({ onDone }: { onDone?: () => void }) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    if (password.length < MIN_PASSWORD) return setError(t('passwordTooShort'));
    if (password !== confirm) return setError(t('passwordsDontMatch'));
    setBusy(true); setError(null);
    const { error: err } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (err) return setError(t(authErrorKey(err)));
    setDone(true); setPassword(''); setConfirm('');
    onDone?.();
  }

  return (
    <>
      <Field label={t('newPassword')} required value={password} onChangeText={setPassword} secureTextEntry placeholder={t('passwordPh')}
        autoComplete="new-password" textContentType="newPassword" maxLength={128} />
      <Field label={t('confirmPassword')} required value={confirm} onChangeText={setConfirm} secureTextEntry
        autoComplete="new-password" textContentType="newPassword" maxLength={128} onSubmitEditing={save} />
      {error && <Banner kind="error">{error}</Banner>}
      {done && <Banner kind="success">{t('passwordSaved')}</Banner>}
      <Button title={t('savePassword')} onPress={save} loading={busy} />
    </>
  );
}
