-- Staff panel phase 2: a members list with full filters, paging, sorting, tick-many actions and Excel
-- download, and a page for each bureau (profiles, team, share link, numbers, notes, history, edit).

-- ------------------------------------------------------------------ notes on bureaus ----
create table if not exists public.bureau_notes (
  id         uuid primary key default gen_random_uuid(),
  bureau_id  uuid not null references public.bureaus (id) on delete cascade,
  author_id  uuid references public.app_users (id) on delete set null,
  body       text not null check (char_length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists bureau_notes_bureau_idx on public.bureau_notes (bureau_id, created_at desc);
alter table public.bureau_notes enable row level security;
revoke all on public.bureau_notes from anon, authenticated;
grant select, insert, update, delete on public.bureau_notes to service_role;
-- read and written only through the functions below (super admin)

create index if not exists profiles_created_idx on public.profiles (created_at desc);
create index if not exists profiles_bureau_status_idx on public.profiles (bureau_id, status);

-- ------------------------------------------------------------------ members search ----
-- p_f keys (all optional): q, status, gender, source, age_min, age_max, city, sect, caste, education_min,
-- marital_status, plan (free|basic|premium|paid), verification (none|phone|cnic|bureau|any), bureau ('none' or
-- a bureau id), joined_from, joined_to (dates), active ('7'|'30'|'90' days | 'inactive30' | 'inactive90' | 'never'),
-- photo ('none'|'pending'|'approved'), featured (true/false), managed_by.
-- p_sort: newest | oldest | active | name | age_young | age_old | code.
create or replace function public.admin_search_members(p_f jsonb default '{}', p_sort text default 'newest',
                                                       p_limit int default 50, p_offset int default 0,
                                                       p_export boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_owner boolean := private.is_super_admin();
  v_q text := nullif(trim(coalesce(p_f ->> 'q', '')), '');
  v_digits text;
  v_limit int;
  v_total int;
  v_items jsonb;
  v_today date := (now() at time zone 'Asia/Karachi')::date;
  v_edu_rank int;
begin
  perform private.require_staff(null);
  if p_export then
    if not v_owner then raise exception 'not_authorized' using errcode = '42501'; end if;
    v_limit := least(greatest(coalesce(p_limit, 5000), 1), 5000);
  else
    v_limit := least(greatest(coalesce(p_limit, 50), 1), 200);
  end if;
  if coalesce(p_sort, 'newest') not in ('newest', 'oldest', 'active', 'name', 'age_young', 'age_old', 'code') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_digits := case when v_q ~ '^\+?[0-9 -]{6,}$' then right(regexp_replace(v_q, '\D', '', 'g'), 10) end;
  if p_f ? 'education_min' and nullif(p_f ->> 'education_min', '') is not null then
    select array_position(enum_range(null::public.education_level)::text[], p_f ->> 'education_min') into v_edu_rank;
  end if;

  with ms as (
    select p.id, lower(p.first_name) sort_key,
         case when p_sort = 'active' then greatest(p.last_active_at, au.last_sign_in_at) else p.created_at end sort_ts,
         nullif(regexp_replace(p.public_code, '\D', '', 'g'), '')::bigint sort_n
    from public.profiles p
    left join public.app_users u on u.id = p.owner_user_id
    left join auth.users au on au.id = p.owner_user_id
   where (case when nullif(p_f ->> 'status', '') is null then p.status <> 'deleted'
               else p.status::text = p_f ->> 'status' end)
     and (nullif(p_f ->> 'gender', '') is null or p.gender::text = p_f ->> 'gender')
     and (nullif(p_f ->> 'source', '') is null or p.source::text = p_f ->> 'source')
     and (nullif(p_f ->> 'managed_by', '') is null or p.managed_by::text = p_f ->> 'managed_by')
     and (nullif(p_f ->> 'marital_status', '') is null or p.marital_status::text = p_f ->> 'marital_status')
     and (nullif(p_f ->> 'city', '') is null or lower(p.city) = lower(p_f ->> 'city'))
     and (nullif(p_f ->> 'sect', '') is null or lower(p.sect) = lower(p_f ->> 'sect'))
     and (nullif(p_f ->> 'caste', '') is null or lower(p.caste) like '%' || lower(p_f ->> 'caste') || '%')
     and (v_edu_rank is null or (p.education_level is not null
           and array_position(enum_range(null::public.education_level)::text[], p.education_level::text) >= v_edu_rank))
     and (nullif(p_f ->> 'age_min', '') is null
          or p.date_of_birth <= (v_today - make_interval(years => (p_f ->> 'age_min')::int)))
     and (nullif(p_f ->> 'age_max', '') is null
          or p.date_of_birth > (v_today - make_interval(years => (p_f ->> 'age_max')::int + 1)))
     and (nullif(p_f ->> 'joined_from', '') is null or (p.created_at at time zone 'Asia/Karachi')::date >= (p_f ->> 'joined_from')::date)
     and (nullif(p_f ->> 'joined_to', '') is null or (p.created_at at time zone 'Asia/Karachi')::date <= (p_f ->> 'joined_to')::date)
     and (nullif(p_f ->> 'featured', '') is null or p.is_featured = (p_f ->> 'featured')::boolean)
     and (case coalesce(p_f ->> 'verification', '')
            when 'any' then p.verification_level <> 'none'
            when 'none' then p.verification_level = 'none'
            when '' then true
            else p.verification_level::text = p_f ->> 'verification' end)
     and (case coalesce(p_f ->> 'plan', '')
            when 'paid' then private.profile_tier(p.id) <> 'free'
            when '' then true
            else private.profile_tier(p.id) = p_f ->> 'plan' end)
     and (case coalesce(p_f ->> 'bureau', '')
            when '' then true
            when 'none' then p.bureau_id is null
            else p.bureau_id::text = p_f ->> 'bureau' end)
     and (case coalesce(p_f ->> 'photo', '')
            when '' then true
            when 'none' then not exists (select 1 from public.profile_photos ph where ph.profile_id = p.id)
            when 'pending' then exists (select 1 from public.profile_photos ph where ph.profile_id = p.id and ph.status = 'pending')
            when 'approved' then exists (select 1 from public.profile_photos ph where ph.profile_id = p.id and ph.status = 'approved')
            else true end)
     and (case coalesce(p_f ->> 'active', '')
            when '' then true
            when 'never' then greatest(p.last_active_at, au.last_sign_in_at) is null
            when 'inactive30' then coalesce(greatest(p.last_active_at, au.last_sign_in_at), p.created_at) < now() - interval '30 days'
            when 'inactive90' then coalesce(greatest(p.last_active_at, au.last_sign_in_at), p.created_at) < now() - interval '90 days'
            else greatest(p.last_active_at, au.last_sign_in_at) >= now() - make_interval(days => (p_f ->> 'active')::int) end)
     and (v_q is null
          or p.first_name ilike '%' || v_q || '%'
          or p.public_code ilike '%' || v_q || '%'
          or p.city ilike '%' || v_q || '%'
          or p.legacy_ref ilike '%' || v_q || '%'
          or (v_owner and position('@' in v_q) > 0 and coalesce(u.email, au.email) ilike '%' || v_q || '%')
          or (v_owner and v_digits is not null and length(v_digits) >= 6
              and (coalesce(u.phone, au.phone) like '%' || v_digits || '%'
                   or exists (select 1 from public.profile_private pp where pp.profile_id = p.id
                                and regexp_replace(coalesce(pp.contact_phone, ''), '\D', '', 'g') like '%' || v_digits || '%'))))
  )
  select (select count(*) from ms), coalesce((select jsonb_agg(x.j order by x.rn) from (
    select pg.rn,
           jsonb_build_object(
             'id', p.id, 'public_code', p.public_code, 'first_name', p.first_name,
             'last_name', case when v_owner then pp.last_name end,
             'gender', p.gender, 'date_of_birth', p.date_of_birth,
             'age', extract(year from age(v_today, p.date_of_birth))::int,
             'city', p.city, 'sect', p.sect, 'caste', p.caste, 'education_level', p.education_level,
             'profession', p.profession, 'marital_status', p.marital_status, 'height_cm', p.height_cm,
             'status', p.status, 'source', p.source, 'managed_by', p.managed_by,
             'verification_level', p.verification_level, 'listing_consent', p.listing_consent, 'is_featured', p.is_featured,
             'plan', private.profile_tier(p.id),
             'bureau', case when b.id is not null then jsonb_build_object('id', b.id, 'name', b.name, 'code', b.code) end,
             'created_at', p.created_at,
             'last_active_at', greatest(p.last_active_at, au.last_sign_in_at),
             'photo', (select ph.storage_path from public.profile_photos ph where ph.profile_id = p.id
                        order by ph.is_display desc, (ph.status = 'approved') desc, ph.sort_order, ph.created_at limit 1),
             'photos', (select count(*) from public.profile_photos ph where ph.profile_id = p.id),
             'photos_pending', (select count(*) from public.profile_photos ph where ph.profile_id = p.id and ph.status = 'pending'),
             'email', case when v_owner then coalesce(u.email, au.email) end,
             'phone', case when v_owner then coalesce(u.phone, au.phone) end,
             'contact_phone', case when v_owner then pp.contact_phone end,
             'login_blocked', coalesce(u.is_banned, false)) j
      from (select m.id, row_number() over (order by
             case when p_sort in ('newest', 'active') then m.sort_ts end desc nulls last,
             case when p_sort = 'oldest' then m.sort_ts end asc,
             case when p_sort = 'name' then m.sort_key end asc,
             case when p_sort = 'age_young' then p.date_of_birth end desc,
             case when p_sort = 'age_old' then p.date_of_birth end asc,
             case when p_sort = 'code' then m.sort_n end asc,
             p.created_at desc, p.id) rn
              from ms m join public.profiles p on p.id = m.id
             order by rn
            offset greatest(coalesce(p_offset, 0), 0) limit v_limit) pg
      join public.profiles p on p.id = pg.id
      left join public.app_users u on u.id = p.owner_user_id
      left join auth.users au on au.id = p.owner_user_id
      left join public.bureaus b on b.id = p.bureau_id
      left join public.profile_private pp on pp.profile_id = p.id) x), '[]')
    into v_total, v_items;

  if p_export then
    perform private.log_audit('members_exported', 'members', null,
                              jsonb_build_object('filters', p_f, 'rows', jsonb_array_length(v_items)));
  end if;
  return jsonb_build_object('total', v_total, 'items', v_items);
end $$;
revoke all on function public.admin_search_members(jsonb, text, int, int, boolean) from public, anon;
grant execute on function public.admin_search_members(jsonb, text, int, int, boolean) to authenticated;

-- Values for the filter drop-downs (cities, sects, castes in use).
create or replace function public.admin_member_filter_options() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_staff(null);
  return jsonb_build_object(
    'cities', coalesce((select jsonb_agg(c order by n desc, c) from (
                select lower(city) c, count(*) n from public.profiles where city is not null and status <> 'deleted'
                 group by 1 limit 200) s), '[]'),
    'sects', coalesce((select jsonb_agg(c order by n desc, c) from (
                select lower(sect) c, count(*) n from public.profiles where sect is not null and status <> 'deleted'
                 group by 1 limit 100) s), '[]'),
    'castes', coalesce((select jsonb_agg(c order by n desc, c) from (
                select lower(caste) c, count(*) n from public.profiles where caste is not null and status <> 'deleted'
                 group by 1 limit 300) s), '[]'),
    'bureaus', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'code', code) order by is_platform desc, name)
                from public.bureaus where status <> 'rejected'), '[]'));
