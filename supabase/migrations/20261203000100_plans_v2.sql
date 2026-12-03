-- ============================================================================
-- PLANS V2 (December 2026)
--   Free      0            view all profiles (text), reply to interests. No pictures.
--   Standard  10,000 / yr   display pictures, interests, chat, real photos on request,
--                           numbers when both agree.
--   Premium   1,00,000 / yr everything + phone numbers of members who allow it
--                           (viewer must be CNIC-verified; every view is logged and
--                           the member is told).
--   Bureau verification 30,000 add-on (Standard/Premium only): Zaujyn's bureau
--                           verifies the other family and handles the rishta.
-- Basic (4,000) is retired: hidden from sale, existing subscriptions keep working.
-- Display picture: any decent picture (staff-checked), shown to paid members
-- without asking. All other photos stay private until shared.
-- ============================================================================

alter table public.plans drop constraint plans_id_check;
alter table public.plans add constraint plans_id_check
  check (id in ('free', 'basic', 'standard', 'premium', 'bureau_service'));
alter table public.plans add column is_addon boolean not null default false;

update public.plans set rank = 3, price_pkr = 100000, duration_days = 365, daily_interest_limit = 50,
  features = '["Everything in Standard", "See phone numbers of members who allow it", "Top of search results", "CNIC verification needed to view numbers"]'
 where id = 'premium';
update public.plans set is_active = false where id = 'basic';
update public.plans set features = '["Create your rishta profile", "View all profiles", "Reply to interests sent to you"]'
 where id = 'free';
insert into public.plans (id, rank, name_en, name_ur, price_pkr, duration_days, daily_interest_limit, features) values
  ('standard', 2, 'Standard', 'اسٹینڈرڈ', 10000, 365, 20,
   '["See display pictures", "Send interests and chat", "Request real photos", "Exchange numbers when both agree", "Add Zaujyn bureau verification"]');
insert into public.plans (id, rank, name_en, name_ur, price_pkr, duration_days, daily_interest_limit, features, is_addon) values
  ('bureau_service', 10, 'Bureau verification', 'بیورو تصدیق', 30000, 365, 0,
   '["Zaujyn bureau verifies the other family", "Our team handles the rishta process", "For Standard and Premium members"]', true);

-- Display picture: at most one per profile.
alter table public.profile_photos add column is_display boolean not null default false;
create unique index profile_photos_one_display on public.profile_photos (profile_id) where is_display;

-- Opt-in for Premium members to see this profile's number directly (off by default).
alter table public.profiles add column show_number_to_premium boolean not null default false;

-- Every number a Premium member views (audit, daily limit, refund rule).
create table public.number_views (
  id                bigint generated always as identity primary key,
  viewer_profile_id uuid not null references public.profiles (id) on delete cascade,
  owner_profile_id  uuid not null references public.profiles (id) on delete cascade,
  viewed_by         uuid references public.app_users (id) on delete set null,
  created_at        timestamptz not null default now()
);
create index number_views_viewer_idx on public.number_views (viewer_profile_id, created_at desc);
create index number_views_owner_idx  on public.number_views (owner_profile_id, created_at desc);
alter table public.number_views enable row level security;
create policy number_views_read on public.number_views for select to authenticated
  using (private.can_view_own_profile(viewer_profile_id) or private.can_view_own_profile(owner_profile_id));
revoke all on public.number_views from anon, authenticated;
grant select on public.number_views to authenticated;
grant select, insert, update, delete on public.number_views to service_role;

