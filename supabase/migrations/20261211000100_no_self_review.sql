-- Staff who also run a bureau (or own a profile) must not approve their own profiles.
-- Another staff member has to review those. Applies to profile approval/status, photos,
-- CNIC/interview verification, bureau-verified badge and WhatsApp phone checks.

create or replace function private.assert_not_own_bureau(p_profile uuid) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_profile is not null and exists (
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

-- Lets the staff panel mark (and skip) items from the viewer's own bureau.
create or replace function public.staff_own_profile_ids() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id from public.profiles p
   where private.is_staff()
     and (p.owner_user_id = (select auth.uid())
          or p.bureau_id in (select bm.bureau_id from public.bureau_members bm where bm.user_id = (select auth.uid())));
$$;
revoke all on function public.staff_own_profile_ids() from public, anon;
grant execute on function public.staff_own_profile_ids() to authenticated;

CREATE OR REPLACE FUNCTION public.admin_review_profile(p_profile uuid, p_approve boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v public.profiles;
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  perform private.assert_not_own_bureau(p_profile);
  select * into v from public.profiles where id = p_profile for update;
  if v.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v.status <> 'pending_review' then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  if p_approve then
    update public.profiles
       set status = 'active', approved_at = coalesce(approved_at, now()), approved_by = auth.uid(), review_note = null,
           verification_level = greatest(verification_level,
             case when (select phone_verified_at from public.app_users where id = v.owner_user_id) is not null
                  then 'phone'::public.verification_level else 'none'::public.verification_level end)
     where id = p_profile;
    perform private.notify_profile(p_profile, 'profile_approved');
  else
    update public.profiles set status = 'draft', review_note = p_note where id = p_profile;
    perform private.notify_profile(p_profile, 'profile_changes_requested', jsonb_build_object('note', p_note));
  end if;
  perform private.log_audit(case when p_approve then 'profile_approved' else 'profile_returned' end,
                            'profile', p_profile::text, jsonb_build_object('note', p_note));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_profile_status(p_profile uuid, p_status profile_status, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_old public.profile_status;
begin
  perform private.require_staff(array['verifier', 'matchmaker']::public.staff_role[]);
  perform private.assert_not_own_bureau(p_profile);
  select status into v_old from public.profiles where id = p_profile for update;
  if v_old is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  update public.profiles
     set status = p_status,
         approved_at = case when p_status = 'active' then coalesce(approved_at, now()) else approved_at end,
         approved_by = case when p_status = 'active' then coalesce(approved_by, auth.uid()) else approved_by end
   where id = p_profile;
  if p_status = 'suspended' then
    perform private.notify_profile(p_profile, 'profile_suspended', jsonb_build_object('reason', p_reason));
  end if;
  perform private.log_audit('profile_status_changed', 'profile', p_profile::text,
                            jsonb_build_object('from', v_old, 'to', p_status, 'reason', p_reason));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_mark_bureau_verified(p_profile uuid, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  perform private.assert_not_own_bureau(p_profile);
  update public.profiles set verification_level = 'bureau' where id = p_profile;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into public.verification_requests (profile_id, level, status, submitted_by, reviewed_by, reviewed_at, reviewer_note)
  values (p_profile, 'bureau', 'approved', auth.uid(), auth.uid(), now(), p_note);
  perform private.notify_profile(p_profile, 'verification_approved', jsonb_build_object('level', 'bureau'));
  perform private.log_audit('bureau_verified', 'profile', p_profile::text, jsonb_build_object('note', p_note));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_review_photo(p_photo uuid, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_profile uuid;
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  perform private.assert_not_own_bureau((select profile_id from public.profile_photos where id = p_photo));
  update public.profile_photos
     set status = case when p_approve then 'approved'::public.review_status else 'rejected'::public.review_status end,
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_photo
  returning profile_id into v_profile;
  if v_profile is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.notify_profile(v_profile, case when p_approve then 'photo_approved' else 'photo_rejected' end,
                                 jsonb_build_object('photo_id', p_photo));
  perform private.log_audit(case when p_approve then 'photo_approved' else 'photo_rejected' end, 'photo', p_photo::text);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_review_verification(p_request uuid, p_approve boolean, p_cnic_number text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r public.verification_requests; v_hash text;
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  perform private.assert_not_own_bureau((select profile_id from public.verification_requests where id = p_request));
  select * into r from public.verification_requests where id = p_request for update;
  if r.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  if p_approve then
    if r.level = 'cnic' then
      if p_cnic_number is null or length(regexp_replace(p_cnic_number, '[^0-9]', '', 'g')) <> 13 then
        raise exception 'invalid_input' using errcode = '22023', hint = 'CNIC must have 13 digits.';
      end if;
      v_hash := private.cnic_hash(p_cnic_number);
      if exists (select 1 from public.profile_private where cnic_hash = v_hash and profile_id <> r.profile_id) then
        raise exception 'cnic_already_registered' using errcode = 'P0001',
          hint = 'This CNIC is already linked to another profile. Check for a duplicate / fake account.';
      end if;
      perform set_config('app.trusted', 'on', true);
      update public.profile_private set cnic_hash = v_hash where profile_id = r.profile_id;
      perform set_config('app.trusted', 'off', true);
    end if;
    update public.profiles set verification_level = greatest(verification_level, r.level) where id = r.profile_id;
  end if;

  update public.verification_requests
     set status = case when p_approve then 'approved'::public.review_status else 'rejected'::public.review_status end,
         reviewed_by = auth.uid(), reviewed_at = now(), reviewer_note = p_note
   where id = p_request;
  perform private.notify_profile(r.profile_id, case when p_approve then 'verification_approved' else 'verification_rejected' end,
                                 jsonb_build_object('level', r.level, 'note', p_note));
  perform private.log_audit(case when p_approve then 'verification_approved' else 'verification_rejected' end,
                            'verification_request', p_request::text, jsonb_build_object('profile_id', r.profile_id, 'level', r.level));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_decide_phone_verification(p_request uuid, p_approve boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v public.phone_verifications;
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  perform private.assert_not_own_bureau((select profile_id from public.phone_verifications where id = p_request));
  select * into v from public.phone_verifications where id = p_request for update;
  if v.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  if p_approve then
    -- the number must still be the one on the profile
    if (select private.phone_digits(contact_phone) from public.profile_private where profile_id = v.profile_id)
       is distinct from v.phone_digits then
      raise exception 'invalid_state' using errcode = 'P0001', hint = 'The member changed their number.';
    end if;
    update public.phone_verifications
       set status = 'verified', decided_at = now(), decided_by = auth.uid(), note = p_note
     where id = p_request;
    update public.profiles set verification_level = greatest(verification_level, 'phone'::public.verification_level)
     where id = v.profile_id;
    perform private.notify_profile(v.profile_id, 'phone_verified');
  else
    update public.phone_verifications
       set status = 'rejected', decided_at = now(), decided_by = auth.uid(), note = p_note
     where id = p_request;
    perform private.notify_profile(v.profile_id, 'phone_verification_rejected', jsonb_build_object('note', p_note));
  end if;
  perform private.log_audit(case when p_approve then 'phone_verified' else 'phone_verification_rejected' end,
                            'profile', v.profile_id::text, jsonb_build_object('request', p_request, 'note', p_note));
end $function$;
