import { Redirect, Tabs } from 'expo-router';
import { Icon, type IconName } from '../../../components/kit';
import { Loading } from '../../../components/ui';
import { useTr } from '../../../lib/i18n';
import { useSession } from '../../../lib/session';
import { colors } from '../../../lib/theme';

// The bureau login's own section: its clients, other bureaus, inbox and settings.
const TABS: { name: string; en: string; ur: string; icon: IconName; iconActive: IconName }[] = [
  { name: 'index', en: 'My profiles', ur: 'میرے پروفائل', icon: 'folder-outline', iconActive: 'folder' },
  { name: 'bureaus', en: 'Bureaus', ur: 'بیورو', icon: 'business-outline', iconActive: 'business' },
  { name: 'all', en: 'All profiles', ur: 'تمام پروفائل', icon: 'people-outline', iconActive: 'people' },
  { name: 'inbox', en: 'Inbox', ur: 'ان باکس', icon: 'chatbubbles-outline', iconActive: 'chatbubbles' },
  { name: 'settings', en: 'Settings', ur: 'سیٹنگز', icon: 'settings-outline', iconActive: 'settings' },
];

export default function BureauLayout() {
  const tr = useTr();
  const { bureau, loading } = useSession();
  if (loading) return <Loading />;
  if (!bureau) return <Redirect href="/matches" />;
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
          title: tr(tab.en, tab.ur),
          tabBarIcon: ({ color, focused, size }) => <Icon name={focused ? tab.iconActive : tab.icon} color={String(color)} size={size} />,
        }} />
      ))}
    </Tabs>
  );
}
