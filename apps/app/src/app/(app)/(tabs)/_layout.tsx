import AsyncStorage from '@react-native-async-storage/async-storage';
import { Redirect, Tabs, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Icon, type IconName } from '../../../components/kit';
import { Loading } from '../../../components/ui';
import { useI18n, type TKey } from '../../../lib/i18n';
import { BUREAU_SIGNUP_KEY, isBureauClient, JOIN_KEY, useSession } from '../../../lib/session';
import { colors } from '../../../lib/theme';

const TABS: { name: string; label: TKey; icon: IconName; iconActive: IconName }[] = [
  { name: 'matches', label: 'tabMatches', icon: 'sparkles-outline', iconActive: 'sparkles' },
  { name: 'bureau-rishtas', label: 'tabBureau', icon: 'business-outline', iconActive: 'business' },
  { name: 'interests', label: 'tabInterests', icon: 'heart-outline', iconActive: 'heart' },
  { name: 'chats', label: 'tabChats', icon: 'chatbubbles-outline', iconActive: 'chatbubbles' },
  { name: 'family', label: 'tabFamily', icon: 'people-outline', iconActive: 'people' },
  { name: 'me', label: 'tabMe', icon: 'person-circle-outline', iconActive: 'person-circle' },
];

export default function TabsLayout() {
  const { t } = useI18n();
  const { bureau, profiles, loading } = useSession();
  // A new login that started as "register my bureau" or from a bureau's join link (e.g. arriving
  // here from the email confirmation link) continues that, not the members' matches.
  const [startFlow, setStartFlow] = useState<Href | null | undefined>(undefined);
  const fresh = !loading && !bureau && profiles.length === 0;
  useEffect(() => {
    if (!fresh) return;
    Promise.all([AsyncStorage.getItem(BUREAU_SIGNUP_KEY), AsyncStorage.getItem(JOIN_KEY)]).then(([b, j]) =>
      setStartFlow(b === '1' ? '/bureau-register' : j ? (`/profile/new?invite=${encodeURIComponent(j)}` as Href) : null),
    () => setStartFlow(null));
  }, [fresh]);
  // Bureau logins have their own section; a client added through a bureau only edits their details.
  if (bureau) return <Redirect href="/bureau" />;
  if (fresh && startFlow === undefined) return <Loading />;
  if (fresh && startFlow) return <Redirect href={startFlow} />;
  const clientOnly = profiles.some(isBureauClient);
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: colors.primary,
      tabBarInactiveTintColor: colors.muted,
      tabBarStyle: { backgroundColor: '#FFFFFF', borderTopColor: colors.border, height: 64, paddingBottom: 8, paddingTop: 6 },
      tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
      sceneStyle: { backgroundColor: colors.bg },
    }}>
      {TABS.map((tab) => (
        <Tabs.Screen key={tab.name} name={tab.name} options={{
          title: t(tab.label),
          href: clientOnly && tab.name !== 'me' ? null : undefined,
          tabBarIcon: ({ color, focused, size }) => <Icon name={focused ? tab.iconActive : tab.icon} color={String(color)} size={size} />,
        }} />
      ))}
    </Tabs>
  );
}
