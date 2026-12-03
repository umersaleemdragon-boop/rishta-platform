-- ============================================================================
-- PARTNER BUREAUS (pilot, invite-only)
-- * A bureau has logins (owner + staff) and manages its own client profiles
--   (source 'bureau_offline', bureau_id = the bureau).
-- * Zaujyn's own bureau is the "platform" bureau; existing offline clients move to it.
-- * Bureau profiles are listed to members ONLY in the "Bureau rishtas" tab, never
--   in normal Matches. Partner bureaus never see or contact self-registered
--   members: members contact the bureau (interest -> chat with the bureau).
-- * Bureaus see other bureaus' profiles; client numbers stay hidden from other
--   bureaus unless that bureau switches sharing on.
-- * "Add member" link: one-time, 7-day, bureau-bound code. The client fills in
--   their own profile, which is created under that bureau and managed by it.
--   The client's login can edit the details but cannot act (no interests/chat).
-- * Profiles also record who manages them: self / father / mother / brother /
--   sister / relative (shown as a tag).
-- ============================================================================

create sequence public.bureau_code_seq start 1001;

create table public.bureaus (
  id                         uuid primary key default gen_random_uuid(),
  code                       text not null unique default ('BU-' || nextval('public.bureau_code_seq')),
  name                       text not null check (char_length(trim(name)) between 2 and 120),
  city                       text check (char_length(city) <= 60),
  phone                      text check (char_length(phone) <= 20),
  whatsapp                   text check (char_length(whatsapp) <= 20),
  address                    text check (char_length(address) <= 300),
  is_platform                boolean not null default false,
  status                     text not null default 'active' check (status in ('active', 'suspended')),
  share_numbers_with_bureaus boolean not null default false,
  created_by                 uuid references public.app_users (id) on delete set null,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now()
);
create unique index bureaus_one_platform on public.bureaus ((true)) where is_platform;
create trigger bureaus_updated_at before update on public.bureaus
  for each row execute function private.set_updated_at();

create table public.bureau_members (
  bureau_id  uuid not null references public.bureaus (id) on delete cascade,
  user_id    uuid not null references public.app_users (id) on delete cascade,
  role       text not null default 'staff' check (role in ('owner', 'staff')),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (bureau_id, user_id)
);
create unique index bureau_members_one_bureau on public.bureau_members (user_id);

create table public.bureau_invites (
  id          uuid primary key default gen_random_uuid(),
  bureau_id   uuid not null references public.bureaus (id) on delete cascade,
  code        text not null unique,
  note        text check (char_length(note) <= 120),
  created_by  uuid references public.app_users (id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '7 days',
  used_at     timestamptz,
  used_by     uuid references public.app_users (id) on delete set null,
  profile_id  uuid references public.profiles (id) on delete set null,
  revoked_at  timestamptz
);
create index bureau_invites_bureau_idx on public.bureau_invites (bureau_id, created_at desc);

alter table public.profiles add column bureau_id uuid references public.bureaus (id);
alter table public.profiles add column manager_relation text
  check (manager_relation in ('self', 'father', 'mother', 'brother', 'sister', 'relative'));
create index profiles_bureau_idx on public.profiles (bureau_id) where bureau_id is not null;
update public.profiles set manager_relation = 'self' where managed_by = 'self';

-- Zaujyn's own bureau; existing offline clients belong to it.
insert into public.bureaus (name, city, is_platform) values ('Zaujyn Bureau', null, true);
update public.profiles set bureau_id = (select id from public.bureaus where is_platform)
 where source = 'bureau_offline';

alter table public.profiles drop constraint offline_profiles_have_no_owner;
alter table public.profiles add constraint profiles_bureau_link check (
  (source = 'self_registered' and bureau_id is null) or (source = 'bureau_offline' and bureau_id is not null));

-- ------------------------------------------------------------- helpers ----
-- The caller's bureau (active membership of an active bureau), else null.
create function private.my_bureau_id() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select bm.bureau_id from public.bureau_members bm join public.bureaus b on b.id = bm.bureau_id
   where bm.user_id = auth.uid() and bm.is_active and b.status = 'active' limit 1
$$;

create function private.is_bureau_owner() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.bureau_members bm join public.bureaus b on b.id = bm.bureau_id
                  where bm.user_id = auth.uid() and bm.is_active and bm.role = 'owner' and b.status = 'active')
$$;

