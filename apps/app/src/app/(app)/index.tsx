import AsyncStorage from '@react-native-async-storage/async-storage';
import { Redirect, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Loading } from '../../components/ui';
import { BUREAU_SIGNUP_KEY, isBureauClient, JOIN_KEY, useSession } from '../../lib/session';

// zaujyn.com/ is the public website; inside the app "/" just means "home",
// which depends on the kind of login.
export default function AppHome() {
  const { loading, bureau, profiles } = useSession();
  const [join, setJoin] = useState<string | null | undefined>(undefined);
  const [bureauSignup, setBureauSignup] = useState(false);

  useEffect(() => {
    Promise.all([AsyncStorage.getItem(JOIN_KEY), AsyncStorage.getItem(BUREAU_SIGNUP_KEY)])
      .then(([j, b]) => { setBureauSignup(b === '1'); setJoin(j); }, () => setJoin(null));
  }, []);

  if (loading || join === undefined) return <Loading />;
  if (bureau) return <Redirect href="/bureau" />;
  if (bureauSignup) return <Redirect href="/bureau-register" />;
  if (join) return <Redirect href={`/profile/new?invite=${encodeURIComponent(join)}` as Href} />;
  if (profiles.some(isBureauClient)) return <Redirect href="/me" />;
  return <Redirect href="/matches" />;
}
