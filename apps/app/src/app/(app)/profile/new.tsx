import { useLocalSearchParams } from 'expo-router';
import { ProfileWizard } from '../../../components/ProfileWizard';

// /profile/new                 a member's own / family profile
// /profile/new?invite=CODE     a client joining through a bureau's link
// /profile/new?bureau=1        a bureau login adding an office client
// /profile/new?bureau=1&draft=1 the same, prefilled from a pasted WhatsApp message
export default function NewProfile() {
  const { invite, bureau, draft } = useLocalSearchParams<{ invite?: string; bureau?: string; draft?: string }>();
  return <ProfileWizard invite={invite || undefined} bureauMode={bureau === '1'} fromDraft={draft === '1'} />;
}
