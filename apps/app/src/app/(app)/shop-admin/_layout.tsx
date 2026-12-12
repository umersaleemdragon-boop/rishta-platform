import { router, Slot, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { AdminShell } from '../../../components/admin';
import { Button } from '../../../components/ui';
import { SHOP_NAV, ShopPermsContext, ShopRoleContext, type ShopPerm, type ShopRole } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors } from '../../../lib/theme';

// Shop admin: separate from the rishta staff panel. Owner = everything (costs, accounts, team),
// manager = products and orders (plus the rights the owner gives), packer = orders only,
// accountant = money pages (accounts, cash book, reports with costs).
export default function ShopAdminLayout() {
  const [role, setRole] = useState<ShopRole | null | undefined>(undefined);
  const [perms, setPerms] = useState<ShopPerm[]>([]);
  const path = usePathname();
  useEffect(() => {
    supabase.rpc('shop_my_access').then(({ data, error }) => {
      const a = data as { role: ShopRole | null; perms: ShopPerm[] } | null;
      setPerms(a?.perms ?? []);
      setRole(error ? null : (a?.role ?? null));
    });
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
  const nav = SHOP_NAV.filter((n) => !n.perm || perms.includes(n.perm));
  return (
    <ShopRoleContext.Provider value={role}>
      <ShopPermsContext.Provider value={perms}>
        <AdminShell role={role} nav={nav} root="/shop-admin" label="Shop admin" back="/shop"><Slot /></AdminShell>
      </ShopPermsContext.Provider>
    </ShopRoleContext.Provider>
  );
}
