-- Verification centre: one place that shows a profile's three checks (mobile, CNIC, bureau
-- interview) and lets a member, or the bureau that manages a client, ask for the bureau
-- interview. Zaujyn's verifiers approve it in the admin panel (admin_review_verification
-- already raises the profile to 'bureau' when a bureau-level request is approved).

alter table public.verification_requests
  add column if not exists interview_mode text check (interview_mode in ('in_person', 'video', 'phone')),
  add column if not exists contact_phone text check (char_length(contact_phone) <= 20),
  add column if not exists request_note text check (char_length(request_note) <= 300);

create or replace function public.request_bureau_verification(p_profile uuid, p_mode text, p_phone text, p_note text default null)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_level public.verification_level; v_status public.profile_status;
        v_digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
begin
  perform private.require_manage(p_profile);
  select verification_level, status into v_level, v_status from public.profiles where id = p_profile;
  if v_status is null or v_status in ('deleted', 'suspended') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_level = 'bureau' then raise exception 'already_verified' using errcode = 'P0001'; end if;
  if p_mode not in ('in_person', 'video', 'phone') or length(v_digits) not between 10 and 15 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  begin
    insert into public.verification_requests (profile_id, level, interview_mode, contact_phone, request_note, submitted_by)
    values (p_profile, 'bureau', p_mode, left(trim(p_phone), 20), nullif(left(trim(coalesce(p_note, '')), 300), ''), auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'already_requested' using errcode = 'P0001';
  end;
  insert into public.notifications (user_id, profile_id, type, data)
  values (null, p_profile, 'verification_submitted', jsonb_build_object('request_id', v_id, 'level', 'bureau'));
  perform private.log_audit('bureau_verification_requested', 'profile', p_profile::text, jsonb_build_object('mode', p_mode));
  return v_id;
end $$;

-- Cancel your own pending bureau-interview request.
create or replace function public.cancel_bureau_verification(p_profile uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.require_manage(p_profile);
  update public.verification_requests set status = 'rejected', reviewer_note = 'cancelled', reviewed_at = now()
   where profile_id = p_profile and level = 'bureau' and status = 'pending';
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $$;

-- Everything the verification card shows, for anyone who may see this profile as its own.
create or replace function public.verification_status(p_profile uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_level public.verification_level; ph record; cn record; bu record;
begin
  if not private.can_view_own_profile(p_profile) then raise exception 'not_authorized' using errcode = '42501'; end if;
  select verification_level into v_level from public.profiles where id = p_profile;
  if v_level is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select status, note into ph from public.phone_verifications where profile_id = p_profile order by created_at desc limit 1;
  select status::text as status, reviewer_note as note, created_at into cn from public.verification_requests
   where profile_id = p_profile and level = 'cnic' order by created_at desc limit 1;
  select status::text as status, reviewer_note as note, interview_mode as mode, created_at into bu from public.verification_requests
   where profile_id = p_profile and level = 'bureau' order by created_at desc limit 1;
  return jsonb_build_object(
    'level', v_level,
    'phone', case when ph.status is null then null else jsonb_build_object('status', ph.status, 'note', ph.note) end,
    'cnic', case when cn.status is null then null else jsonb_build_object('status', cn.status, 'note', cn.note, 'at', cn.created_at) end,
    'bureau', case when bu.status is null then null else jsonb_build_object('status', bu.status, 'note', bu.note, 'mode', bu.mode, 'at', bu.created_at) end);
end $$;

revoke all on function public.request_bureau_verification(uuid, text, text, text) from public, anon;
revoke all on function public.cancel_bureau_verification(uuid) from public, anon;
revoke all on function public.verification_status(uuid) from public, anon;
grant execute on function public.request_bureau_verification(uuid, text, text, text) to authenticated, service_role;
grant execute on function public.cancel_bureau_verification(uuid) to authenticated, service_role;
grant execute on function public.verification_status(uuid) to authenticated, service_role;
