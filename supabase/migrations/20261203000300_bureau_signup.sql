-- ============================================================================
-- BUREAU SELF SIGN-UP (with Zaujyn approval)
-- * Anyone can register a bureau from zaujyn.com; it starts as 'pending'.
-- * A pending bureau can set up: add/edit its own clients, send client links,
--   add staff. It cannot see other bureaus' profiles, its profiles are not
--   shown to members, and it cannot send or receive interests.
-- * A super admin approves (-> active) or rejects it. The owner is notified.
-- * Profiles of a bureau that is not active (pending / rejected / suspended)
--   are hidden from everyone outside that bureau.
-- ============================================================================

alter table public.bureaus drop constraint bureaus_status_check;
alter table public.bureaus add constraint bureaus_status_check
  check (status in ('pending', 'active', 'rejected', 'suspended'));

-- Owner details given at sign-up (staff and the bureau owner only; other bureaus never see these).
create table public.bureau_applications (
  bureau_id     uuid primary key references public.bureaus (id) on delete cascade,
  owner_name    text not null check (char_length(trim(owner_name)) between 2 and 120),
  owner_cnic    text not null check (owner_cnic ~ '^[0-9]{13}$'),
  submitted_by  uuid references public.app_users (id) on delete set null,
  submitted_at  timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    uuid references public.app_users (id) on delete set null,
  decision_note text check (char_length(decision_note) <= 500)
);
alter table public.bureau_applications enable row level security;
revoke all on public.bureau_applications from anon, authenticated;
grant select on public.bureau_applications to authenticated;
grant select, insert, update, delete on public.bureau_applications to service_role;

-- ------------------------------------------------------------- helpers ----
-- The caller's bureau while it is active or still being approved (own work only).
create or replace function private.my_bureau_id() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select bm.bureau_id from public.bureau_members bm join public.bureaus b on b.id = bm.bureau_id
   where bm.user_id = auth.uid() and bm.is_active and b.status in ('active', 'pending') limit 1
$$;

-- True only when the caller's bureau is approved (needed to see / contact other bureaus).
create function private.my_bureau_is_active() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.bureau_members bm join public.bureaus b on b.id = bm.bureau_id
                  where bm.user_id = auth.uid() and bm.is_active and b.status = 'active')
$$;

create or replace function private.is_bureau_owner() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.bureau_members bm join public.bureaus b on b.id = bm.bureau_id
                  where bm.user_id = auth.uid() and bm.is_active and bm.role = 'owner' and b.status in ('active', 'pending'))
$$;

-- Is this profile listed by an approved bureau (or not a bureau profile at all)?
create function private.bureau_is_live(p_profile uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select b.status = 'active' from public.profiles p join public.bureaus b on b.id = p.bureau_id
                    where p.id = p_profile), true)
$$;

create function private.require_active_bureau() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v uuid := private.require_bureau();
begin
  if not private.my_bureau_is_active() then
    raise exception 'bureau_pending' using errcode = 'P0001';
  end if;
  return v;
end $$;

drop policy bureaus_read on public.bureaus;
create policy bureaus_read on public.bureaus for select to authenticated
  using (private.is_staff() or id = private.my_bureau_id() or (status = 'active' and private.my_bureau_is_active()));
create policy bureau_applications_read on public.bureau_applications for select to authenticated
  using (private.is_staff() or (bureau_id = private.my_bureau_id() and private.is_bureau_owner()));


-- The caller's bureau in any state (null if this login is not a bureau login).
create or replace function public.bureau_me() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
           'id', b.id, 'code', b.code, 'name', b.name, 'city', b.city, 'phone', b.phone, 'whatsapp', b.whatsapp,
           'address', b.address, 'is_platform', b.is_platform, 'share_numbers_with_bureaus', b.share_numbers_with_bureaus,
           'role', bm.role, 'status', b.status,
           'profiles_total', (select count(*) from public.profiles p where p.bureau_id = b.id and p.status <> 'deleted'),
           'profiles_active', (select count(*) from public.profiles p where p.bureau_id = b.id and p.status = 'active'))
    from public.bureau_members bm join public.bureaus b on b.id = bm.bureau_id
   where bm.user_id = auth.uid() and bm.is_active
   limit 1
