import { Redirect } from 'expo-router';

// zaujyn.com/ is the public website; inside the app "/" just means "home".
export default function AppHome() {
  return <Redirect href="/matches" />;
}
