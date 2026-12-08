import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { PhotoManager } from '../../../../components/PhotoManager';
import { TopBar } from '../../../../components/TopBar';
import { Banner, H1, P, Screen } from '../../../../components/ui';
import { useI18n } from '../../../../lib/i18n';
import { supabase } from '../../../../lib/supabase';

export default function MyPhotos() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useI18n();
  const [info, setInfo] = useState<{ gender: string; source: string } | null>(null);

  useEffect(() => {
    supabase.from('profiles').select('gender,source').eq('id', id).maybeSingle()
      .then(({ data }) => setInfo((data as { gender: string; source: string } | null) ?? { gender: '', source: '' }));
  }, [id]);

  return (
    <Screen>
      <TopBar back />
      <H1>{t('myPhotos')}</H1>
      <P muted>{t('photosHelp')}</P>
      <Banner>{t('displayPicHelp')}</Banner>
      {info && <PhotoManager profileId={id} gender={info.gender} publicConsent={info.source === 'bureau_offline'} />}
    </Screen>
  );
}