drop function public.search_profiles(uuid, jsonb, integer, integer);
CREATE OR REPLACE FUNCTION private.profile_tier(p_profile uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce((
    select s.plan_id
      from public.subscriptions s
      join public.plans pl on pl.id = s.plan_id and not pl.is_addon
     where s.profile_id = p_profile
       and s.cancelled_at is null
       and now() >= s.starts_at and now() < s.ends_at
     order by pl.rank desc
     limit 1), 'free')
$function$;

CREATE FUNCTION public.search_profiles(p_viewer uuid, p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS TABLE(profile_id uuid, public_code text, first_name text, age integer, height_cm smallint, city text, country text, marital_status marital_status, education_level education_level, degree_title text, profession text, sect text, caste text, mother_tongue text, socioeconomic_class socioeconomic_class, religiosity religiosity, verification_level verification_level, match_score integer, is_premium boolean, is_featured boolean, has_photos boolean, interest_status interest_status, is_limited_preview boolean, has_display_photo boolean)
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
    exists (select 1 from public.profile_photos ph where ph.profile_id = c.id and ph.status = 'approved' and ph.is_display)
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

  if not ((v_t.status = 'active' and v_t.listing_consent) or v_conv.id is not null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select * into v_mp from public.partner_preferences where profile_id = p_viewer;
  select * into v_tp from public.partner_preferences where profile_id = p_target;

  return jsonb_build_object(
    'profile_id', v_t.id, 'public_code', v_t.public_code, 'first_name', v_t.first_name,
    'managed_by', v_t.managed_by, 'is_bureau_client', v_t.source = 'bureau_offline',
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
  if v_to.id is null or v_to.status <> 'active' or not v_to.listing_consent or v_to.gender = v_from.gender
     or private.is_blocked_between(p_from, p_to) then
    raise exception 'not_found' using errcode = 'P0002';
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
  if private.tier_rank(p_viewer) < 1 then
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
                              'bureau', (select value from public.app_settings where key = 'bureau_contact'));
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
  if private.tier_rank(p_from) < 1 then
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

CREATE OR REPLACE FUNCTION public.get_photo_paths(p_owner uuid, p_viewer uuid DEFAULT NULL::uuid)
 RETURNS TABLE(photo_id uuid, storage_path text, is_primary boolean, sort_order smallint, status review_status)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  if p_viewer is null then
    if not (private.can_read_as(p_owner) or private.is_staff()) then
      raise exception 'not_authorized' using errcode = '42501';
    end if;
    return query select id, storage_path, is_primary, sort_order, status
                   from public.profile_photos where profile_id = p_owner and status <> 'rejected'
                  order by is_primary desc, sort_order;
    return;
  end if;
  if not private.can_read_as(p_viewer) then raise exception 'not_authorized' using errcode = '42501'; end if;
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
  if p_receipt_path is null or p_receipt_path not like p_profile::text || '/%' then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Receipt upload is required.';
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

CREATE OR REPLACE FUNCTION public.my_entitlements(p_profile uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_tier text; v_plan public.plans; v_sent int; v_ends timestamptz;
begin
  if not private.can_read_as(p_profile) then raise exception 'not_authorized' using errcode = '42501'; end if;
  v_tier := private.profile_tier(p_profile);
  select * into v_plan from public.plans where id = v_tier;
  select count(*) into v_sent from public.interests
   where sender_profile_id = p_profile and created_at > now() - interval '24 hours';
  select max(ends_at) into v_ends from public.subscriptions
   where profile_id = p_profile and plan_id = v_tier and cancelled_at is null and ends_at > now();
  return jsonb_build_object(
    'tier', v_tier,
    'member_code', (select public_code from public.profiles where id = p_profile),
    'can_see_display_photos', v_plan.rank >= 1,
    'can_view_numbers_directly', v_tier = 'premium',
    'cnic_verified', (select verification_level >= 'cnic' from public.profiles where id = p_profile),
    'has_bureau_service', exists (select 1 from public.subscriptions s join public.plans pl on pl.id = s.plan_id and pl.is_addon
                                   where s.profile_id = p_profile and s.cancelled_at is null and now() between s.starts_at and s.ends_at),
    'bureau_service_ends_at', (select max(s.ends_at) from public.subscriptions s join public.plans pl on pl.id = s.plan_id and pl.is_addon
                                where s.profile_id = p_profile and s.cancelled_at is null and s.ends_at > now()),
    'plan_ends_at', v_ends,
    'daily_interest_limit', v_plan.daily_interest_limit,
    'interests_sent_24h', v_sent,
    'can_browse_full_profiles', true,
    'can_send_interest', v_plan.rank >= 1,
    'can_start_chat', v_plan.rank >= 1,
    'can_reply_to_interests', true,
    'can_request_photos', v_plan.rank >= 1,
    'can_unlock_contacts', v_plan.rank >= 1,
    'has_bureau_assistance', v_tier = 'premium'
  );
end $function$;

-- Premium: see the number of a member who allows it. Viewer must be CNIC-verified.
-- Limit: 30 different members per 24 hours. The member is notified.
create function public.premium_view_number(p_viewer uuid, p_owner uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me public.profiles; v_o public.profiles; v_priv public.profile_private; v_n int;
begin
  perform private.require_manage(p_viewer);
  select * into v_me from public.profiles where id = p_viewer;
  select * into v_o from public.profiles where id = p_owner;
  if v_me.status <> 'active' then raise exception 'profile_not_active' using errcode = 'P0001'; end if;
  if private.profile_tier(p_viewer) <> 'premium' then
    raise exception 'upgrade_required' using errcode = 'P0001', hint = 'premium';
  end if;
  if v_me.verification_level < 'cnic' then
    raise exception 'cnic_required' using errcode = 'P0001';
  end if;
  if v_o.id is null or v_o.status <> 'active' or not v_o.listing_consent or v_o.gender = v_me.gender
     or private.is_blocked_between(p_viewer, p_owner) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_o.source <> 'self_registered' or not v_o.show_number_to_premium then
    raise exception 'number_not_shared' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.number_views where viewer_profile_id = p_viewer and owner_profile_id = p_owner) then
    select count(distinct owner_profile_id) into v_n from public.number_views
     where viewer_profile_id = p_viewer and created_at > now() - interval '24 hours';
    if v_n >= 30 then raise exception 'daily_limit_reached' using errcode = 'P0001'; end if;
    perform private.notify_profile(p_owner, 'number_viewed', jsonb_build_object('by_profile_id', p_viewer, 'by_code', v_me.public_code));
  end if;
  insert into public.number_views (viewer_profile_id, owner_profile_id, viewed_by) values (p_viewer, p_owner, auth.uid());
  select * into v_priv from public.profile_private where profile_id = p_owner;
  return jsonb_build_object('first_name', v_o.first_name, 'last_name', v_priv.last_name,
                            'phone', v_priv.contact_phone, 'whatsapp', v_priv.whatsapp_number);
end $$;

revoke execute on function public.premium_view_number(uuid, uuid) from public, anon;
grant execute on function public.premium_view_number(uuid, uuid) to authenticated;
revoke execute on function public.search_profiles(uuid, jsonb, integer, integer) from public, anon;
grant execute on function public.search_profiles(uuid, jsonb, integer, integer) to authenticated;