end $$;
revoke all on function public.admin_member_filter_options() from public, anon;
grant execute on function public.admin_member_filter_options() to authenticated;

-- ------------------------------------------------------------------ tick-many actions ----
-- p_action: suspend | reactivate | pause | feature | unfeature | note | delete (super admin) | grant_plan (super admin;
-- p_value = 'basic:30' plan and days). Own-bureau profiles are skipped for staff who aren't super admins.
create or replace function public.admin_bulk_profiles(p_ids uuid[], p_action text, p_reason text default null,
                                                      p_value text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_owner boolean := private.is_super_admin();
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_id uuid; v_p public.profiles; v_done int := 0; v_skipped jsonb := '[]'; v_why text;
  v_plan text; v_days int;
begin
  perform private.require_staff(array['verifier', 'matchmaker']::public.staff_role[]);
  if p_ids is null or cardinality(p_ids) = 0 then raise exception 'invalid_input' using errcode = '22023', hint = 'Tick at least one member.'; end if;
  if cardinality(p_ids) > 200 then raise exception 'invalid_input' using errcode = '22023', hint = 'At most 200 at a time.'; end if;
  if p_action not in ('suspend', 'reactivate', 'pause', 'feature', 'unfeature', 'note', 'delete', 'grant_plan') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_action in ('delete', 'grant_plan') and not v_owner then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_action in ('suspend', 'delete', 'note', 'grant_plan') and (v_reason is null or char_length(v_reason) < 3) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Please write a reason (at least 3 letters).';
  end if;
  if p_action = 'grant_plan' then
    v_plan := split_part(coalesce(p_value, ''), ':', 1);
    v_days := nullif(split_part(coalesce(p_value, ''), ':', 2), '')::int;
    if v_plan not in (select id from public.plans where id <> 'free') or v_days is null or v_days not between 1 and 730 then
      raise exception 'invalid_input' using errcode = '22023', hint = 'Choose a plan and 1–730 days.';
    end if;
  end if;

  foreach v_id in array (select array_agg(distinct x) from unnest(p_ids) x) loop
    v_why := null;
    select * into v_p from public.profiles where id = v_id for update;
    if v_p.id is null then v_why := 'not found';
    elsif not v_owner and v_id in (select public.staff_own_profile_ids()) then v_why := 'your own bureau';
    elsif p_action = 'suspend' and v_p.status in ('suspended', 'deleted') then v_why := 'already ' || v_p.status;
    elsif p_action = 'reactivate' and (v_p.status not in ('suspended', 'paused') or v_p.approved_at is null) then
      v_why := case when v_p.approved_at is null then 'never approved' else 'not suspended or paused' end;
    elsif p_action = 'pause' and v_p.status <> 'active' then v_why := 'not live';
    elsif p_action = 'delete' and v_p.status = 'deleted' then v_why := 'already deleted';
    elsif p_action in ('feature', 'unfeature') and v_p.is_featured = (p_action = 'feature') then v_why := 'no change';
    end if;
    if v_why is not null then
      v_skipped := v_skipped || jsonb_build_object('id', v_id, 'code', v_p.public_code, 'why', v_why);
      continue;
    end if;

    if p_action in ('suspend', 'reactivate', 'pause', 'delete') then
      update public.profiles
         set status = case p_action when 'suspend' then 'suspended' when 'reactivate' then 'active'
                                    when 'pause' then 'paused' else 'deleted' end::public.profile_status
       where id = v_id;
      if p_action = 'suspend' then
        perform private.notify_profile(v_id, 'profile_suspended', jsonb_build_object('reason', v_reason));
      end if;
      perform private.log_audit('profile_status_changed', 'profile', v_id::text,
        jsonb_build_object('from', v_p.status,
                           'to', case p_action when 'suspend' then 'suspended' when 'reactivate' then 'active'
                                               when 'pause' then 'paused' else 'deleted' end,
                           'reason', v_reason, 'bulk', true));
    elsif p_action in ('feature', 'unfeature') then
      perform set_config('app.edit_reason', coalesce(v_reason, case when p_action = 'feature' then 'Featured' else 'Not featured' end), true);
      update public.profiles set is_featured = (p_action = 'feature') where id = v_id;
      perform set_config('app.edit_reason', '', true);
    elsif p_action = 'note' then
      insert into public.profile_notes (profile_id, author_id, body) values (v_id, auth.uid(), v_reason);
      perform private.log_audit('note_added', 'profile', v_id::text, jsonb_build_object('bulk', true));
    elsif p_action = 'grant_plan' then
      insert into public.subscriptions (profile_id, plan_id, starts_at, ends_at, granted_by, note)
      values (v_id, v_plan, now(), now() + make_interval(days => v_days), auth.uid(), v_reason);
      perform private.log_audit('subscription_granted', 'profile', v_id::text,
        jsonb_build_object('plan', v_plan, 'days', v_days, 'note', v_reason, 'bulk', true));
    end if;
    v_done := v_done + 1;
  end loop;
  return jsonb_build_object('done', v_done, 'skipped', v_skipped);
end $$;
revoke all on function public.admin_bulk_profiles(uuid[], text, text, text) from public, anon;
grant execute on function public.admin_bulk_profiles(uuid[], text, text, text) to authenticated;

-- ------------------------------------------------------------------ bureau page ----
create or replace function public.admin_bureau_detail(p_bureau uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare b public.bureaus; a public.bureau_applications;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  select * into b from public.bureaus where id = p_bureau;
  if b.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into a from public.bureau_applications where bureau_id = p_bureau;
  return jsonb_build_object(
    'bureau', jsonb_build_object('id', b.id, 'code', b.code, 'name', b.name, 'city', b.city, 'phone', b.phone,
                'whatsapp', b.whatsapp, 'address', b.address, 'status', b.status, 'is_platform', b.is_platform,
                'share_numbers_with_bureaus', b.share_numbers_with_bureaus, 'share_code', b.share_code,
                'share_enabled', b.share_enabled, 'created_at', b.created_at, 'updated_at', b.updated_at,
                'created_by', private.staff_name(b.created_by)),
    'application', case when a.bureau_id is not null then jsonb_build_object(
                'owner_name', a.owner_name, 'owner_cnic', a.owner_cnic, 'submitted_at', a.submitted_at,
                'decided_at', a.decided_at, 'decided_by', private.staff_name(a.decided_by), 'note', a.decision_note) end,
    'team', coalesce((select jsonb_agg(jsonb_build_object('user_id', bm.user_id, 'role', bm.role, 'is_active', bm.is_active,
                'added_at', bm.created_at, 'name', coalesce(u.full_name, au.raw_user_meta_data ->> 'full_name'),
                'email', coalesce(u.email, au.email), 'phone', coalesce(u.phone, au.phone),
                'last_sign_in_at', au.last_sign_in_at, 'login_blocked', coalesce(u.is_banned, false),
                'is_staff', exists (select 1 from public.staff_members s where s.user_id = bm.user_id and s.is_active))
                order by (bm.role = 'owner') desc, bm.created_at)
              from public.bureau_members bm
              left join public.app_users u on u.id = bm.user_id
              left join auth.users au on au.id = bm.user_id
             where bm.bureau_id = p_bureau), '[]'),
    'counts', (select jsonb_build_object(
                'total', count(*) filter (where p.status <> 'deleted'),
                'active', count(*) filter (where p.status = 'active'),
                'pending_review', count(*) filter (where p.status = 'pending_review'),
                'draft', count(*) filter (where p.status = 'draft'),
                'paused', count(*) filter (where p.status = 'paused'),
                'matched', count(*) filter (where p.status = 'matched'),
                'suspended', count(*) filter (where p.status = 'suspended'),
                'deleted', count(*) filter (where p.status = 'deleted'),
                'female', count(*) filter (where p.status <> 'deleted' and p.gender = 'female'),
                'male', count(*) filter (where p.status <> 'deleted' and p.gender = 'male'),
                'listed', count(*) filter (where p.status <> 'deleted' and p.listing_consent),
                'verified', count(*) filter (where p.status <> 'deleted' and p.verification_level <> 'none'),
                'photos_public', count(*) filter (where p.status <> 'deleted' and p.photos_public),
                'new_30d', count(*) filter (where p.created_at >= now() - interval '30 days'),
                'photos_pending', (select count(*) from public.profile_photos ph join public.profiles q on q.id = ph.profile_id
                                    where q.bureau_id = p_bureau and ph.status = 'pending'),
                'interests_sent', (select count(*) from public.interests i join public.profiles q on q.id = i.sender_profile_id
                                    where q.bureau_id = p_bureau),
                'interests_received', (select count(*) from public.interests i join public.profiles q on q.id = i.receiver_profile_id
                                    where q.bureau_id = p_bureau),
                'chats', (select count(*) from public.conversations c
                           where exists (select 1 from public.profiles q where q.bureau_id = p_bureau and q.id in (c.profile_a, c.profile_b))))
               from public.profiles p where p.bureau_id = p_bureau),
    'monthly', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'added', n) order by m)
                from (select to_char(date_trunc('month', p.created_at at time zone 'Asia/Karachi'), 'YYYY-MM') m, count(*) n
                        from public.profiles p where p.bureau_id = p_bureau and p.created_at >= now() - interval '12 months'
                       group by 1) s), '[]'),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'created_at', n.created_at,
                'by', private.staff_name(n.author_id)) order by n.created_at desc)
              from public.bureau_notes n where n.bureau_id = p_bureau), '[]'),
    'history', coalesce((select jsonb_agg(jsonb_build_object('action', l.action, 'at', l.created_at,
                'by', private.staff_name(l.actor_id), 'details', l.details) order by l.created_at desc)
              from (select * from public.audit_log l where l.entity_type = 'bureau' and l.entity_id = p_bureau::text
                     order by l.created_at desc limit 200) l), '[]'));