create function private.is_partner_bureau_profile(p_profile uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profiles p join public.bureaus b on b.id = p.bureau_id
                  where p.id = p_profile and not b.is_platform)
$$;

create function private.is_bureau_manager(p_profile uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profiles p
                  where p.id = p_profile and p.bureau_id is not null and p.bureau_id = private.my_bureau_id())
$$;

-- Owner or guardian of a SELF-REGISTERED profile (a bureau client's own login is not a member).
create or replace function private.is_profile_member(p_profile uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profiles p where p.id = p_profile and p.owner_user_id = auth.uid()
                                                   and p.source = 'self_registered')
      or exists (select 1 from public.profile_guardians g where g.profile_id = p_profile and g.user_id = auth.uid())
$$;

-- May ACT for the profile: its own member, its bureau's staff, or Zaujyn
-- matchmakers for Zaujyn-bureau clients.
create or replace function private.can_manage_profile(p_profile uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.profiles p left join public.bureaus b on b.id = p.bureau_id
     where p.id = p_profile
       and ((p.source = 'self_registered' and p.owner_user_id = auth.uid())
            or (p.bureau_id is not null and p.bureau_id = private.my_bureau_id())
            or (p.source = 'bureau_offline' and b.is_platform
                and private.has_staff_role(array['matchmaker']::public.staff_role[])))
  )
$$;

-- May EDIT the profile's details: anyone who can manage it, plus a bureau
-- client's own login (they fill in their own details).
create function private.can_edit_profile(p_profile uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select private.can_manage_profile(p_profile)
      or exists (select 1 from public.profiles p where p.id = p_profile and p.owner_user_id = auth.uid())
$$;

create or replace function private.can_view_own_profile(p_profile uuid) returns boolean
language sql stable as $$
  select private.is_profile_member(p_profile) or private.is_staff() or private.can_edit_profile(p_profile)
$$;

-- ----------------------------------------------------- policy updates ----
drop policy profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (private.can_edit_profile(id) or private.has_staff_role(array['verifier', 'matchmaker']::public.staff_role[]))
  with check (private.can_edit_profile(id) or private.has_staff_role(array['verifier', 'matchmaker']::public.staff_role[]));
drop policy profile_private_update on public.profile_private;
create policy profile_private_update on public.profile_private for update to authenticated
  using (private.can_edit_profile(profile_id) or private.has_staff_role(array['verifier', 'matchmaker']::public.staff_role[]))
  with check (private.can_edit_profile(profile_id) or private.has_staff_role(array['verifier', 'matchmaker']::public.staff_role[]));
drop policy prefs_update on public.partner_preferences;
create policy prefs_update on public.partner_preferences for update to authenticated
  using (private.can_edit_profile(profile_id) or private.has_staff_role(array['verifier', 'matchmaker']::public.staff_role[]))
  with check (private.can_edit_profile(profile_id) or private.has_staff_role(array['verifier', 'matchmaker']::public.staff_role[]));
drop policy photos_insert on public.profile_photos;
create policy photos_insert on public.profile_photos for insert to authenticated
  with check (private.can_edit_profile(profile_id) or private.has_staff_role(array['verifier']::public.staff_role[]));
drop policy photos_update on public.profile_photos;
create policy photos_update on public.profile_photos for update to authenticated
  using (private.can_edit_profile(profile_id) or private.has_staff_role(array['verifier']::public.staff_role[]))
  with check (private.can_edit_profile(profile_id) or private.has_staff_role(array['verifier']::public.staff_role[]));
drop policy photos_delete on public.profile_photos;
create policy photos_delete on public.profile_photos for delete to authenticated
  using (private.can_edit_profile(profile_id) or private.has_staff_role(array['verifier']::public.staff_role[]));

drop policy "photos: owner upload" on storage.objects;
create policy "photos: owner upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-photos'
              and private.can_edit_profile(private.try_uuid((storage.foldername(name))[1]))
              and not private.photo_path_in_use(name));
drop policy "photos: owner delete" on storage.objects;
create policy "photos: owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'profile-photos'
         and ((private.can_edit_profile(private.try_uuid((storage.foldername(name))[1]))
               and not private.photo_path_in_use(name))
              or private.has_staff_role(array['verifier']::public.staff_role[])));

alter table public.bureaus enable row level security;
alter table public.bureau_members enable row level security;
alter table public.bureau_invites enable row level security;
-- bureau logins see the bureau directory (office contact is business info); members use RPCs
create policy bureaus_read on public.bureaus for select to authenticated
  using (private.is_staff() or private.my_bureau_id() is not null);
