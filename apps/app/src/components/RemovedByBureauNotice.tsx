import { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth';
import { useTr } from '../lib/i18n';
import { supabase } from '../lib/supabase';
import { Banner } from './ui';

type Data = { bureau_name?: string; bureau_phone?: string | null; first_name?: string };

// Shown to a client whose bureau deleted the profile they made, so the empty screen is not a mystery.
export function RemovedByBureauNotice() {
  const { session } = useAuth();
  const tr = useTr();
  const [d, setD] = useState<Data | null>(null);
  const uid = session?.user.id;

  useEffect(() => {
    if (!uid) return;
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    supabase.from('notifications').select('data').eq('user_id', uid).eq('type', 'profile_removed_by_bureau')
      .gte('created_at', since).order('created_at', { ascending: false }).limit(1)
      .then(({ data }) => setD(data?.[0] ? ((data[0] as { data: Data }).data ?? {}) : null), () => setD(null));
  }, [uid]);

  if (!d) return null;
  const bureau = d.bureau_name || tr('your bureau', 'آپ کے بیورو');
  const phone = d.bureau_phone ? ` (${d.bureau_phone})` : '';
  return (
    <Banner kind="error">{tr(
      `${bureau} removed the rishta profile${d.first_name ? ` of ${d.first_name}` : ''}. If you think this is a mistake, please contact ${bureau}${phone}.`,
      `${bureau} نے${d.first_name ? ` ${d.first_name} کا` : ''} رشتہ پروفائل ہٹا دیا ہے۔ اگر یہ غلطی ہے تو براہِ کرم ${bureau}${phone} سے رابطہ کریں۔`)}</Banner>
  );
}
