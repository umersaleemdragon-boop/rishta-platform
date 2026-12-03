import { useLocalSearchParams } from 'expo-router';
import { ProfileWizard } from '../../../components/ProfileWizard';

// /profile/new                 a member's own / family profile
// /profile/new?invite=CODE     a client joining through a bureau's link
// /profile/new?bureau=1        a bureau login adding an office client
export default function NewProfile() {
  const { invite, bureau } = useLocalSearchParams<{ invite?: string; bureau?: string }>();
  return <ProfileWizard invite={invite || undefined} bureauMode={bureau === '1'} />;
}