end $$;
revoke all on function public.admin_bureau_detail(uuid) from public, anon;
grant execute on function public.admin_bureau_detail(uuid) to authenticated;

-- Edit a bureau's details. Every change is recorded with old and new values.
create or replace function public.admin_update_bureau(p_bureau uuid, p_fields jsonb, p_reason text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare old public.bureaus; new public.bureaus; v_changes jsonb := '{}'; k text;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  select * into old from public.bureaus where id = p_bureau for update;
  if old.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from jsonb_object_keys(coalesce(p_fields, '{}')) x
              where x not in ('name', 'city', 'phone', 'whatsapp', 'address', 'share_numbers_with_bureaus')) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Unknown field.';
  end if;
  update public.bureaus set
    name = case when p_fields ? 'name' then trim(p_fields ->> 'name') else name end,
    city = case when p_fields ? 'city' then nullif(trim(p_fields ->> 'city'), '') else city end,
    phone = case when p_fields ? 'phone' then nullif(trim(p_fields ->> 'phone'), '') else phone end,
    whatsapp = case when p_fields ? 'whatsapp' then nullif(trim(p_fields ->> 'whatsapp'), '') else whatsapp end,
    address = case when p_fields ? 'address' then nullif(trim(p_fields ->> 'address'), '') else address end,
    share_numbers_with_bureaus = case when p_fields ? 'share_numbers_with_bureaus'
                                      then (p_fields ->> 'share_numbers_with_bureaus')::boolean else share_numbers_with_bureaus end,
    updated_at = now()
   where id = p_bureau returning * into new;
  foreach k in array array['name', 'city', 'phone', 'whatsapp', 'address', 'share_numbers_with_bureaus'] loop
    if (to_jsonb(old) -> k) is distinct from (to_jsonb(new) -> k) then
      v_changes := v_changes || jsonb_build_object(k, jsonb_build_array(to_jsonb(old) -> k, to_jsonb(new) -> k));
    end if;
  end loop;
  if v_changes <> '{}' then
    perform private.log_audit('bureau_edited', 'bureau', p_bureau::text,
                              jsonb_build_object('changes', v_changes, 'reason', nullif(trim(coalesce(p_reason, '')), '')));
  end if;