create policy bureau_members_read on public.bureau_members for select to authenticated
  using (private.is_staff() or user_id = auth.uid() or bureau_id = private.my_bureau_id());
create policy bureau_invites_read on public.bureau_invites for select to authenticated
  using (private.is_staff() or bureau_id = private.my_bureau_id());
revoke all on public.bureaus, public.bureau_members, public.bureau_invites from anon, authenticated;
grant select on public.bureaus, public.bureau_members, public.bureau_invites to authenticated;
grant select, insert, update, delete on public.bureaus, public.bureau_members, public.bureau_invites to service_role;
grant usage, select on sequence public.bureau_code_seq to service_role;

CREATE OR REPLACE FUNCTION private.profiles_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_trusted boolean := coalesce(current_setting('app.trusted', true), '') = 'on'
                       or private.is_staff()
                       or auth.uid() is null;   -- service role / migrations
begin
  if new.date_of_birth > (current_date - interval '18 years')::date then
    raise exception 'must_be_18_or_older' using errcode = '23514';
  end if;

  new.completeness := private.profile_completeness(new);

  if tg_op = 'INSERT' then
    if new.source = 'bureau_offline' and new.bureau_id is null then
      new.bureau_id := (select id from public.bureaus where is_platform);
    end if;
    if new.source = 'bureau_offline' then new.managed_by := 'bureau'; end if;
    if new.manager_relation is null and new.managed_by = 'self' then new.manager_relation := 'self'; end if;
    if new.source = 'self_registered' then
      new.listing_consent := true;          -- registering yourself = consent to be listed
      new.listing_consent_at := now();
    end if;
    if not v_trusted then
      if new.owner_user_id is distinct from auth.uid() or new.source <> 'self_registered' or new.bureau_id is not null then
        raise exception 'not_authorized' using errcode = '42501';
      end if;
      new.status := 'draft';   -- submitted for review later via update (completeness is checked then)
      new.verification_level := 'none';
      new.is_featured := false;
      new.approved_at := null; new.approved_by := null;
      new.legacy_ref := null; new.review_note := null;
      if (select count(*) from public.profiles where owner_user_id = auth.uid() and status <> 'deleted') >= 5 then
        raise exception 'profile_limit_reached' using errcode = '23514';
      end if;
    end if;
    return new;
  end if;

  -- UPDATE
  if not v_trusted then
    if new.owner_user_id      is distinct from old.owner_user_id
    or new.source             is distinct from old.source
    or new.public_code        is distinct from old.public_code
    or new.verification_level is distinct from old.verification_level
    or new.is_featured        is distinct from old.is_featured
    or new.listing_consent    is distinct from old.listing_consent
    or new.listing_consent_by is distinct from old.listing_consent_by
    or new.listing_consent_at is distinct from old.listing_consent_at
    or new.legacy_ref         is distinct from old.legacy_ref
    or new.review_note        is distinct from old.review_note
    or new.approved_at        is distinct from old.approved_at
    or new.approved_by        is distinct from old.approved_by
    or new.bureau_id          is distinct from old.bureau_id
    or (old.source = 'bureau_offline' and new.managed_by is distinct from old.managed_by)
    or new.gender             is distinct from old.gender then
      raise exception 'field_locked' using errcode = '42501',
        hint = 'This field can only be changed by the bureau team.';
    end if;

    if new.status is distinct from old.status and not (
         (old.status = 'draft'  and new.status = 'pending_review')
      or (old.status = 'active' and new.status = 'paused')
      or (old.status = 'paused' and new.status = 'active' and old.approved_at is not null)
      or (old.status in ('draft', 'pending_review', 'active', 'paused', 'matched') and new.status = 'deleted')
    ) then
      raise exception 'invalid_status_change' using errcode = '42501';
    end if;

    if old.status = 'draft' and new.status = 'pending_review'
       and (new.city is null or new.education_level is null or new.height_cm is null or new.sect is null) then
      raise exception 'profile_incomplete' using errcode = '23514',
        hint = 'city, education_level, height_cm and sect are required before submitting.';
    end if;

    -- Date of birth / name changes after approval need re-review (anti-fraud).
    if old.status in ('active', 'paused')
       and (new.date_of_birth is distinct from old.date_of_birth or new.first_name is distinct from old.first_name) then
      new.status := 'pending_review';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.notify_profile(p_profile uuid, p_type text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_owner uuid; v_source public.profile_source; v_bureau uuid; v_platform boolean;
begin
  select p.owner_user_id, p.source, p.bureau_id, coalesce(b.is_platform, true)
    into v_owner, v_source, v_bureau, v_platform
    from public.profiles p left join public.bureaus b on b.id = p.bureau_id where p.id = p_profile;
  -- partner bureau clients: tell that bureau's logins
  if v_source = 'bureau_offline' and not v_platform then
    insert into public.notifications (user_id, profile_id, type, data)
    select bm.user_id, p_profile, p_type, p_data from public.bureau_members bm
     where bm.bureau_id = v_bureau and bm.is_active;
    return;
  end if;
  if v_source = 'bureau_offline' or v_owner is null then
    insert into public.notifications (user_id, profile_id, type, data) values (null, p_profile, p_type, p_data);
    return;
  end if;
  insert into public.notifications (user_id, profile_id, type, data)
  select u, p_profile, p_type, p_data
    from (select v_owner as u
          union
          select g.user_id from public.profile_guardians g where g.profile_id = p_profile) t;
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
  if not ((v_t.status = 'active' and v_t.listing_consent) or v_conv.id is not null) then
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

CREATE OR REPLACE FUNCTION public.get_contact_details(p_viewer uuid, p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_owner public.profiles; v_priv public.profile_private;
begin
  if not private.can_read_as(p_viewer) then raise exception 'not_authorized' using errcode = '42501'; end if;
  if not private.is_paid_or_bureau(p_viewer) then
    raise exception 'upgrade_required' using errcode = 'P0001', hint = 'standard';
  end if;
  if private.is_blocked_between(p_viewer, p_owner) or not exists (
       select 1 from public.contact_shares
        where owner_profile_id = p_owner and viewer_profile_id = p_viewer and status = 'approved') then
    raise exception 'contact_not_shared' using errcode = '42501';
  end if;
  select * into v_owner from public.profiles where id = p_owner;
  perform private.log_audit('contact_revealed', 'profile', p_owner::text, jsonb_build_object('viewer', p_viewer));
  if v_owner.source = 'bureau_offline' then
    return jsonb_build_object('via_bureau', true,
                              'bureau', coalesce(
                                (select jsonb_build_object('name', b.name, 'phone', b.phone, 'whatsapp', b.whatsapp,
                                                           'address', b.address, 'city', b.city)
                                   from public.bureaus b where b.id = v_owner.bureau_id and not b.is_platform),
                                (select value from public.app_settings where key = 'bureau_contact')));
  end if;
  select * into v_priv from public.profile_private where profile_id = p_owner;
  return jsonb_build_object('via_bureau', false, 'first_name', v_owner.first_name, 'last_name', v_priv.last_name,
                            'phone', v_priv.contact_phone, 'whatsapp', v_priv.whatsapp_number);
end $function$;

CREATE OR REPLACE FUNCTION public.request_contact(p_conversation uuid, p_from uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v public.conversations; v_owner uuid; v_id uuid;
begin
  v := private.get_conversation_for(p_conversation, p_from);
  if v.closed_at is not null then raise exception 'conversation_closed' using errcode = 'P0001'; end if;
  if not private.is_paid_or_bureau(p_from) then
    raise exception 'upgrade_required' using errcode = 'P0001', hint = 'standard';
  end if;
  v_owner := private.other_party(v, p_from);
  begin
    insert into public.contact_shares (owner_profile_id, viewer_profile_id, conversation_id)
    values (v_owner, p_from, p_conversation) returning id into v_id;
  exception when unique_violation then
    raise exception 'already_requested' using errcode = 'P0001';
  end;
  perform private.post_system_message(p_conversation, 'contact_requested', jsonb_build_object('request_id', v_id, 'by', p_from));
  perform private.notify_profile(v_owner, 'contact_requested', jsonb_build_object('request_id', v_id, 'conversation_id', p_conversation));
  return v_id;
end $function$;

drop function public.search_profiles(uuid, jsonb, integer, integer);
CREATE FUNCTION public.search_profiles(p_viewer uuid, p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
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

-- ================================================ members: Bureau rishtas ===
create function public.search_bureau_profiles(p_viewer uuid, p_filters jsonb default '{}'::jsonb,
                                              p_limit integer default 20, p_offset integer default 0)
returns table (profile_id uuid, public_code text, first_name text, age integer, height_cm smallint, city text,
               marital_status public.marital_status, education_level public.education_level, degree_title text,
               profession text, sect text, caste text, verification_level public.verification_level,
               match_score integer, has_display_photo boolean, interest_status public.interest_status,
               bureau_id uuid, bureau_name text, bureau_city text, bureau_code text, is_platform boolean)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_me      public.profiles;
  v_age_min int := (p_filters ->> 'age_min')::int;
  v_age_max int := (p_filters ->> 'age_max')::int;
  v_cities  text[] := array(select jsonb_array_elements_text(coalesce(p_filters -> 'cities', '[]')));
  v_sects   text[] := array(select jsonb_array_elements_text(coalesce(p_filters -> 'sects', '[]')));
  v_bureau  uuid := private.try_uuid(p_filters ->> 'bureau_id');
begin
  if not private.can_read_as(p_viewer) then raise exception 'not_authorized' using errcode = '42501'; end if;
  select * into v_me from public.profiles where id = p_viewer;
  if v_me.source <> 'self_registered' then raise exception 'not_authorized' using errcode = '42501'; end if;
  if v_me.status not in ('active', 'pending_review', 'paused') then
    raise exception 'profile_not_active' using errcode = 'P0001';
  end if;
  p_limit := least(greatest(p_limit, 1), 50);
  return query
  select c.id, c.public_code, c.first_name, private.age_years(c.date_of_birth), c.height_cm, c.city,
         c.marital_status, c.education_level, c.degree_title, c.profession, c.sect, c.caste, c.verification_level,
         private.mutual_score(m, mp, c, cp),
         exists (select 1 from public.profile_photos ph where ph.profile_id = c.id and ph.status = 'approved' and ph.is_display),
         (select i.status from public.interests i
           where (i.sender_profile_id = p_viewer and i.receiver_profile_id = c.id)
              or (i.sender_profile_id = c.id and i.receiver_profile_id = p_viewer)
           order by i.created_at desc limit 1),
         b.id, b.name, b.city, b.code, b.is_platform
    from public.profiles m
    join public.partner_preferences mp on mp.profile_id = m.id
    join public.profiles c on c.gender <> m.gender and c.source = 'bureau_offline'
    join public.partner_preferences cp on cp.profile_id = c.id
    join public.bureaus b on b.id = c.bureau_id and b.status = 'active'
   where m.id = p_viewer
     and c.status = 'active' and c.listing_consent
     and not private.is_blocked_between(m.id, c.id)
     and private.passes_dealbreakers(mp, c)
     and (v_age_min is null or private.age_years(c.date_of_birth) >= v_age_min)
     and (v_age_max is null or private.age_years(c.date_of_birth) <= v_age_max)
     and (cardinality(v_cities) = 0 or c.city = any (v_cities))
     and (cardinality(v_sects)  = 0 or c.sect = any (v_sects))
     and (v_bureau is null or b.id = v_bureau)
   order by private.mutual_score(m, mp, c, cp) desc, c.approved_at desc nulls last, c.id
   limit p_limit offset p_offset;
end $$;

-- ========================================================= bureau logins ===
create function private.require_bureau() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v uuid := private.my_bureau_id();
begin
  if v is null then raise exception 'not_authorized' using errcode = '42501'; end if;
  return v;
end $$;

-- The caller's bureau (null if this login is not a bureau login).
create function public.bureau_me() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
           'id', b.id, 'code', b.code, 'name', b.name, 'city', b.city, 'phone', b.phone, 'whatsapp', b.whatsapp,
           'address', b.address, 'is_platform', b.is_platform, 'share_numbers_with_bureaus', b.share_numbers_with_bureaus,
           'role', bm.role,
           'profiles_total', (select count(*) from public.profiles p where p.bureau_id = b.id and p.status <> 'deleted'),
           'profiles_active', (select count(*) from public.profiles p where p.bureau_id = b.id and p.status = 'active'))
    from public.bureau_members bm join public.bureaus b on b.id = bm.bureau_id
   where bm.user_id = auth.uid() and bm.is_active and b.status = 'active'
   limit 1
$$;

-- My profiles / other bureaus' profiles / all bureau profiles.
create function public.bureau_browse(p_scope text default 'all', p_bureau uuid default null,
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

-- Full details of a bureau profile, for a bureau login.
create function public.bureau_profile_detail(p_target uuid) returns jsonb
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

-- Directory of active bureaus (office contact is business information).
create function public.bureau_directory()
returns table (bureau_id uuid, code text, name text, city text, phone text, whatsapp text, is_platform boolean,
               active_profiles integer, is_mine boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare v_my uuid := private.require_bureau();
begin
  return query
  select b.id, b.code, b.name, b.city, b.phone, b.whatsapp, b.is_platform,
         (select count(*)::int from public.profiles p where p.bureau_id = b.id and p.status = 'active' and p.listing_consent),
         b.id = v_my
    from public.bureaus b where b.status = 'active'
   order by (b.id = v_my) desc, b.is_platform desc, b.name;
end $$;

-- Pending interests to, and conversations of, all of my bureau's profiles.
create function public.bureau_activity()
returns table (kind text, item_id uuid, my_profile_id uuid, my_code text, my_name text,
               other_profile_id uuid, other_code text, other_name text, other_age integer, other_city text,
               other_bureau_name text, status text, message text, at timestamptz, unread integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare v_my uuid := private.require_bureau();
begin
  return query
  select * from (
    select 'interest'::text, i.id, me.id, me.public_code, me.first_name,
           o.id, o.public_code, o.first_name, private.age_years(o.date_of_birth), o.city,
           (select b.name from public.bureaus b where b.id = o.bureau_id),
           i.status::text, i.message, i.created_at, 0
      from public.interests i
      join public.profiles me on me.id = i.receiver_profile_id and me.bureau_id = v_my
      join public.profiles o on o.id = i.sender_profile_id
     where i.status = 'pending' and not private.is_blocked_between(me.id, o.id)
    union all
    select 'chat'::text, c.id, me.id, me.public_code, me.first_name,
           o.id, o.public_code, o.first_name, private.age_years(o.date_of_birth), o.city,
           (select b.name from public.bureaus b where b.id = o.bureau_id),
           case when c.closed_at is null then c.stage::text else 'closed' end,
           (select m.body from public.messages m where m.conversation_id = c.id order by m.created_at desc limit 1),
           coalesce(c.last_message_at, c.created_at),
           (select count(*)::int from public.messages m
             where m.conversation_id = c.id and m.sender_profile_id is distinct from me.id
               and m.created_at > coalesce(case when c.profile_a = me.id then c.a_last_read_at else c.b_last_read_at end, '-infinity'))
      from public.conversations c
      join public.profiles me on me.id in (c.profile_a, c.profile_b) and me.bureau_id = v_my
      join public.profiles o on o.id = private.other_party(c, me.id)
  ) t
  order by 14 desc
  limit 300;
end $$;

-- Bureau adds a client itself (it confirms the client agreed to be listed).
create function public.bureau_create_profile(p_first_name text, p_gender public.gender, p_date_of_birth date,
                                             p_marital_status public.marital_status, p_children_count smallint,
                                             p_height_cm smallint, p_client_consent boolean) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_my uuid := private.require_bureau(); v_id uuid;
begin
  if not coalesce(p_client_consent, false) then raise exception 'consent_required' using errcode = 'P0001'; end if;
  if coalesce(trim(p_first_name), '') = '' or p_gender is null or p_date_of_birth is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform set_config('app.trusted', 'on', true);
  insert into public.profiles (source, bureau_id, owner_user_id, managed_by, status, first_name, gender, date_of_birth,
                               marital_status, children_count, height_cm,
                               listing_consent, listing_consent_by, listing_consent_at)
  values ('bureau_offline', v_my, null, 'bureau', 'draft', trim(p_first_name), p_gender, p_date_of_birth,
          coalesce(p_marital_status, 'never_married'), coalesce(p_children_count, 0), p_height_cm,
          true, auth.uid(), now())
  returning id into v_id;
  perform set_config('app.trusted', 'off', true);
  perform private.log_audit('bureau_profile_created', 'profile', v_id::text, jsonb_build_object('bureau_id', v_my));
  return v_id;
end $$;

-- ------------------------------------------------- "Add member" links ----
create function private.new_invite_code() returns text
language plpgsql volatile security definer set search_path = public, extensions, pg_temp as $$
declare
  a constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  b bytea := extensions.gen_random_bytes(12);
  s text := '';
begin
  for i in 0..11 loop s := s || substr(a, (get_byte(b, i) % 31) + 1, 1); end loop;
  return s;
end $$;

create function private.norm_invite_code(p text) returns text
language sql immutable as $$ select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) $$;

create function public.bureau_create_invite(p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_my uuid := private.require_bureau(); v_inv public.bureau_invites;
begin
  if (select count(*) from public.bureau_invites where bureau_id = v_my and created_at > now() - interval '24 hours') >= 100 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;
  loop
    begin
      insert into public.bureau_invites (bureau_id, code, note, created_by)
      values (v_my, private.new_invite_code(), nullif(trim(p_note), ''), auth.uid())
      returning * into v_inv;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  return jsonb_build_object('id', v_inv.id, 'code', v_inv.code, 'expires_at', v_inv.expires_at);
end $$;

create function public.bureau_revoke_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_my uuid := private.require_bureau();
begin
  update public.bureau_invites set revoked_at = now()
   where id = p_invite and bureau_id = v_my and used_at is null and revoked_at is null;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $$;

-- What a link is for (shown on the join page before the client fills in anything).
create function public.bureau_invite_info(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.bureau_invites; v_b public.bureaus;
begin
  select * into v from public.bureau_invites where code = private.norm_invite_code(p_code);
  if v.id is null then return jsonb_build_object('valid', false, 'reason', 'not_found'); end if;
  select * into v_b from public.bureaus where id = v.bureau_id;
  return jsonb_build_object(
    'valid', v.used_at is null and v.revoked_at is null and v.expires_at > now() and v_b.status = 'active',
    'reason', case when v.used_at is not null then 'used' when v.revoked_at is not null then 'revoked'
                   when v.expires_at <= now() then 'expired' when v_b.status <> 'active' then 'revoked' end,
    'bureau_name', v_b.name, 'bureau_city', v_b.city);
end $$;

-- The client creates their profile through the link. It belongs to that bureau
-- (and is managed by it). The link works once.
create function public.bureau_invite_create_profile(p_code text, p_first_name text, p_gender public.gender,
                                                    p_date_of_birth date, p_marital_status public.marital_status,
                                                    p_children_count smallint, p_height_cm smallint) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.bureau_invites; v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authorized' using errcode = '42501'; end if;
  if private.my_bureau_id() is not null then raise exception 'not_authorized' using errcode = '42501'; end if;
  select * into v from public.bureau_invites where code = private.norm_invite_code(p_code) for update;
  if v.id is null or v.used_at is not null or v.revoked_at is not null or v.expires_at <= now()
     or not exists (select 1 from public.bureaus where id = v.bureau_id and status = 'active') then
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

-- ----------------------------------------------------- bureau settings ----
create function public.bureau_update(p_name text, p_city text, p_phone text, p_whatsapp text, p_address text,
                                     p_share_numbers boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_my uuid := private.require_bureau();
begin
  if not private.is_bureau_owner() then raise exception 'not_authorized' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then raise exception 'invalid_input' using errcode = '22023'; end if;
  update public.bureaus set name = trim(p_name), city = nullif(trim(p_city), ''), phone = nullif(trim(p_phone), ''),
         whatsapp = nullif(trim(p_whatsapp), ''), address = nullif(trim(p_address), ''),
         share_numbers_with_bureaus = coalesce(p_share_numbers, false)
   where id = v_my;
end $$;

create function public.bureau_add_member(p_email text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_my uuid := private.require_bureau(); v_user uuid;
begin
  if not private.is_bureau_owner() then raise exception 'not_authorized' using errcode = '42501'; end if;
  select id into v_user from public.app_users where lower(email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'account_not_found' using errcode = 'P0002', hint = 'Ask them to sign up on Zaujyn first with this email.';
  end if;
  if exists (select 1 from public.bureau_members where user_id = v_user) then
    raise exception 'already_in_bureau' using errcode = 'P0001';
  end if;
  insert into public.bureau_members (bureau_id, user_id, role) values (v_my, v_user, 'staff');
  perform private.log_audit('bureau_member_added', 'bureau', v_my::text, jsonb_build_object('user_id', v_user));
end $$;

create function public.bureau_remove_member(p_user uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_my uuid := private.require_bureau();
begin
  if not private.is_bureau_owner() then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'cannot_change_self' using errcode = 'P0001'; end if;
  delete from public.bureau_members where bureau_id = v_my and user_id = p_user;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $$;

create function public.bureau_team()
returns table (user_id uuid, full_name text, email text, role text, is_active boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare v_my uuid := private.require_bureau();
begin
  return query select u.id, u.full_name, u.email, bm.role, bm.is_active, bm.created_at
    from public.bureau_members bm join public.app_users u on u.id = bm.user_id
   where bm.bureau_id = v_my order by bm.role, bm.created_at;
end $$;

-- ----------------------------------------------------------- super admin ----
create function public.admin_create_bureau(p_name text, p_city text, p_phone text, p_whatsapp text, p_address text,
                                           p_owner_email text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid; v_id uuid;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  if char_length(trim(coalesce(p_name, ''))) < 2 then raise exception 'invalid_input' using errcode = '22023'; end if;
  select id into v_user from public.app_users where lower(email) = lower(trim(p_owner_email));
  if v_user is null then
    raise exception 'account_not_found' using errcode = 'P0002', hint = 'The bureau owner must sign up on Zaujyn first with this email.';
  end if;
  if exists (select 1 from public.bureau_members where user_id = v_user) then
    raise exception 'already_in_bureau' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.staff_members where user_id = v_user and is_active) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'A Zaujyn staff login cannot also be a bureau login.';
  end if;
  insert into public.bureaus (name, city, phone, whatsapp, address, created_by)
  values (trim(p_name), nullif(trim(p_city), ''), nullif(trim(p_phone), ''), nullif(trim(p_whatsapp), ''),
          nullif(trim(p_address), ''), auth.uid())
  returning id into v_id;
  insert into public.bureau_members (bureau_id, user_id, role) values (v_id, v_user, 'owner');
  perform private.log_audit('bureau_created', 'bureau', v_id::text, jsonb_build_object('name', p_name, 'owner', v_user));
  return v_id;
end $$;

create function public.admin_set_bureau_status(p_bureau uuid, p_status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  if p_status not in ('active', 'suspended') then raise exception 'invalid_input' using errcode = '22023'; end if;
  update public.bureaus set status = p_status where id = p_bureau and not is_platform;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.log_audit('bureau_status_changed', 'bureau', p_bureau::text, jsonb_build_object('status', p_status));
end $$;

create function public.admin_list_bureaus()
returns table (bureau_id uuid, code text, name text, city text, phone text, whatsapp text, status text, is_platform boolean,
               owner_email text, logins integer, profiles_total integer, profiles_active integer, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
  perform private.require_staff(null);
  return query
  select b.id, b.code, b.name, b.city, b.phone, b.whatsapp, b.status, b.is_platform,
         (select u.email from public.bureau_members bm join public.app_users u on u.id = bm.user_id
           where bm.bureau_id = b.id and bm.role = 'owner' limit 1),
         (select count(*)::int from public.bureau_members bm where bm.bureau_id = b.id),
         (select count(*)::int from public.profiles p where p.bureau_id = b.id and p.status <> 'deleted'),
         (select count(*)::int from public.profiles p where p.bureau_id = b.id and p.status = 'active'),
         b.created_at
    from public.bureaus b order by b.is_platform desc, b.created_at;
end $$;

-- --------------------------------------------------------------- grants ----
do $$
declare f text;
begin
  foreach f in array array[
    'public.search_profiles(uuid, jsonb, integer, integer)',
    'public.search_bureau_profiles(uuid, jsonb, integer, integer)', 'public.bureau_me()',
    'public.bureau_browse(text, uuid, jsonb, integer, integer)', 'public.bureau_profile_detail(uuid)',
    'public.bureau_directory()', 'public.bureau_activity()',
    'public.bureau_create_profile(text, public.gender, date, public.marital_status, smallint, smallint, boolean)',
    'public.bureau_create_invite(text)', 'public.bureau_revoke_invite(uuid)', 'public.bureau_invite_info(text)',
    'public.bureau_invite_create_profile(text, text, public.gender, date, public.marital_status, smallint, smallint)',
    'public.bureau_update(text, text, text, text, text, boolean)', 'public.bureau_add_member(text)',
    'public.bureau_remove_member(uuid)', 'public.bureau_team()',
    'public.admin_create_bureau(text, text, text, text, text, text)', 'public.admin_set_bureau_status(uuid, text)',
    'public.admin_list_bureaus()']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  foreach f in array array[
    'private.my_bureau_id()', 'private.is_bureau_owner()', 'private.is_partner_bureau_profile(uuid)',
    'private.is_bureau_manager(uuid)', 'private.can_edit_profile(uuid)', 'private.require_bureau()',
    'private.new_invite_code()', 'private.norm_invite_code(text)']
  loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
