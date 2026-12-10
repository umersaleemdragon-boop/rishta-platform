-- Security fixes from the December review.
--  * Photos: viewers must be approved, opposite gender and in a live bureau; partner bureaus
--    can't see self-registered members' pictures outside a chat; staff photo access limited.
--  * Profile detail / search: suspended, deleted or draft profiles and pending bureaus can't
--    view; pending profiles see one page of matches; paging capped (no bulk copying).
--  * Bureau team: only a fresh login can be added (not a member, family login or staff).
--  * Other bureaus can no longer read a bureau's share code; owner CNIC only for verifiers.
--  * Photo consent (photos_public) records who switched it and when.
--  * Small "<photo>.t.jpg" copies can only be written before the photo is saved.
--  * Guardian codes: 10 wrong tries a day. Reports: 10 a day, one per person a day.
--  * Contact reveal: verifiers and matchmakers only (not accountants).
--  * Payments: the receipt file must really exist.
--  * Public share page: profiles are identified by their public code, not their internal id.

create table if not exists private.failed_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  kind text not null,
  at timestamptz not null default now()
);
create index if not exists failed_attempts_user_kind_at on private.failed_attempts (user_id, kind, at);

CREATE OR REPLACE FUNCTION public.get_photo_paths(p_owner uuid, p_viewer uuid DEFAULT NULL::uuid)
 RETURNS TABLE(photo_id uuid, storage_path text, is_primary boolean, sort_order smallint, status review_status)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  if p_viewer is null then
    if not (private.can_read_as(p_owner) or private.can_edit_profile(p_owner)
            or private.has_staff_role(array['verifier', 'matchmaker']::public.staff_role[])) then
      raise exception 'not_authorized' using errcode = '42501';
    end if;
    return query select id, storage_path, is_primary, sort_order, status
                   from public.profile_photos where profile_id = p_owner and status <> 'rejected'
                  order by is_display desc, is_primary desc, sort_order;
    return;
  end if;
  if not private.can_read_as(p_viewer) then raise exception 'not_authorized' using errcode = '42501'; end if;
  -- the viewer must be an approved (or paused) profile of the opposite gender, in a live bureau
  if not exists (select 1 from public.profiles v join public.profiles o on o.id = p_owner
                  where v.id = p_viewer and v.status in ('active', 'paused') and v.gender <> o.gender)
     or not private.bureau_is_live(p_viewer) then
    raise exception 'photo_access_required' using errcode = '42501';
  end if;
  -- partner bureaus never see self-registered members' pictures unless already in a chat
  if private.is_partner_bureau_profile(p_viewer)
     and exists (select 1 from public.profiles where id = p_owner and source = 'self_registered')
     and not exists (select 1 from public.conversations
                      where profile_a = least(p_owner, p_viewer) and profile_b = greatest(p_owner, p_viewer)) then
    raise exception 'photo_access_required' using errcode = '42501';
  end if;
  -- free members never see pictures (display or real)
  if not private.is_paid_or_bureau(p_viewer) then
    raise exception 'upgrade_required' using errcode = 'P0001', hint = 'standard';
  end if;
  if private.has_photo_access(p_owner, p_viewer) then
    return query select id, storage_path, is_primary, sort_order, status
                   from public.profile_photos where profile_id = p_owner and status = 'approved'
                  order by is_display desc, is_primary desc, sort_order;
    return;
  end if;
  -- paid members see only the display picture without asking
  if private.is_blocked_between(p_owner, p_viewer) or not exists (
       select 1 from public.profiles where id = p_owner and status = 'active' and listing_consent) then
    raise exception 'photo_access_required' using errcode = '42501';
  end if;
  return query select id, storage_path, is_primary, sort_order, status
                 from public.profile_photos where profile_id = p_owner and status = 'approved' and is_display;
end $function$;