$$;

create or replace function public.bureau_browse(p_scope text default 'all', p_bureau uuid default null,
                                     p_filters jsonb default '{}'::jsonb, p_limit integer default 30, p_offset integer default 0)
returns table (profile_id uuid, public_code text, first_name text, gender public.gender, age integer, height_cm smallint,
               city text, marital_status public.marital_status, education_level public.education_level, profession text,
               sect text, caste text, status public.profile_status, listing_consent boolean,
               verification_level public.verification_level, has_display_photo boolean, client_has_login boolean,
               bureau_id uuid, bureau_name text, bureau_code text, is_mine boolean, phone text, whatsapp text,
               created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_my     uuid := private.require_bureau();
  v_gender public.gender := (p_filters ->> 'gender')::public.gender;
  v_age_min int := (p_filters ->> 'age_min')::int;
  v_age_max int := (p_filters ->> 'age_max')::int;
  v_cities text[] := array(select jsonb_array_elements_text(coalesce(p_filters -> 'cities', '[]')));
  v_q      text := nullif(trim(coalesce(p_filters ->> 'q', '')), '');
begin
  if p_scope not in ('mine', 'others', 'all') then raise exception 'invalid_input' using errcode = '22023'; end if;
  if p_scope <> 'mine' then perform private.require_active_bureau(); end if;
  p_limit := least(greatest(p_limit, 1), 100);
  return query
  select c.id, c.public_code, c.first_name, c.gender, private.age_years(c.date_of_birth), c.height_cm, c.city,
         c.marital_status, c.education_level, c.profession, c.sect, c.caste, c.status, c.listing_consent,
         c.verification_level,
         exists (select 1 from public.profile_photos ph where ph.profile_id = c.id and ph.status = 'approved' and ph.is_display),
         c.owner_user_id is not null,
         b.id, b.name, b.code, c.bureau_id = v_my,
         case when c.bureau_id = v_my or b.share_numbers_with_bureaus then pp.contact_phone end,
         case when c.bureau_id = v_my or b.share_numbers_with_bureaus then pp.whatsapp_number end,
         c.created_at
    from public.profiles c
    join public.bureaus b on b.id = c.bureau_id
    left join public.profile_private pp on pp.profile_id = c.id
   where c.source = 'bureau_offline'
     and ((c.bureau_id = v_my and c.status <> 'deleted' and p_scope in ('mine', 'all'))
          or (c.bureau_id <> v_my and p_scope in ('others', 'all')
              and c.status = 'active' and c.listing_consent and b.status = 'active'))
     and (p_bureau is null or c.bureau_id = p_bureau)
     and (v_gender is null or c.gender = v_gender)
     and (v_age_min is null or private.age_years(c.date_of_birth) >= v_age_min)
     and (v_age_max is null or private.age_years(c.date_of_birth) <= v_age_max)
     and (cardinality(v_cities) = 0 or c.city = any (v_cities))
     and (v_q is null or c.public_code ilike '%' || v_q || '%' or c.first_name ilike '%' || v_q || '%')
   order by (c.bureau_id = v_my) desc, c.created_at desc
   limit p_limit offset p_offset;
end $$;

create or replace function public.bureau_profile_detail(p_target uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_my uuid := private.require_bureau();
  v_p public.profiles; v_b public.bureaus; v_pp public.profile_private; v_pref public.partner_preferences;
  v_mine boolean; v_nums boolean;
begin
  select * into v_p from public.profiles where id = p_target and source = 'bureau_offline';
  select * into v_b from public.bureaus where id = v_p.bureau_id;
  v_mine := v_p.bureau_id = v_my;
  if v_p.id is null or (not v_mine and (v_p.status <> 'active' or not v_p.listing_consent or v_b.status <> 'active')) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not v_mine then perform private.require_active_bureau(); end if;
  v_nums := v_mine or v_b.share_numbers_with_bureaus;
  select * into v_pp from public.profile_private where profile_id = p_target;
  select * into v_pref from public.partner_preferences where profile_id = p_target;
  return (to_jsonb(v_p) - 'owner_user_id' - 'listing_consent_by' - 'approved_by' - 'monthly_income_pkr')
    || jsonb_build_object(
         'age', private.age_years(v_p.date_of_birth),
         'income_band', private.income_band(v_p.monthly_income_pkr),
         'is_mine', v_mine,
         'client_has_login', v_p.owner_user_id is not null,
         'bureau', jsonb_build_object('id', v_b.id, 'name', v_b.name, 'city', v_b.city, 'code', v_b.code,
                                      'phone', v_b.phone, 'whatsapp', v_b.whatsapp),
         'contact', case when v_nums then jsonb_build_object('phone', v_pp.contact_phone, 'whatsapp', v_pp.whatsapp_number,
                         'last_name', case when v_mine then v_pp.last_name end,
                         'address', case when v_mine then v_pp.address end) end,
         'looking_for', to_jsonb(v_pref) - 'profile_id');
end $$;

create or replace function public.bureau_directory()
returns table (bureau_id uuid, code text, name text, city text, phone text, whatsapp text, is_platform boolean,
               active_profiles integer, is_mine boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare v_my uuid := private.require_active_bureau();
begin
  return query
  select b.id, b.code, b.name, b.city, b.phone, b.whatsapp, b.is_platform,
         (select count(*)::int from public.profiles p where p.bureau_id = b.id and p.status = 'active' and p.listing_consent),
         b.id = v_my
    from public.bureaus b where b.status = 'active'
   order by (b.id = v_my) desc, b.is_platform desc, b.name;
end $$;

create or replace function public.bureau_invite_info(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.bureau_invites; v_b public.bureaus;
begin
  select * into v from public.bureau_invites where code = private.norm_invite_code(p_code);
  if v.id is null then return jsonb_build_object('valid', false, 'reason', 'not_found'); end if;
  select * into v_b from public.bureaus where id = v.bureau_id;
  return jsonb_build_object(
    'valid', v.used_at is null and v.revoked_at is null and v.expires_at > now() and v_b.status in ('active', 'pending'),
    'reason', case when v.used_at is not null then 'used' when v.revoked_at is not null then 'revoked'
                   when v.expires_at <= now() then 'expired' when v_b.status not in ('active', 'pending') then 'revoked' end,
    'bureau_name', v_b.name, 'bureau_city', v_b.city);
end $$;

create or replace function public.bureau_invite_create_profile(p_code text, p_first_name text, p_gender public.gender,
                                                    p_date_of_birth date, p_marital_status public.marital_status,
                                                    p_children_count smallint, p_height_cm smallint) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.bureau_invites; v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authorized' using errcode = '42501'; end if;
  if private.my_bureau_id() is not null then raise exception 'not_authorized' using errcode = '42501'; end if;
  select * into v from public.bureau_invites where code = private.norm_invite_code(p_code) for update;
  if v.id is null or v.used_at is not null or v.revoked_at is not null or v.expires_at <= now()
     or not exists (select 1 from public.bureaus where id = v.bureau_id and status in ('active', 'pending')) then
    raise exception 'invite_invalid' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_first_name), '') = '' or p_gender is null or p_date_of_birth is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if (select count(*) from public.profiles where owner_user_id = auth.uid() and status <> 'deleted') >= 5 then
    raise exception 'profile_limit_reached' using errcode = '23514';
  end if;
  perform set_config('app.trusted', 'on', true);
  insert into public.profiles (source, bureau_id, owner_user_id, managed_by, status, first_name, gender, date_of_birth,
                               marital_status, children_count, height_cm,
                               listing_consent, listing_consent_by, listing_consent_at)
  values ('bureau_offline', v.bureau_id, auth.uid(), 'bureau', 'draft', trim(p_first_name), p_gender, p_date_of_birth,
          coalesce(p_marital_status, 'never_married'), coalesce(p_children_count, 0), p_height_cm,
          true, auth.uid(), now())
  returning id into v_id;
  perform set_config('app.trusted', 'off', true);
  update public.bureau_invites set used_at = now(), used_by = auth.uid(), profile_id = v_id where id = v.id;
  perform private.notify_profile(v_id, 'bureau_client_joined', jsonb_build_object('invite_id', v.id, 'note', v.note));
  perform private.log_audit('bureau_invite_used', 'profile', v_id::text, jsonb_build_object('bureau_id', v.bureau_id));
  return v_id;
end $$;

CREATE OR REPLACE FUNCTION public.send_interest(p_from uuid, p_to uuid, p_message text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_from public.profiles; v_to public.profiles; v_limit int; v_sent int; v_id uuid;
begin
  perform private.require_manage(p_from);
  select * into v_from from public.profiles where id = p_from;
  select * into v_to   from public.profiles where id = p_to;

  if v_from.status <> 'active' then raise exception 'profile_not_active' using errcode = 'P0001'; end if;
  -- partner bureaus may only contact other bureaus' clients
  if v_to.source = 'self_registered' and private.is_partner_bureau_profile(p_from) then
    raise exception 'bureau_cannot_contact_members' using errcode = 'P0001';
  end if;
  if v_to.id is null or v_to.status <> 'active' or not v_to.listing_consent or v_to.gender = v_from.gender
     or private.is_blocked_between(p_from, p_to) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not private.bureau_is_live(p_from) then raise exception 'bureau_pending' using errcode = 'P0001'; end if;
  if not private.bureau_is_live(p_to) then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_from.bureau_id is not null and v_from.bureau_id = v_to.bureau_id then
    raise exception 'same_bureau' using errcode = 'P0001';
  end if;
  if not private.is_paid_or_bureau(p_from) then
    raise exception 'upgrade_required' using errcode = 'P0001', hint = 'standard';
  end if;
  if (v_to.contact_policy = 'verified_only' and v_from.verification_level < 'cnic')
  or (v_to.contact_policy = 'premium_only'  and private.profile_tier(p_from) <> 'premium' and v_from.source <> 'bureau_offline') then
    raise exception 'contact_policy_restricted' using errcode = 'P0001';
  end if;

  v_limit := case when v_from.source = 'bureau_offline' then 25
                  else (select daily_interest_limit from public.plans where id = private.profile_tier(p_from)) end;
  select count(*) into v_sent from public.interests
   where sender_profile_id = p_from and created_at > now() - interval '24 hours';
  if v_sent >= v_limit then raise exception 'daily_limit_reached' using errcode = 'P0001'; end if;

  if private.contains_contact_info(p_message) then
    raise exception 'contact_info_not_allowed' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.conversations
              where profile_a = least(p_from, p_to) and profile_b = greatest(p_from, p_to) and closed_at is null) then
    raise exception 'already_connected' using errcode = 'P0001';
  end if;

  begin
    insert into public.interests (sender_profile_id, receiver_profile_id, message)
    values (p_from, p_to, nullif(trim(p_message), ''))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'interest_already_exists' using errcode = 'P0001';
  end;

  perform private.notify_profile(p_to, 'interest_received', jsonb_build_object('interest_id', v_id, 'from_profile_id', p_from));
  return v_id;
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


-- ------------------------------------------------------ self sign-up ----
create function public.bureau_register(p_name text, p_city text, p_phone text, p_whatsapp text, p_address text,
                                       p_owner_name text, p_owner_cnic text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_cnic text := regexp_replace(coalesce(p_owner_cnic, ''), '[^0-9]', '', 'g');
begin
  if auth.uid() is null then raise exception 'not_authorized' using errcode = '42501'; end if;
  if exists (select 1 from public.bureau_members where user_id = auth.uid()) then
    raise exception 'already_in_bureau' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.staff_members where user_id = auth.uid() and is_active) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'A Zaujyn staff login cannot also be a bureau login.';
  end if;
  if exists (select 1 from public.profiles where owner_user_id = auth.uid() and status <> 'deleted')
     or exists (select 1 from public.profile_guardians where user_id = auth.uid()) then
    raise exception 'has_member_profile' using errcode = 'P0001';
  end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 or char_length(trim(coalesce(p_city, ''))) < 2
     or char_length(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')) < 10
     or char_length(trim(coalesce(p_owner_name, ''))) < 2 or char_length(v_cnic) <> 13 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into public.bureaus (name, city, phone, whatsapp, address, status, created_by)
  values (trim(p_name), trim(p_city), trim(p_phone), nullif(trim(p_whatsapp), ''), nullif(trim(p_address), ''),
          'pending', auth.uid())
  returning id into v_id;
  insert into public.bureau_members (bureau_id, user_id, role) values (v_id, auth.uid(), 'owner');
  insert into public.bureau_applications (bureau_id, owner_name, owner_cnic, submitted_by)
  values (v_id, trim(p_owner_name), v_cnic, auth.uid());
  -- staff inbox
  insert into public.notifications (user_id, profile_id, type, data)
  values (null, null, 'bureau_registered', jsonb_build_object('bureau_id', v_id, 'name', trim(p_name), 'city', trim(p_city)));
  perform private.log_audit('bureau_registered', 'bureau', v_id::text, jsonb_build_object('name', p_name));
  return v_id;
end $$;

create or replace function public.admin_set_bureau_status(p_bureau uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old text;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  if p_status not in ('active', 'suspended', 'rejected') then raise exception 'invalid_input' using errcode = '22023'; end if;
  select status into v_old from public.bureaus where id = p_bureau and not is_platform for update;
  if v_old is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_status = 'rejected' and v_old <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update public.bureaus set status = p_status where id = p_bureau;
  update public.bureau_applications set decided_at = now(), decided_by = auth.uid(), decision_note = nullif(trim(p_note), '')
   where bureau_id = p_bureau and decided_at is null and p_status in ('active', 'rejected');
  insert into public.notifications (user_id, profile_id, type, data)
  select bm.user_id, null, 'bureau_' || p_status, jsonb_build_object('bureau_id', p_bureau, 'note', nullif(trim(p_note), ''))
    from public.bureau_members bm where bm.bureau_id = p_bureau and bm.is_active;
  perform private.log_audit('bureau_status_changed', 'bureau', p_bureau::text,
                            jsonb_build_object('from', v_old, 'to', p_status, 'note', p_note));
end $$;
drop function public.admin_set_bureau_status(uuid, text);

drop function public.admin_list_bureaus();
create function public.admin_list_bureaus()
returns table (bureau_id uuid, code text, name text, city text, phone text, whatsapp text, address text, status text,
               is_platform boolean, owner_email text, owner_name text, owner_cnic text, logins integer,
               profiles_total integer, profiles_active integer, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
  perform private.require_staff(null);
  return query
  select b.id, b.code, b.name, b.city, b.phone, b.whatsapp, b.address, b.status, b.is_platform,
         (select u.email from public.bureau_members bm join public.app_users u on u.id = bm.user_id
           where bm.bureau_id = b.id and bm.role = 'owner' limit 1),
         a.owner_name,
         case when private.has_staff_role(array['super_admin']::public.staff_role[]) then a.owner_cnic end,
         (select count(*)::int from public.bureau_members bm where bm.bureau_id = b.id),
         (select count(*)::int from public.profiles p where p.bureau_id = b.id and p.status <> 'deleted'),
         (select count(*)::int from public.profiles p where p.bureau_id = b.id and p.status = 'active'),
         b.created_at
    from public.bureaus b left join public.bureau_applications a on a.bureau_id = b.id
   order by (b.status = 'pending') desc, b.is_platform desc, b.created_at desc;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.bureau_register(text, text, text, text, text, text, text)',
    'public.admin_set_bureau_status(uuid, text, text)', 'public.admin_list_bureaus()']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  foreach f in array array['private.my_bureau_is_active()', 'private.bureau_is_live(uuid)', 'private.require_active_bureau()']
  loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
