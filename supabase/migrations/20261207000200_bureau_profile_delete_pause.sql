-- Bureau logins (owner and team) can pause, un-pause and delete the profiles of their own bureau.
-- Delete is a soft delete (status 'deleted'): the profile disappears everywhere, and Zaujyn admin
-- can restore it with admin_set_profile_status. A client who made the profile with their own
-- login is told the bureau removed it.

create or replace function public.bureau_set_profile_status(p_profile uuid, p_action text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_my uuid := private.require_bureau();
  v public.profiles;
  v_b public.bureaus;
  v_new public.profile_status;
begin
  select * into v from public.profiles where id = p_profile for update;
  if v.id is null or v.source <> 'bureau_offline' or v.bureau_id is distinct from v_my or v.status = 'deleted' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_action = 'delete' then
    v_new := 'deleted';
  elsif p_action = 'pause' then
    if v.status <> 'active' then raise exception 'invalid_status_change' using errcode = '42501'; end if;
    v_new := 'paused';
  elsif p_action = 'unpause' then
    if v.status <> 'paused' or v.approved_at is null then raise exception 'invalid_status_change' using errcode = '42501'; end if;
    v_new := 'active';
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  perform set_config('app.trusted', 'on', true);
  update public.profiles set status = v_new where id = p_profile;
  perform set_config('app.trusted', 'off', true);

  -- tell a client who has their own login (not the person doing it)
  if p_action = 'delete' and v.owner_user_id is not null and v.owner_user_id <> auth.uid() then
    select * into v_b from public.bureaus where id = v_my;
    insert into public.notifications (user_id, profile_id, type, data)
    values (v.owner_user_id, p_profile, 'profile_removed_by_bureau',
            jsonb_build_object('bureau_name', v_b.name, 'bureau_phone', coalesce(v_b.whatsapp, v_b.phone), 'first_name', v.first_name));
  end if;
  perform private.log_audit('bureau_profile_' || p_action, 'profile', p_profile::text,
                            jsonb_build_object('bureau_id', v_my, 'from', v.status, 'to', v_new));
end $$;

revoke all on function public.bureau_set_profile_status(uuid, text) from public, anon;
grant execute on function public.bureau_set_profile_status(uuid, text) to authenticated, service_role;
