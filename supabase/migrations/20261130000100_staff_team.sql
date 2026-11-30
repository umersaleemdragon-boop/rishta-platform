-- ============================================================================
-- 1007 TEAM MANAGEMENT
-- The super admin gives (or removes) staff access by the person's login email.
-- The person must have signed up first. Nobody can change their own access,
-- so there is always at least one super admin.
-- ============================================================================

create function public.admin_set_staff(p_email text, p_role public.staff_role, p_active boolean default true)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user public.app_users; v_old public.staff_members;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  if p_email is null or position('@' in p_email) = 0 then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Enter the email this person logs in with.';
  end if;
  select * into v_user from public.app_users where lower(email) = lower(trim(p_email));
  if v_user.id is null then
    raise exception 'account_not_found' using errcode = 'P0002',
      hint = 'No account uses this email. Ask the person to sign up on zaujyn.com first, then try again.';
  end if;
  if v_user.id = auth.uid() then
    raise exception 'cannot_change_self' using errcode = '42501',
      hint = 'You cannot change your own access. Ask another super admin.';
  end if;

  select * into v_old from public.staff_members where user_id = v_user.id for update;
  insert into public.staff_members (user_id, role, display_name, is_active)
  values (v_user.id, p_role, coalesce(nullif(v_user.full_name, ''), v_user.email), p_active)
  on conflict (user_id) do update set role = excluded.role, is_active = excluded.is_active;

  perform private.log_audit('staff_access_changed', 'user', v_user.id::text,
    jsonb_build_object('email', v_user.email, 'role', p_role, 'active', p_active,
                       'old_role', v_old.role, 'old_active', v_old.is_active));
  return jsonb_build_object('user_id', v_user.id, 'email', v_user.email, 'role', p_role, 'active', p_active);
end $$;

revoke execute on function public.admin_set_staff(text, public.staff_role, boolean) from public, anon;
grant execute on function public.admin_set_staff(text, public.staff_role, boolean) to authenticated;
