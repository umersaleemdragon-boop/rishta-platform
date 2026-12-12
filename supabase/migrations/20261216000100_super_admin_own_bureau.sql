-- Super admins are fully trusted: they may review their own bureau's profiles. Other staff (verifiers etc.)
-- still can't, and the staff panel counts now leave out the items those staff can't act on, so a count of
-- "1 waiting" always matches what their list shows.

create or replace function private.is_super_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.staff_members s
                  where s.user_id = (select auth.uid()) and s.is_active and s.role = 'super_admin');
$$;
revoke all on function private.is_super_admin() from public, anon, authenticated;

create or replace function private.assert_not_own_bureau(p_profile uuid) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_profile is not null and not private.is_super_admin() and exists (
    select 1 from public.profiles p
     where p.id = p_profile
       and (p.owner_user_id = (select auth.uid())
            or exists (select 1 from public.bureau_members bm
                        where bm.bureau_id = p.bureau_id and bm.user_id = (select auth.uid())))
  ) then
    raise exception 'own_bureau_profile' using errcode = 'P0001',
      hint = 'This profile belongs to your own bureau. Another staff member must check it.';
  end if;
end $$;
revoke all on function private.assert_not_own_bureau(uuid) from public, anon, authenticated;

-- The profiles the caller may not review (empty for super admins).
create or replace function public.staff_own_profile_ids() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id from public.profiles p
   where private.is_staff() and not private.is_super_admin()
     and (p.owner_user_id = (select auth.uid())
          or p.bureau_id in (select bm.bureau_id from public.bureau_members bm where bm.user_id = (select auth.uid())));
$$;
revoke all on function public.staff_own_profile_ids() from public, anon;
grant execute on function public.staff_own_profile_ids() to authenticated;

create or replace function public.admin_dashboard_stats() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_own uuid[];
begin
  perform private.require_staff();
  v_own := coalesce((select array_agg(x) from public.staff_own_profile_ids() x), '{}');
  return jsonb_build_object(
    'profiles_pending_review',   (select count(*) from public.profiles where status = 'pending_review' and not (id = any (v_own))),
    'profiles_active',           (select count(*) from public.profiles where status = 'active'),
    'profiles_active_by_gender', (select coalesce(jsonb_object_agg(gender, n), '{}') from
                                   (select gender, count(*) n from public.profiles where status = 'active' group by gender) g),
    'offline_clients',           (select count(*) from public.profiles where source = 'bureau_offline' and status <> 'deleted'),
    'offline_without_consent',   (select count(*) from public.profiles where source = 'bureau_offline' and not listing_consent and status <> 'deleted'),
    'verifications_pending',     (select count(*) from public.verification_requests where status = 'pending' and not (profile_id = any (v_own))),
    'photos_pending',            (select count(*) from public.profile_photos where status = 'pending' and not (profile_id = any (v_own))),
    'payments_pending',          (select count(*) from public.payments where status = 'pending'),
    'reports_open',              (select count(*) from public.reports where status in ('open', 'reviewing')),
    'active_subscriptions',      (select coalesce(jsonb_object_agg(plan_id, n), '{}') from
                                   (select plan_id, count(distinct profile_id) n from public.subscriptions
                                     where cancelled_at is null and now() between starts_at and ends_at group by plan_id) s),
    'revenue_this_month_pkr',    (select coalesce(sum(amount_pkr), 0) from public.payments
                                   where status = 'approved' and reviewed_at >= date_trunc('month', now())),
    'new_profiles_7d',           (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'meetings_upcoming',         (select count(*) from public.meetings where status = 'scheduled' and scheduled_for > now()),
    'rishtas_confirmed_total',   (select count(*) from public.conversations where stage in ('rishta_confirmed', 'engaged', 'married'))
  );
end $$;
