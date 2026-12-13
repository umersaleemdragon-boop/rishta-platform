import { useEffect, useState } from 'react';
import { supabase } from './supabase';

// The signed-in staff member's permission ticks (Team page). Super admins have every area switched on.
// The database checks every action again; this only hides menu items and buttons.
export type StaffPerms = Record<string, boolean>;
let cache: { at: number; perms: StaffPerms } | null = null;

export async function loadStaffPerms(fresh = false): Promise<StaffPerms | null> {
  if (!fresh && cache && Date.now() - cache.at < 60_000) return cache.perms;
  const { data, error } = await supabase.rpc('staff_my_permissions');
  if (error || !data) return null;
  cache = { at: Date.now(), perms: (data as { perms: StaffPerms }).perms ?? {} };
  return cache.perms;
}

export function useStaffPerms(enabled = true): StaffPerms | null {
  const [perms, setPerms] = useState<StaffPerms | null>(cache?.perms ?? null);
  useEffect(() => {
    if (!enabled) return;
    let on = true;
    loadStaffPerms().then((p) => { if (on) setPerms(p); });
    return () => { on = false; };
  }, [enabled]);
  return perms;
}
