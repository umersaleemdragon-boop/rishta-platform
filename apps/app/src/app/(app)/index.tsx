import AsyncStorage from '@react-native-async-storage/async-storage';
import { Redirect, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Loading } from '../../components/ui';
import { isBureauClient, JOIN_KEY, useSession } from '../../lib/session';

// zaujyn.com/ is the public website; inside the app "/" just means "home",
// which depends on the kind of login.
export default function AppHome() {
  const { loading, bureau, profiles } = useSession();
  const [join, setJoin] = useState<string | null | undefined>(undefined);

  useEffect(() => { AsyncStorage.getItem(JOIN_KEY).then((v) => setJoin(v), () => setJoin(null)); }, []);

  if (loading || join === undefined) return <Loading />;
  if (bureau) return <Redirect href="/bureau" />;
  if (join) return <Redirect href={`/profile/new?invite=${encodeURIComponent(join)}` as Href} />;
  if (profiles.some(isBureauClient)) return <Redirect href="/me" />;
  return <Redirect href="/matches" />;
}
