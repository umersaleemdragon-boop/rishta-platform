import { BureauList } from '../../../components/BureauList';
import { TopBar } from '../../../components/TopBar';
import { H1, P, Screen } from '../../../components/ui';
import { useTr } from '../../../lib/i18n';

export default function BureauAll() {
  const tr = useTr();
  return (
    <Screen>
      <TopBar />
      <H1>{tr('All profiles', 'تمام پروفائل')}</H1>
      <P muted>{tr('Your clients and the live profiles of every bureau on Zaujyn.', 'آپ کے کلائنٹس اور زوجین پر تمام بیوروز کے فعال پروفائل۔')}</P>
      <BureauList scope="all" />
    </Screen>
  );
}
