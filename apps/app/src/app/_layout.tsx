import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Loading } from '../components/ui';
import { AuthProvider, useAuth } from '../lib/auth';
import { I18nProvider } from '../lib/i18n';
import { colors } from '../lib/theme';

// Signed-out visitors who open an app page (for example the home-screen icon, which opens /matches)
// go to the sign-in page, not to the first public page in the list (the shop).
export const unstable_settings = { anchor: 'sign-in' };

function RootNavigator() {
  const { session, loading } = useAuth();
  if (loading) return <Loading />;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Protected guard={!!session}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="sign-up" />
        <Stack.Screen name="verify" />
      </Stack.Protected>
      {/* reachable signed-in or not: the email link signs the person in first */}
      <Stack.Screen name="reset-password" />
      {/* a bureau's one-time client link; works signed-in or not */}
      <Stack.Screen name="join/[code]" />
      <Stack.Screen name="bureau-signup" />
      {/* a bureau's public share link: its live profiles, no login needed */}
      <Stack.Screen name="b/[code]" />
      {/* the shop: browse and order without an account */}
      <Stack.Screen name="shop" />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <AuthProvider>
          <StatusBar style="dark" />
          <RootNavigator />
        </AuthProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
