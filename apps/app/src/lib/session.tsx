import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from './auth';
import { supabase } from './supabase';

// Everything the member app needs to know about "who am I acting as".
export type MyProfile = {
  id: string; public_code: string; first_name: string; status: string; gender: 'male' | 'female';
  completeness: number; managed_by: string; review_note: string | null; verification_level: string;
  show_number_to_premium: boolean; source: 'self_registered' | 'bureau_offline'; bureau_id: string | null; manager_relation: string | null;
};
export type Bureau = {
  id: string; code: string; name: string; city: string | null; phone: string | null; whatsapp: string | null; address: string | null;
  is_platform: boolean; share_numbers_with_bureaus: boolean; role: 'owner' | 'staff';
  status: 'pending' | 'active' | 'rejected' | 'suspended'; profiles_total: number; profiles_active: number;
};
export type Guarded = { profile_id: string; public_code: string; first_name: string; relation: string; status: string };
export type Entitlements = {
  tier: 'free' | 'basic' | 'standard' | 'premium'; plan_ends_at: string | null; daily_interest_limit: number; interests_sent_24h: number;
  can_browse_full_profiles: boolean; can_send_interest: boolean; can_unlock_contacts: boolean;
  member_code: string; can_see_display_photos: boolean; can_view_numbers_directly: boolean; cnic_verified: boolean;
  has_bureau_service: boolean; bureau_service_ends_at: string | null;
};

type Session = {
  loading: boolean;
  fullName: string | null;
  profiles: MyProfile[];
  guarded: Guarded[];
  active: MyProfile | null;
  setActiveId: (id: string) => void;
  entitlements: Entitlements | null;
  staffRole: string | null;
  bureau: Bureau | null;
  refresh: () => Promise<void>;
};

const Ctx = createContext<Session | null>(null);
const KEY = 'zaujyn.activeProfile';

export function SessionProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const uid = session?.user.id;
  const [loading, setLoading] = useState(true);
  const [fullName, setFullName] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<MyProfile[]>([]);
  const [guarded, setGuarded] = useState<Guarded[]>([]);
  const [activeId, setActiveIdState] = useState<string | null>(null);
  const [entitlements, setEntitlements] = useState<Entitlements | null>(null);
  const [staffRole, setStaffRole] = useState<string | null>(null);
  const [bureau, setBureau] = useState<Bureau | null>(null);

  const refresh = useCallback(async () => {
    if (!uid) return;
    const [me, mine, g, staff, saved, bu] = await Promise.all([
      supabase.from('app_users').select('full_name').eq('id', uid).maybeSingle(),
      supabase.from('profiles')
        .select('id,public_code,first_name,status,gender,completeness,managed_by,review_note,verification_level,show_number_to_premium,source,bureau_id,manager_relation')
        .eq('owner_user_id', uid).neq('status', 'deleted').order('created_at'),
      supabase.rpc('list_my_guarded_profiles'),
      supabase.from('staff_members').select('role,is_active').eq('user_id', uid).maybeSingle(),
      AsyncStorage.getItem(KEY).catch(() => null),
      supabase.rpc('bureau_me'),
    ]);
    // On a network problem keep what we had (never treat it as "no profiles") and try again shortly.
    if (mine.error || g.error || bu.error) {
      setTimeout(() => { refreshRef.current?.(); }, 4000);
      return;
    }
    const list = (mine.data ?? []) as MyProfile[];
    setFullName(me.data?.full_name ?? null);
    setProfiles(list);
    setGuarded((g.data ?? []) as Guarded[]);
    setStaffRole(staff.data?.is_active ? staff.data.role : null);
    setBureau((bu.data as Bureau | null) ?? null);
    setActiveIdState((cur) => {
      const want = cur ?? saved;
      return list.some((p) => p.id === want) ? want : list[0]?.id ?? null;
    });
    setLoading(false);
  }, [uid]);

  const refreshRef = useRef<(() => Promise<void>) | null>(null);
  refreshRef.current = refresh;
  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (!activeId) { setEntitlements(null); return; }
    supabase.rpc('my_entitlements', { p_profile: activeId })
      .then(({ data }) => setEntitlements((data as Entitlements) ?? null));
  }, [activeId, profiles]);

  const setActiveId = useCallback((id: string) => {
    setActiveIdState(id);
    AsyncStorage.setItem(KEY, id).catch(() => {});
  }, []);

  const value = useMemo<Session>(() => ({
    loading, fullName, profiles, guarded, entitlements, staffRole, bureau, refresh, setActiveId,
    active: profiles.find((p) => p.id === activeId) ?? null,
  }), [loading, fullName, profiles, guarded, entitlements, staffRole, bureau, refresh, setActiveId, activeId]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be used inside SessionProvider');
  return v;
}

// Can this profile browse at all? (submitted for review or live)
export const canBrowse = (p: MyProfile | null) => !!p && p.source !== 'bureau_offline' && ['active', 'pending_review', 'paused'].includes(p.status);
// A profile created through a bureau's link: the bureau manages it, the client only edits details.
export const isBureauClient = (p: MyProfile | null) => !!p && p.source === 'bureau_offline';
export const JOIN_KEY = 'zaujyn.joinCode';
// Set by zaujyn.com/bureau-signup so the bureau form opens right after sign-up.
export const BUREAU_SIGNUP_KEY = 'zaujyn.bureauSignup';