end $$;
revoke all on function public.admin_update_bureau(uuid, jsonb, text) from public, anon;
grant execute on function public.admin_update_bureau(uuid, jsonb, text) to authenticated;

-- Share link: switch on/off, or make a new link (the old one stops working).
create or replace function public.admin_bureau_share(p_bureau uuid, p_enabled boolean default null, p_new_code boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.bureaus;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  update public.bureaus
     set share_enabled = coalesce(p_enabled, share_enabled),
         share_code = case when p_new_code or share_code is null then private.new_share_code() else share_code end,
         updated_at = now()
   where id = p_bureau returning * into v;
  if v.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.log_audit('bureau_share_changed', 'bureau', p_bureau::text,
                            jsonb_build_object('enabled', v.share_enabled, 'new_link', coalesce(p_new_code, false)));
  return jsonb_build_object('code', v.share_code, 'enabled', v.share_enabled);
end $$;
revoke all on function public.admin_bureau_share(uuid, boolean, boolean) from public, anon;
grant execute on function public.admin_bureau_share(uuid, boolean, boolean) to authenticated;

-- Turn a bureau team login on or off (the owner's login is controlled by suspending the bureau).
create or replace function public.admin_set_bureau_member(p_bureau uuid, p_user uuid, p_active boolean, p_reason text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  select role into v_role from public.bureau_members where bureau_id = p_bureau and user_id = p_user for update;
  if v_role is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_role = 'owner' and not p_active then
    raise exception 'invalid_state' using errcode = 'P0001', hint = 'To stop the owner, suspend the bureau instead.';
  end if;
  update public.bureau_members set is_active = p_active where bureau_id = p_bureau and user_id = p_user;
  perform private.log_audit(case when p_active then 'bureau_login_on' else 'bureau_login_off' end, 'bureau', p_bureau::text,
                            jsonb_build_object('user', p_user, 'reason', nullif(trim(coalesce(p_reason, '')), '')));
end $$;
revoke all on function public.admin_set_bureau_member(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_bureau_member(uuid, uuid, boolean, text) to authenticated;

create or replace function public.admin_add_bureau_note(p_bureau uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  if not exists (select 1 from public.bureaus where id = p_bureau) then raise exception 'not_found' using errcode = 'P0002'; end if;
  if char_length(trim(coalesce(p_body, ''))) < 1 then raise exception 'invalid_input' using errcode = '22023'; end if;
  insert into public.bureau_notes (bureau_id, author_id, body) values (p_bureau, auth.uid(), trim(p_body)) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.admin_add_bureau_note(uuid, text) from public, anon;
grant execute on function public.admin_add_bureau_note(uuid, text) to authenticated;

create or replace function public.admin_delete_bureau_note(p_note uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_b uuid; v_body text;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  delete from public.bureau_notes where id = p_note returning bureau_id, body into v_b, v_body;
  if v_b is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.log_audit('bureau_note_deleted', 'bureau', v_b::text, jsonb_build_object('body', left(v_body, 500)));
end $$;
revoke all on function public.admin_delete_bureau_note(uuid) from public, anon;
grant execute on function public.admin_delete_bureau_note(uuid) to authenticated;