CREATE OR REPLACE FUNCTION public.get_profile_detail(p_viewer uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_me   public.profiles;
  v_t    public.profiles;
  v_mp   public.partner_preferences;
  v_tp   public.partner_preferences;
  v_conv public.conversations;
  v_interest public.interests;
  v_has_link boolean;
  v_suggested boolean;
begin
  if not private.can_read_as(p_viewer) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  select * into v_me from public.profiles where id = p_viewer;
  if v_me.status in ('draft', 'suspended', 'deleted') then
    raise exception 'profile_not_active' using errcode = 'P0001';
  end if;
  if not private.bureau_is_live(p_viewer) then
    raise exception 'bureau_pending' using errcode = 'P0001';
  end if;
  select * into v_t  from public.profiles where id = p_target;
  if v_t.id is null or v_t.gender = v_me.gender or private.is_blocked_between(p_viewer, p_target) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select * into v_conv from public.conversations
   where profile_a = least(p_viewer, p_target) and profile_b = greatest(p_viewer, p_target);
  select * into v_interest from public.interests
   where (sender_profile_id = p_viewer and receiver_profile_id = p_target)
      or (sender_profile_id = p_target and receiver_profile_id = p_viewer)
   order by created_at desc limit 1;
  v_suggested := exists (select 1 from public.bureau_suggestions
                          where profile_id = p_viewer and suggested_profile_id = p_target);
  v_has_link := v_conv.id is not null or v_interest.id is not null or v_suggested;

  -- partner bureaus never see self-registered members
  if v_t.source = 'self_registered' and private.is_partner_bureau_profile(p_viewer) and v_conv.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not ((v_t.status = 'active' and v_t.listing_consent and private.bureau_is_live(p_target)) or v_conv.id is not null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select * into v_mp from public.partner_preferences where profile_id = p_viewer;
  select * into v_tp from public.partner_preferences where profile_id = p_target;

  return jsonb_build_object(
    'profile_id', v_t.id, 'public_code', v_t.public_code, 'first_name', v_t.first_name,
    'managed_by', v_t.managed_by, 'is_bureau_client', v_t.source = 'bureau_offline',
    'manager_relation', v_t.manager_relation,
    'bureau', (select jsonb_build_object('name', b.name, 'city', b.city, 'code', b.code, 'is_platform', b.is_platform)
                 from public.bureaus b where b.id = v_t.bureau_id),
    'age', private.age_years(v_t.date_of_birth), 'gender', v_t.gender,
    'marital_status', v_t.marital_status, 'children_count', v_t.children_count,
    'height_cm', v_t.height_cm, 'religion', v_t.religion, 'sect', v_t.sect, 'caste', v_t.caste,
    'mother_tongue', v_t.mother_tongue, 'city', v_t.city, 'country', v_t.country,
    'willing_to_relocate', v_t.willing_to_relocate,
    'education_level', v_t.education_level, 'degree_title', v_t.degree_title, 'institution', v_t.institution,
    'profession', v_t.profession, 'income_band', private.income_band(v_t.monthly_income_pkr),
    'religiosity', v_t.religiosity, 'is_hafiz', v_t.is_hafiz, 'smokes', v_t.smokes, 'about', v_t.about,
    'family', jsonb_build_object(
       'father_occupation', v_t.father_occupation, 'mother_occupation', v_t.mother_occupation,
       'brothers_count', v_t.brothers_count, 'sisters_count', v_t.sisters_count,
       'married_siblings', v_t.married_siblings, 'family_type', v_t.family_type,
       'house_ownership', v_t.house_ownership, 'house_size', v_t.house_size,
       'socioeconomic_class', v_t.socioeconomic_class, 'about', v_t.family_about),
    'looking_for', jsonb_build_object(
       'age_min', v_tp.age_min, 'age_max', v_tp.age_max, 'education_min', v_tp.education_min,
       'cities', v_tp.cities, 'sects', v_tp.sects, 'notes', v_tp.notes),
    'verification_level', v_t.verification_level,
    'is_premium', private.profile_tier(v_t.id) = 'premium',
    'has_display_photo', exists (select 1 from public.profile_photos where profile_id = v_t.id and status = 'approved' and is_display),
    'number_for_premium', v_t.source = 'self_registered' and v_t.show_number_to_premium,
    'has_photos', exists (select 1 from public.profile_photos where profile_id = v_t.id and status = 'approved'),
    'match_score', private.mutual_score(v_me, v_mp, v_t, v_tp),
    'relationship', jsonb_build_object(
       'interest_id', v_interest.id, 'interest_status', v_interest.status,
       'interest_sent_by_me', v_interest.sender_profile_id = p_viewer,
       'conversation_id', v_conv.id, 'stage', v_conv.stage,
       'bureau_suggested', v_suggested,
       'photo_access', (select status from public.photo_access
                         where owner_profile_id = p_target and viewer_profile_id = p_viewer
                         order by requested_at desc limit 1),
       'contact_access', (select status from public.contact_shares
                           where owner_profile_id = p_target and viewer_profile_id = p_viewer
                           order by requested_at desc limit 1))
  );
end $function$;

CREATE OR REPLACE FUNCTION public.search_profiles(p_viewer uuid, p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS TABLE(profile_id uuid, public_code text, first_name text, age integer, height_cm smallint, city text, country text, marital_status marital_status, education_level education_level, degree_title text, profession text, sect text, caste text, mother_tongue text, socioeconomic_class socioeconomic_class, religiosity religiosity, verification_level verification_level, match_score integer, is_premium boolean, is_featured boolean, has_photos boolean, interest_status interest_status, is_limited_preview boolean, has_display_photo boolean, manager_relation text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  v_me     public.profiles;
  v_full   boolean;
  v_age_min int := (p_filters ->> 'age_min')::int;
  v_age_max int := (p_filters ->> 'age_max')::int;
  v_cities  text[] := array(select jsonb_array_elements_text(coalesce(p_filters -> 'cities', '[]')));
  v_sects   text[] := array(select jsonb_array_elements_text(coalesce(p_filters -> 'sects', '[]')));
  v_castes  text[] := array(select jsonb_array_elements_text(coalesce(p_filters -> 'castes', '[]')));
  v_marital public.marital_status[] := array(select jsonb_array_elements_text(coalesce(p_filters -> 'marital_statuses', '[]'))::public.marital_status);
  v_edu     public.education_level := (p_filters ->> 'education_min')::public.education_level;
  v_verified boolean := coalesce((p_filters ->> 'verified_only')::boolean, false);
  v_sort    text := coalesce(p_filters ->> 'sort', 'match');
begin
  if not private.can_read_as(p_viewer) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  select * into v_me from public.profiles where id = p_viewer;
  if v_me.status not in ('active', 'pending_review', 'paused') then
    raise exception 'profile_not_active' using errcode = 'P0001';
  end if;
  -- Matches shows self-registered members only; partner bureaus never browse them
  if private.is_partner_bureau_profile(p_viewer) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  -- Dec 2026 plans: every member (free too) sees full profile text.
  -- Pictures stay paid-only (see get_photo_paths).
  v_full := true;
  p_limit := least(greatest(p_limit, 1), 50);
  -- no bulk copying: profiles waiting for approval see the first page only, others up to 500 results
  p_offset := greatest(coalesce(p_offset, 0), 0);
  if v_me.status = 'pending_review' then p_limit := least(p_limit, 20); p_offset := 0; end if;
  if p_offset >= 500 then return; end if;

  update public.profiles set last_active_at = now() where id = p_viewer and auth.uid() = owner_user_id;

  return query
  select
    c.id,
    c.public_code,
    case when v_full then c.first_name end,
    private.age_years(c.date_of_birth),
    case when v_full then c.height_cm end,
    c.city,
    c.country,
    c.marital_status,
    c.education_level,
    case when v_full then c.degree_title end,
    case when v_full then c.profession end,
    c.sect,
    case when v_full then c.caste end,
    case when v_full then c.mother_tongue end,
    case when v_full then c.socioeconomic_class end,
    case when v_full then c.religiosity end,
    c.verification_level,
    x.score,
    x.premium,
    c.is_featured,
    exists (select 1 from public.profile_photos ph where ph.profile_id = c.id and ph.status = 'approved'),
    (select i.status from public.interests i
      where (i.sender_profile_id = p_viewer and i.receiver_profile_id = c.id)
         or (i.sender_profile_id = c.id and i.receiver_profile_id = p_viewer)
      order by i.created_at desc limit 1),
    not v_full,
    exists (select 1 from public.profile_photos ph where ph.profile_id = c.id and ph.status = 'approved' and ph.is_display),
    c.manager_relation
  from public.profiles m
  join public.partner_preferences mp on mp.profile_id = m.id
  join public.profiles c on c.gender <> m.gender
  join public.partner_preferences cp on cp.profile_id = c.id
  cross join lateral (
    select private.mutual_score(m, mp, c, cp) as score,
           private.profile_tier(c.id) = 'premium' as premium
  ) x
  where m.id = p_viewer
    and c.status = 'active'
    and c.source = 'self_registered'
    and c.listing_consent
    and not private.is_blocked_between(m.id, c.id)
    and private.passes_dealbreakers(mp, c)
    and private.passes_dealbreakers(cp, m)
    and (v_age_min is null or private.age_years(c.date_of_birth) >= v_age_min)
    and (v_age_max is null or private.age_years(c.date_of_birth) <= v_age_max)
    and (cardinality(v_cities)  = 0 or c.city  = any (v_cities))
    and (cardinality(v_sects)   = 0 or c.sect  = any (v_sects))
    and (cardinality(v_castes)  = 0 or c.caste = any (v_castes))
    and (cardinality(v_marital) = 0 or c.marital_status = any (v_marital))
    and (v_edu is null or c.education_level >= v_edu)
    and (not v_verified or c.verification_level >= 'cnic')
  order by
    case when v_sort = 'newest' then extract(epoch from c.approved_at) end desc nulls last,
    -- priority listing: premium +5, featured +3 (affects order only, not the shown score)
    x.score + (case when x.premium then 5 else 0 end) + (case when c.is_featured then 3 else 0 end) desc,
    c.id
  limit p_limit offset p_offset;
end $function$;

CREATE OR REPLACE FUNCTION public.bureau_add_member(p_email text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_my uuid := private.require_bureau(); v_user uuid;
begin
  if not private.is_bureau_owner() then raise exception 'not_authorized' using errcode = '42501'; end if;
  select id into v_user from public.app_users where lower(email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'account_not_found' using errcode = 'P0002', hint = 'Ask them to sign up on Zaujyn first with this email.';
  end if;
  -- only a fresh login can join a bureau team: not someone's member account, family login or staff
  if exists (select 1 from public.profiles where owner_user_id = v_user and status <> 'deleted' and source = 'self_registered')
     or exists (select 1 from public.profile_guardians where user_id = v_user)
     or exists (select 1 from public.staff_members where user_id = v_user) then
    raise exception 'has_member_profile' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.bureau_members where user_id = v_user) then
    raise exception 'already_in_bureau' using errcode = 'P0001';
  end if;
  insert into public.bureau_members (bureau_id, user_id, role) values (v_my, v_user, 'staff');
  perform private.log_audit('bureau_member_added', 'bureau', v_my::text, jsonb_build_object('user_id', v_user));
end $function$;

CREATE OR REPLACE FUNCTION public.redeem_guardian_invite(p_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_inv public.guardian_invites; v_owner uuid;
begin
  if auth.uid() is null then raise exception 'not_authorized' using errcode = '42501'; end if;
  -- at most 10 wrong codes a day per login (a wrong code is recorded, not raised, so it is kept)
  if (select count(*) from private.failed_attempts where user_id = auth.uid() and kind = 'guardian_invite'
        and at > now() - interval '24 hours') >= 10 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;
  select * into v_inv from public.guardian_invites
   where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
   for update;
  if v_inv.id is null or v_inv.redeemed_at is not null or v_inv.revoked_at is not null or v_inv.expires_at < now() then
    insert into private.failed_attempts (user_id, kind) values (auth.uid(), 'guardian_invite');
    return null;  -- the app shows "code not valid"
  end if;
  select owner_user_id into v_owner from public.profiles where id = v_inv.profile_id;
  if v_owner = auth.uid() then raise exception 'invalid_invite' using errcode = 'P0001'; end if;

  insert into public.profile_guardians (profile_id, user_id, relation)
  values (v_inv.profile_id, auth.uid(), v_inv.relation)
  on conflict (profile_id, user_id) do update set relation = excluded.relation;
  update public.guardian_invites set redeemed_by = auth.uid(), redeemed_at = now() where id = v_inv.id;
  perform private.notify_profile(v_inv.profile_id, 'guardian_joined', jsonb_build_object('relation', v_inv.relation));
  return v_inv.profile_id;
end $function$;

CREATE OR REPLACE FUNCTION public.report_profile(p_from uuid, p_target uuid, p_reason report_reason, p_details text DEFAULT NULL::text, p_conversation uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_id uuid;
begin
  perform private.require_manage(p_from);
  if (select count(*) from public.reports where reporter_profile_id = p_from and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.reports where reporter_profile_id = p_from and reported_profile_id = p_target
              and created_at > now() - interval '24 hours') then
    raise exception 'already_requested' using errcode = 'P0001';
  end if;
  if p_conversation is not null then perform private.get_conversation_for(p_conversation, p_from); end if;
  insert into public.reports (reporter_profile_id, reported_profile_id, conversation_id, reason, details)
  values (p_from, p_target, p_conversation, p_reason, p_details) returning id into v_id;
  insert into public.notifications (user_id, profile_id, type, data)
  values (null, p_target, 'report_filed', jsonb_build_object('report_id', v_id, 'reason', p_reason));
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_reveal_contact(p_profile uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v public.profile_private; o public.app_users;
begin
  perform private.require_staff(array['verifier', 'matchmaker']::public.staff_role[]);
  select * into v from public.profile_private where profile_id = p_profile;
  if v.profile_id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select u.* into o from public.app_users u join public.profiles p on p.owner_user_id = u.id where p.id = p_profile;
  perform private.log_audit('contact_viewed_by_staff', 'profile', p_profile::text);
  return jsonb_build_object('last_name', v.last_name, 'contact_phone', v.contact_phone, 'whatsapp_number', v.whatsapp_number,
                            'email', v.email, 'address', v.address, 'login_email', o.email, 'login_phone', o.phone);
end $function$;

CREATE OR REPLACE FUNCTION public.submit_payment(p_profile uuid, p_plan text, p_method payment_method, p_transaction_ref text, p_receipt_path text, p_receipt_sha256 text DEFAULT NULL::text, p_sender_name text DEFAULT NULL::text, p_sender_account text DEFAULT NULL::text, p_paid_on date DEFAULT CURRENT_DATE)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_plan public.plans; v_id uuid;
begin
  perform private.require_manage(p_profile);
  select * into v_plan from public.plans where id = p_plan and is_active and id <> 'free';
  if v_plan.id is null then raise exception 'invalid_input' using errcode = '22023', hint = 'Unknown plan.'; end if;
  if v_plan.is_addon and private.tier_rank(p_profile) < 1 then
    raise exception 'upgrade_required' using errcode = 'P0001', hint = 'standard';
  end if;
  if p_method not in ('jazzcash', 'easypaisa', 'bank_transfer') then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Use JazzCash, Easypaisa or bank transfer.';
  end if;
  if coalesce(trim(p_transaction_ref), '') = '' then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Transaction ID is required.';
  end if;
  if p_receipt_path is null or p_receipt_path not like p_profile::text || '/%'
     or not exists (select 1 from storage.objects where bucket_id = 'payment-receipts' and name = p_receipt_path) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Receipt upload is required.';
  end if;
  if p_receipt_sha256 is not null and p_receipt_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  begin
    insert into public.payments (profile_id, submitted_by, plan_id, amount_pkr, method, transaction_ref,
                                 sender_name, sender_account, paid_on, receipt_path, receipt_sha256)
    values (p_profile, auth.uid(), p_plan, v_plan.price_pkr, p_method, trim(p_transaction_ref),
            p_sender_name, p_sender_account, p_paid_on, p_receipt_path, p_receipt_sha256)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'duplicate_transaction' using errcode = 'P0001';
  end;
  insert into public.notifications (user_id, profile_id, type, data)
  values (null, p_profile, 'payment_submitted', jsonb_build_object('payment_id', v_id, 'plan', p_plan));
  return v_id;
end $function$;

-- ---------------------------------------------------------------- photos ---
-- The small "<photo>.t.jpg" copy counts as in use together with its photo, so it
-- can't be replaced or deleted once the photo is saved (same rule as the photo).
create or replace function private.photo_path_in_use(p_name text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profile_photos
                  where profile_id = private.try_uuid((storage.foldername(p_name))[1])
                    and (storage_path = p_name
                         or regexp_replace(storage_path, '\.[A-Za-z0-9]+$', '.t.jpg') = p_name))
$$;

-- Who switched public photos on/off for a bureau client, and when.
alter table public.profiles add column if not exists photos_public_changed_by uuid;
alter table public.profiles add column if not exists photos_public_changed_at timestamptz;
create or replace function private.profiles_photos_public_audit() returns trigger
language plpgsql as $$
begin
  if new.photos_public is distinct from old.photos_public then
    new.photos_public_changed_by := auth.uid();
    new.photos_public_changed_at := now();
  end if;
  return new;
end $$;
drop trigger if exists profiles_photos_public_audit on public.profiles;
create trigger profiles_photos_public_audit before update of photos_public on public.profiles
  for each row execute function private.profiles_photos_public_audit();

-- --------------------------------------------------------------- bureaus ---
-- Other bureaus may see a bureau's name and contact, but not its share link code.
revoke select on public.bureaus from authenticated;
grant select (id, code, name, city, phone, whatsapp, address, is_platform, status,
              share_numbers_with_bureaus, created_by, created_at, updated_at)
  on public.bureaus to authenticated;

-- An applicant's CNIC: only verifiers / super admins (and the bureau's own owner).
drop policy if exists bureau_applications_read on public.bureau_applications;
create policy bureau_applications_read on public.bureau_applications for select to authenticated
  using (private.has_staff_role(array['verifier']::public.staff_role[])
         or ((bureau_id = private.my_bureau_id()) and private.is_bureau_owner()));

-- ---------------------------------------------------------- share page -----
-- Profiles on the public page are identified by their public code only.
create or replace function public.public_bureau_profiles(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.bureaus;
begin
  if p_code is null or p_code !~ '^[0-9a-f]{16}$' then
    return jsonb_build_object('valid', false);
  end if;
  select * into v from public.bureaus where share_code = p_code and share_enabled and status = 'active';
  if v.id is null then return jsonb_build_object('valid', false); end if;
  return jsonb_build_object(
    'valid', true,
    'bureau', jsonb_build_object('name', v.name, 'city', v.city, 'code', v.code,
                                 'phone', v.phone, 'whatsapp', coalesce(v.whatsapp, v.phone)),
    'profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
               'public_code', c.public_code, 'first_name', c.first_name, 'gender', c.gender,
               'age', private.age_years(c.date_of_birth), 'height_cm', c.height_cm,
               'marital_status', c.marital_status, 'children_count', c.children_count,
               'education_level', c.education_level, 'degree_title', c.degree_title, 'profession', c.profession,
               'city', c.city, 'country', c.country, 'sect', c.sect, 'caste', c.caste, 'mother_tongue', c.mother_tongue,
               'religiosity', c.religiosity, 'is_hafiz', c.is_hafiz, 'about', c.about,
               'father_occupation', c.father_occupation, 'mother_occupation', c.mother_occupation,
               'brothers_count', c.brothers_count, 'sisters_count', c.sisters_count,
               'family_type', c.family_type, 'house_ownership', c.house_ownership,
               'manager_relation', c.manager_relation, 'verification_level', c.verification_level,
               'has_photo', c.photos_public and exists (
                  select 1 from public.profile_photos ph
                   where ph.profile_id = c.id and ph.status = 'approved' and ph.is_display))
             order by c.created_at desc)
        from (select * from public.profiles c
               where c.bureau_id = v.id and c.source = 'bureau_offline'
                 and c.status = 'active' and c.listing_consent
               order by c.created_at desc limit 500) c), '[]'::jsonb));
end $$;

drop function if exists public.public_bureau_photo_paths(text);
create function public.public_bureau_photo_paths(p_code text)
returns table (public_code text, storage_path text)
language sql stable security definer set search_path = public, pg_temp as $$
  select c.public_code, ph.storage_path
    from public.bureaus b
    join public.profiles c on c.bureau_id = b.id
    join public.profile_photos ph on ph.profile_id = c.id and ph.status = 'approved' and ph.is_display
   where p_code ~ '^[0-9a-f]{16}$' and b.share_code = p_code and b.share_enabled and b.status = 'active'
     and c.source = 'bureau_offline' and c.status = 'active' and c.listing_consent and c.photos_public
   limit 500
$$;
revoke all on function public.public_bureau_photo_paths(text) from public, anon, authenticated;
grant execute on function public.public_bureau_photo_paths(text) to service_role;
