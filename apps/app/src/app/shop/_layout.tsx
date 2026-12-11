import { Stack } from 'expo-router';
import { S } from '../../components/shop';

// The shop works without an account: browse, add to cart and order with cash on delivery.
export default function ShopLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: S.page } }} />;
}
