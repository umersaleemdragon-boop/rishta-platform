-- ============================================================================
-- 1009 ACCOUNT DELETION REQUEST (in-app; also required by Google Play)
-- The member's profiles are removed from the service at once (status
-- 'deleted': hidden from search, chats and staff lists) and their guardian
-- access ends. The bureau receives a request in the staff inbox to erase the
-- remaining data and the login within 30 days.
-- ============================================================================
create function public.request_account_deletion(p_reason text default null) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_count integer;
begin
  if v_uid is null then raise exception 'not_authorized' using errcode = '42501'; end if;

  perform set_config('app.trusted', 'on', true);
  update public.profiles set status = 'deleted' where owner_user_id = v_uid and status <> 'deleted';
  get diagnostics v_count = row_count;
  perform set_config('app.trusted', 'off', true);

  delete from public.profile_guardians where user_id = v_uid;
  update public.guardian_invites set revoked_at = now()
   where profile_id in (select id from public.profiles where owner_user_id = v_uid) and redeemed_at is null and revoked_at is null;

  insert into public.notifications (user_id, profile_id, type, data)
  values (null, null, 'account_deletion_requested',
          jsonb_build_object('user_id', v_uid, 'email', (select email from public.app_users where id = v_uid),
                             'phone', (select phone from public.app_users where id = v_uid),
                             'profiles', v_count, 'reason', left(coalesce(p_reason, ''), 300)));
  perform private.log_audit('account_deletion_requested', 'user', v_uid::text, jsonb_build_object('profiles', v_count));
  return v_count;
end $$;

revoke execute on function public.request_account_deletion(text) from public, anon;
grant execute on function public.request_account_deletion(text) to authenticated;
