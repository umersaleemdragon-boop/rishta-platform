import { router, Slot, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { AdminShell } from '../../../components/admin';
import { Button } from '../../../components/ui';
import { SHOP_NAV, ShopRoleContext, type ShopRole } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors } from '../../../lib/theme';

// Shop admin: separate from the rishta staff panel. Owner = everything (costs, accounts, team),
// manager = products and orders, packer = orders only.
export default function ShopAdminLayout() {
  const [role, setRole] = useState<ShopRole | null | undefined>(undefined);
  const path = usePathname();
  useEffect(() => {
    supabase.rpc('shop_my_role').then(({ data, error }) => setRole(error ? null : ((data as ShopRole | null) ?? null)));
  }, []);
  if (role === undefined) return <ActivityIndicator color={colors.primary} style={{ marginTop: 80 }} />;
  if (!role) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, backgroundColor: colors.bg }}>
        <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text }}>Shop team only</Text>
        <Button title="Go to the shop" onPress={() => router.replace('/shop')} />
      </View>
    );
  }
  // invoices, packing slips and labels print on a plain page, without the admin menus
  if (path.startsWith('/shop-admin/print')) return <ShopRoleContext.Provider value={role}><Slot /></ShopRoleContext.Provider>;
  return (
    <ShopRoleContext.Provider value={role}>
      <AdminShell role={role} nav={SHOP_NAV} root="/shop-admin" label="Shop admin" back="/shop"><Slot /></AdminShell>
    </ShopRoleContext.Provider>
  );
}
