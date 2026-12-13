-- Staff panel phase 4: reports (charts + downloads), per-person staff permissions with activity counts,
-- editable settings (plan prices, city / caste lists, photo rules, safety alert level), and safety checks
-- (same phone / photo / person on several profiles, heavy number viewers, many reports) with a
-- blocked-numbers list that profiles and WhatsApp checks cannot use.
--
-- NOTE for later migrations: the staff actions listed in "permission wrappers" below were moved to
-- private.<name>_core and public.<name> is now a thin wrapper that checks the person's permission first.
-- To change one of those actions later, replace private.<name>_core, not the public wrapper.

-- ============================================================ permissions ====
alter table public.staff_members add column permissions jsonb not null default '{}'::jsonb
  check (jsonb_typeof(permissions) = 'object');

-- The areas each role can have, and whether they are on by default. Super admins always have everything.
create or replace function private.staff_perm_defaults(p_role public.staff_role) returns jsonb
language sql immutable as $$
  select case p_role
    when 'super_admin' then '{"approve_profiles":true,"review_photos":true,"review_checks":true,"edit_members":true,
                              "reveal_contacts":true,"rishtas":true,"messages":true,"payments":true,"reports":true}'::jsonb
    when 'verifier'    then '{"approve_profiles":true,"review_photos":true,"review_checks":true,"edit_members":true,
                              "reveal_contacts":true,"reports":false}'::jsonb
    when 'matchmaker'  then '{"edit_members":true,"reveal_contacts":true,"rishtas":true,"messages":true,"reports":false}'::jsonb
    when 'accountant'  then '{"payments":true,"reveal_contacts":true,"reports":true}'::jsonb
  end
$$;

-- Effective permissions of a staff member: role defaults overridden by the saved ticks (only for areas
-- the role covers). Null when the person is not active staff.
create or replace function private.staff_effective_perms(p_user uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when s.role = 'super_admin' then private.staff_perm_defaults('super_admin')
         else (select coalesce(jsonb_object_agg(d.key, coalesce(
                        case when jsonb_typeof(s.permissions -> d.key) = 'boolean' then (s.permissions ->> d.key)::boolean end,
                        d.value::text::boolean)), '{}'::jsonb)
                 from jsonb_each(private.staff_perm_defaults(s.role)) d) end
    from public.staff_members s where s.user_id = p_user and s.is_active
$$;

create or replace function private.staff_can(p_perm text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((private.staff_effective_perms((select auth.uid())) ->> p_perm)::boolean, false)
$$;

-- Raises no_permission only when the person is active staff, their role covers the area and the area is
-- switched off for them. Everything else (not staff, wrong role) is left to the action's own role check.
create or replace function private.require_permission(p_perm text) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v jsonb := private.staff_effective_perms((select auth.uid()));
begin
  if v is not null and v ? p_perm and not (v ->> p_perm)::boolean then
    raise exception 'no_permission' using errcode = '42501', hint = p_perm;
  end if;
end $$;
revoke all on function private.staff_perm_defaults(public.staff_role), private.staff_effective_perms(uuid),
  private.staff_can(text), private.require_permission(text) from public, anon, authenticated;

-- --------------------------------------------------- permission wrappers ----
do $wrap$
declare
  r record; v_oid oid; v_args text; v_res text; v_names text[]; v_call text; v_body text;
begin
  for r in select * from (values
    ('admin_review_profile',            'uuid, boolean, text',                                  'approve_profiles'),
    ('admin_review_photo',              'uuid, boolean',                                        'review_photos'),
    ('admin_reopen_photo',              'uuid',                                                 'review_photos'),
    ('admin_delete_photo',              'uuid, text',                                           'review_photos'),
    ('admin_set_display_photo',         'uuid',                                                 'review_photos'),
    ('admin_review_verification',       'uuid, boolean, text, text',                            'review_checks'),
    ('admin_reopen_verification',       'uuid',                                                 'review_checks'),
    ('admin_mark_bureau_verified',      'uuid, text',                                           'review_checks'),
    ('admin_decide_phone_verification', 'uuid, boolean, text',                                  'review_checks'),
    ('admin_reopen_phone_verification', 'uuid',                                                 'review_checks'),
    ('admin_update_profile',            'uuid, jsonb, jsonb, text',                             'edit_members'),
    ('admin_set_profile_status',        'uuid, public.profile_status, text',                    'edit_members'),
    ('admin_bulk_profiles',             'uuid[], text, text, text',                             'edit_members'),
    ('admin_record_listing_consent',    'uuid, boolean, text',                                  'edit_members'),
    ('admin_reveal_contact',            'uuid',                                                 'reveal_contacts'),
    ('admin_introduce',                 'uuid, uuid, text',                                     'rishtas'),
    ('admin_set_rishta_stage',          'uuid, public.connection_stage, text, boolean',         'rishtas'),
    ('admin_arrange_meeting',           'uuid, public.meeting_type, timestamptz, text, text, text', 'rishtas'),
    ('admin_update_meeting',            'uuid, public.meeting_status, timestamptz, text, text', 'rishtas'),
    ('admin_suggest_match',             'uuid, uuid, text',                                     'rishtas'),
    ('admin_send_message',              'text, text, uuid[], jsonb',                            'messages'),
    ('approve_payment',                 'uuid',                                                 'payments'),
    ('reject_payment',                  'uuid, text',                                           'payments'),
    ('admin_record_payment',            'uuid, text, public.payment_method, integer, text, text', 'payments'),
    ('admin_grant_subscription',        'uuid, text, integer, text',                            'payments'),
    ('admin_cancel_subscription',       'uuid, text',                                           'payments')
  ) t(fname, fargs, perm)
  loop
    v_oid := to_regprocedure(format('public.%I(%s)', r.fname, r.fargs));
    if v_oid is null then raise exception 'wrapper: % (%) not found', r.fname, r.fargs; end if;
    v_args := pg_get_function_arguments(v_oid);
    v_res := pg_get_function_result(v_oid);
    select proargnames into v_names from pg_proc where oid = v_oid;
    v_call := format('private.%I(%s)', r.fname || '_core',
                     (select string_agg(format('%1$I => %1$I', n), ', ') from unnest(v_names) n));
    execute format('alter function public.%I(%s) rename to %I', r.fname, r.fargs, r.fname || '_core');
    execute format('alter function public.%I(%s) set schema private', r.fname || '_core', r.fargs);
    execute format('revoke all on function private.%I(%s) from public, anon, authenticated', r.fname || '_core', r.fargs);
    v_body := case when v_res = 'void'
      then format('begin perform private.require_permission(%L); perform %s; end', r.perm, v_call)
      else format('begin perform private.require_permission(%L); return %s; end', r.perm, v_call) end;
    execute format('create function public.%I(%s) returns %s language plpgsql security definer '
                   'set search_path = public, pg_temp as %L', r.fname, v_args, v_res, v_body);
    execute format('revoke all on function public.%I(%s) from public, anon', r.fname, r.fargs);
    execute format('grant execute on function public.%I(%s) to authenticated', r.fname, r.fargs);
  end loop;
end $wrap$;

-- ----------------------------------------------------- my permissions ----
create or replace function public.staff_my_permissions() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.staff_members;
begin
  select * into v from public.staff_members where user_id = (select auth.uid()) and is_active;
  if v.user_id is null then raise exception 'not_authorized' using errcode = '42501'; end if;
  return jsonb_build_object('role', v.role, 'perms', private.staff_effective_perms(v.user_id));
end $$;
revoke all on function public.staff_my_permissions() from public, anon;
grant execute on function public.staff_my_permissions() to authenticated;

-- Team page: everyone on the staff, their ticks, and what they did in the last 30 days.
create or replace function public.admin_staff_overview(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 366));
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  return coalesce((select jsonb_agg(x.j order by x.active desc, x.created_at) from (
    select s.is_active active, s.created_at, jsonb_build_object(
      'user_id', s.user_id, 'name', s.display_name, 'role', s.role, 'is_active', s.is_active, 'created_at', s.created_at,
      'email', u.email, 'last_login', au.last_sign_in_at,
      'defaults', private.staff_perm_defaults(s.role),
      'saved', s.permissions,
      'perms', case when s.is_active then private.staff_effective_perms(s.user_id) else '{}'::jsonb end,
      'activity', jsonb_build_object(
        'profiles_approved', (select count(*) from public.audit_log a where a.actor_id = s.user_id and a.action = 'profile_approved' and a.created_at >= v_since),
        'profiles_returned', (select count(*) from public.audit_log a where a.actor_id = s.user_id and a.action = 'profile_returned' and a.created_at >= v_since),
        'photos',            (select count(*) from public.profile_photos ph where ph.reviewed_by = s.user_id and ph.reviewed_at >= v_since),
        'checks',            (select count(*) from public.verification_requests v where v.reviewed_by = s.user_id and v.reviewed_at >= v_since)
                           + (select count(*) from public.phone_verifications v where v.decided_by = s.user_id and v.decided_at >= v_since),
        'payments',          (select count(*) from public.payments p where p.reviewed_by = s.user_id and p.reviewed_at >= v_since),
        'numbers_viewed',    (select count(*) from public.audit_log a where a.actor_id = s.user_id and a.action = 'contact_viewed_by_staff' and a.created_at >= v_since),
        'rishta_actions',    (select count(*) from public.audit_log a where a.actor_id = s.user_id and a.created_at >= v_since
                               and a.action in ('rishta_introduced', 'rishta_stage_changed', 'meeting_arranged', 'meeting_updated', 'match_suggested')))
    ) j
    from public.staff_members s
    join public.app_users u on u.id = s.user_id
    left join auth.users au on au.id = s.user_id) x), '[]');
end $$;
revoke all on function public.admin_staff_overview(int) from public, anon;
grant execute on function public.admin_staff_overview(int) to authenticated;

create or replace function public.admin_set_staff_permissions(p_user uuid, p_perms jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.staff_members; v_def jsonb; v_new jsonb := '{}'::jsonb; k text;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  if p_user = (select auth.uid()) then
    raise exception 'cannot_change_self' using errcode = '42501', hint = 'You cannot change your own access. Ask another super admin.';
  end if;
  if p_perms is null or jsonb_typeof(p_perms) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into v from public.staff_members where user_id = p_user for update;
  if v.user_id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v.role = 'super_admin' then
    raise exception 'invalid_state' using errcode = 'P0001', hint = 'Super admins always have every permission.';
  end if;
  v_def := private.staff_perm_defaults(v.role);
  for k in select jsonb_object_keys(p_perms) loop
    if not v_def ? k or jsonb_typeof(p_perms -> k) <> 'boolean' then
      raise exception 'invalid_input' using errcode = '22023', hint = 'This role cannot have: ' || k;
    end if;
    -- only store differences from the role's defaults
    if (p_perms ->> k)::boolean <> (v_def ->> k)::boolean then v_new := v_new || jsonb_build_object(k, p_perms -> k); end if;
  end loop;
  -- keys not sent keep their saved value
  v_new := (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(v.permissions) e
             where v_def ? e.key and not p_perms ? e.key) || v_new;
  update public.staff_members set permissions = v_new where user_id = p_user;
  perform private.log_audit('staff_permissions_changed', 'user', p_user::text,
    jsonb_build_object('name', v.display_name, 'role', v.role, 'old', v.permissions, 'new', v_new));
  return private.staff_effective_perms(p_user);
end $$;
revoke all on function public.admin_set_staff_permissions(uuid, jsonb) from public, anon;
grant execute on function public.admin_set_staff_permissions(uuid, jsonb) to authenticated;

-- Changing a role clears saved ticks that the new role does not cover.
create or replace function private.staff_role_changed() returns trigger
language plpgsql as $$
begin
  if new.role is distinct from old.role then
    new.permissions := (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(new.permissions) e
                         where private.staff_perm_defaults(new.role) ? e.key);
  end if;
  return new;
end $$;
create trigger staff_role_changed before update of role on public.staff_members
  for each row execute function private.staff_role_changed();

-- =============================================================== settings ====
insert into public.app_settings (key, value) values
  ('photo_rules', '{"max_photos": 6}'::jsonb),
  ('safety', '{"number_view_alert": 15}'::jsonb)
on conflict (key) do nothing;

create or replace function public.admin_save_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old jsonb; v_new jsonb; v_n int;
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  if p_key = 'photo_rules' then
    v_n := (p_value ->> 'max_photos')::int;
    if v_n is null or v_n < 1 or v_n > 12 then raise exception 'invalid_input' using errcode = '22023', hint = 'Photos per profile: 1 to 12.'; end if;
    v_new := jsonb_build_object('max_photos', v_n);
  elsif p_key = 'safety' then
    v_n := (p_value ->> 'number_view_alert')::int;
    if v_n is null or v_n < 2 or v_n > 30 then raise exception 'invalid_input' using errcode = '22023', hint = 'Alert level: 2 to 30 numbers a day.'; end if;
    v_new := jsonb_build_object('number_view_alert', v_n);
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select value into v_old from public.app_settings where key = p_key;
  insert into public.app_settings (key, value, updated_at) values (p_key, v_new, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  perform private.log_audit('setting_changed', 'setting', p_key, jsonb_build_object('old', v_old, 'new', v_new));
exception when invalid_text_representation then
  raise exception 'invalid_input' using errcode = '22023';
end $$;
revoke all on function public.admin_save_setting(text, jsonb) from public, anon;
grant execute on function public.admin_save_setting(text, jsonb) to authenticated;

-- Photos per profile (rejected photos do not count).
create or replace function private.photo_limit() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_max int := coalesce((select (value ->> 'max_photos')::int from public.app_settings where key = 'photo_rules'), 6);
begin
  if (select count(*) from public.profile_photos where profile_id = new.profile_id and status <> 'rejected') >= v_max then
    raise exception 'too_many_photos' using errcode = 'P0001', hint = v_max::text;
  end if;
  return new;
end $$;
create trigger profile_photos_limit before insert on public.profile_photos
  for each row execute function private.photo_limit();

-- Plan prices and limits (accountants and super admins).
create or replace function public.admin_update_plan(p_plan text, p_price int, p_days int, p_daily_limit int,
                                                    p_active boolean, p_name_en text default null, p_name_ur text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.plans;
begin
  perform private.require_staff(array['accountant']::public.staff_role[]);
  perform private.require_permission('payments');
  select * into v from public.plans where id = p_plan for update;
  if v.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_price is null or p_price < 0 or p_price > 10000000 or p_days is null or p_days < 0 or p_days > 3650
     or p_daily_limit is null or p_daily_limit < 0 or p_daily_limit > 1000 or p_active is null
     or length(coalesce(p_name_en, '')) > 40 or length(coalesce(p_name_ur, '')) > 40 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v.id = 'free' and (p_price <> 0 or not p_active) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'The Free plan must stay free and switched on.';
  end if;
  if v.id <> 'free' and (p_price < 1 or p_days < 1) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'A paid plan needs a price and at least 1 day.';
  end if;
  update public.plans set price_pkr = p_price, duration_days = p_days, daily_interest_limit = p_daily_limit, is_active = p_active,
         name_en = coalesce(nullif(trim(coalesce(p_name_en, '')), ''), name_en),
         name_ur = coalesce(nullif(trim(coalesce(p_name_ur, '')), ''), name_ur)
   where id = p_plan;
  perform private.log_audit('plan_updated', 'plan', p_plan, jsonb_build_object(
    'old', jsonb_build_object('price', v.price_pkr, 'days', v.duration_days, 'daily_limit', v.daily_interest_limit, 'active', v.is_active),
    'new', jsonb_build_object('price', p_price, 'days', p_days, 'daily_limit', p_daily_limit, 'active', p_active)));
end $$;
revoke all on function public.admin_update_plan(text, int, int, int, boolean, text, text) from public, anon;
grant execute on function public.admin_update_plan(text, int, int, int, boolean, text, text) to authenticated;

-- City / caste / sect / language / country lists. Items are switched off, never deleted, because
-- profiles keep the stored value.
create or replace function public.admin_save_lookup(p_category text, p_value text, p_label_en text, p_label_ur text,
                                                    p_sort int, p_active boolean) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_value text := nullif(trim(coalesce(p_value, '')), ''); v_old public.lookups;
        v_en text := trim(coalesce(p_label_en, '')); v_ur text := nullif(trim(coalesce(p_label_ur, '')), '');
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  if p_category not in ('city', 'sect', 'caste', 'mother_tongue', 'country')
     or length(v_en) < 2 or length(v_en) > 60 or length(coalesce(v_ur, '')) > 60
     or p_sort is null or p_sort < 0 or p_sort > 10000 or p_active is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_value is null then
    v_value := trim(both '_' from regexp_replace(lower(v_en), '[^a-z0-9]+', '_', 'g'));
    if v_value = '' then raise exception 'invalid_input' using errcode = '22023', hint = 'Use English letters in the English name.'; end if;
    if exists (select 1 from public.lookups where category = p_category and value = v_value) then
      raise exception 'already_exists' using errcode = 'P0001', hint = 'This name is already in the list.';
    end if;
    insert into public.lookups (category, value, label_en, label_ur, sort_order, is_active)
    values (p_category, v_value, v_en, v_ur, p_sort, p_active);
    perform private.log_audit('lookup_added', 'lookup', p_category || ':' || v_value, jsonb_build_object('label', v_en));
  else
    select * into v_old from public.lookups where category = p_category and value = v_value for update;
    if v_old.value is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    update public.lookups set label_en = v_en, label_ur = v_ur, sort_order = p_sort, is_active = p_active
     where category = p_category and value = v_value;
    perform private.log_audit('lookup_edited', 'lookup', p_category || ':' || v_value, jsonb_build_object(
      'old', jsonb_build_object('label', v_old.label_en, 'label_ur', v_old.label_ur, 'sort', v_old.sort_order, 'active', v_old.is_active),
      'new', jsonb_build_object('label', v_en, 'label_ur', v_ur, 'sort', p_sort, 'active', p_active)));
  end if;
  return v_value;
end $$;
revoke all on function public.admin_save_lookup(text, text, text, text, int, boolean) from public, anon;
grant execute on function public.admin_save_lookup(text, text, text, text, int, boolean) to authenticated;

-- How many profiles use each list item (so staff can see what switching one off affects).
create or replace function public.admin_lookup_usage(p_category text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  if p_category not in ('city', 'sect', 'caste', 'mother_tongue', 'country') then raise exception 'invalid_input' using errcode = '22023'; end if;
  return coalesce((select jsonb_object_agg(x.v, x.n) from (
    select case p_category when 'city' then p.city when 'sect' then p.sect when 'caste' then p.caste
                           when 'mother_tongue' then p.mother_tongue else p.country end v, count(*) n
      from public.profiles p where p.status <> 'deleted' group by 1) x where x.v is not null), '{}'::jsonb);
end $$;
revoke all on function public.admin_lookup_usage(text) from public, anon;
grant execute on function public.admin_lookup_usage(text) to authenticated;

-- ======================================================== blocked numbers ====
create table public.blocked_numbers (
  phone      text primary key check (phone ~ '^[0-9]{7,15}$'),
  reason     text not null check (char_length(reason) between 3 and 300),
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.blocked_numbers enable row level security;
revoke all on public.blocked_numbers from anon, authenticated;

create or replace function private.number_is_blocked(p text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select nullif(private.pk_phone(p), '') is not null
     and exists (select 1 from public.blocked_numbers b where b.phone = private.pk_phone(p))
$$;
revoke all on function private.number_is_blocked(text) from public, anon, authenticated;

create or replace function private.block_numbers_private() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (tg_op = 'INSERT' or new.contact_phone is distinct from old.contact_phone) and private.number_is_blocked(new.contact_phone)
     or (tg_op = 'INSERT' or new.whatsapp_number is distinct from old.whatsapp_number) and private.number_is_blocked(new.whatsapp_number) then
    raise exception 'number_blocked' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger profile_private_blocked_numbers before insert or update of contact_phone, whatsapp_number on public.profile_private
  for each row execute function private.block_numbers_private();

create or replace function private.block_numbers_phone_check() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if private.number_is_blocked(new.phone_digits) then raise exception 'number_blocked' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger phone_verifications_blocked_numbers before insert on public.phone_verifications
  for each row execute function private.block_numbers_phone_check();

create or replace function public.admin_block_number(p_phone text, p_reason text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare v text := private.pk_phone(p_phone); v_reason text := trim(coalesce(p_reason, ''));
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  if v !~ '^[0-9]{7,15}$' then raise exception 'invalid_input' using errcode = '22023', hint = 'Enter a phone number, for example 0300 1234567.'; end if;
  if length(v_reason) < 3 or length(v_reason) > 300 then raise exception 'invalid_input' using errcode = '22023', hint = 'Write a short reason.'; end if;
  insert into public.blocked_numbers (phone, reason, created_by) values (v, v_reason, (select auth.uid()))
    on conflict (phone) do update set reason = excluded.reason;
  perform private.log_audit('number_blocked', 'phone', v, jsonb_build_object('reason', v_reason));
  return v;
end $$;
revoke all on function public.admin_block_number(text, text) from public, anon;
grant execute on function public.admin_block_number(text, text) to authenticated;

create or replace function public.admin_unblock_number(p_phone text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v text := private.pk_phone(p_phone);
begin
  perform private.require_staff(array['super_admin']::public.staff_role[]);
  delete from public.blocked_numbers where phone = v;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.log_audit('number_unblocked', 'phone', v);
end $$;
revoke all on function public.admin_unblock_number(text) from public, anon;
grant execute on function public.admin_unblock_number(text) to authenticated;

-- ================================================================= safety ====
create or replace function private.safety_phone(p text, p_full boolean) returns text
language sql immutable as $$
  select case when p_full or length(p) < 6 then p else left(p, 4) || repeat('•', length(p) - 7) || right(p, 3) end
$$;

create or replace function public.admin_safety(p_days int default 7) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_days int := least(greatest(coalesce(p_days, 7), 1), 90);
  v_since timestamptz := now() - make_interval(days => v_days);
  v_full boolean := private.is_super_admin();
  v_alert int := coalesce((select (value ->> 'number_view_alert')::int from public.app_settings where key = 'safety'), 15);
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  return jsonb_build_object(
    'days', v_days, 'alert', v_alert, 'full_numbers', v_full,
    -- one phone number on several profiles (contact, WhatsApp or the owner's login phone)
    'same_phone', coalesce((select jsonb_agg(jsonb_build_object('phone', private.safety_phone(x.ph, v_full), 'blocked', x.blocked,
                                                              'profiles', x.profiles) order by x.n desc, x.ph)
      from (select n.ph, count(distinct n.pid) n, bool_or(private.number_is_blocked(n.ph)) blocked,
                   jsonb_agg(distinct private.profile_label(n.pid)) profiles
              from (select pp.profile_id pid, private.pk_phone(v) ph
                      from public.profile_private pp, unnest(array[pp.contact_phone, pp.whatsapp_number]) v where v is not null
                    union
                    select p.id, private.pk_phone(u.phone) from public.profiles p join public.app_users u on u.id = p.owner_user_id
                     where u.phone is not null) n
              join public.profiles p on p.id = n.pid and p.status <> 'deleted'
             where length(n.ph) >= 7
             group by n.ph having count(distinct n.pid) > 1
             order by count(distinct n.pid) desc limit 100) x), '[]'),
    -- the very same photo file uploaded to different profiles
    'same_photo', coalesce((select jsonb_agg(jsonb_build_object('paths', x.paths, 'profiles', x.profiles) order by x.n desc)
      from (select o.metadata ->> 'eTag' tag, count(distinct ph.profile_id) n,
                   jsonb_agg(distinct ph.storage_path) paths, jsonb_agg(distinct private.profile_label(ph.profile_id)) profiles
              from public.profile_photos ph
              join storage.objects o on o.bucket_id = 'profile-photos' and o.name = ph.storage_path
              join public.profiles p on p.id = ph.profile_id and p.status <> 'deleted'
             where coalesce(o.metadata ->> 'eTag', '') <> ''
             group by o.metadata ->> 'eTag' having count(distinct ph.profile_id) > 1
             order by count(distinct ph.profile_id) desc limit 50) x), '[]'),
    -- same first name, gender and date of birth: maybe the same person twice
    'same_person', coalesce((select jsonb_agg(jsonb_build_object('name', x.nm, 'dob', x.dob, 'profiles', x.profiles) order by x.n desc)
      from (select lower(trim(p.first_name)) nm, p.date_of_birth dob, count(*) n, jsonb_agg(private.profile_label(p.id)) profiles
              from public.profiles p where p.status <> 'deleted' and p.date_of_birth is not null
             group by lower(trim(p.first_name)), p.gender, p.date_of_birth having count(*) > 1
             order by count(*) desc limit 100) x), '[]'),
    -- members who opened many numbers (Premium "view number")
    'heavy_viewers', coalesce((select jsonb_agg(jsonb_build_object('profile', private.profile_label(x.vid), 'total', x.total,
                                                                  'busiest_day', x.peak, 'last_at', x.last_at) order by x.peak desc, x.total desc)
      from (select d.vid, sum(d.n) total, max(d.n) peak, max(d.last_at) last_at
              from (select nv.viewer_profile_id vid, (nv.created_at at time zone 'Asia/Karachi')::date d,
                           count(distinct nv.owner_profile_id) n, max(nv.created_at) last_at
                      from public.number_views nv where nv.created_at >= v_since group by 1, 2) d
             group by d.vid having max(d.n) >= v_alert
             order by max(d.n) desc limit 100) x), '[]'),
    -- staff who opened private numbers with "Reveal"
    'staff_reveals', coalesce((select jsonb_agg(jsonb_build_object('name', private.staff_name(x.actor), 'count', x.n, 'last_at', x.last_at) order by x.n desc)
      from (select a.actor_id actor, count(*) n, max(a.created_at) last_at from public.audit_log a
             where a.action = 'contact_viewed_by_staff' and a.created_at >= v_since and a.actor_id is not null
             group by a.actor_id) x), '[]'),
    -- profiles reported more than once (all time), open reports first
    'reported', coalesce((select jsonb_agg(jsonb_build_object('profile', private.profile_label(x.pid), 'total', x.total, 'open', x.open,
                                                             'reasons', x.reasons, 'last_at', x.last_at) order by x.open desc, x.total desc)
      from (select r.reported_profile_id pid, count(*) total, count(*) filter (where r.status = 'open') open,
                   jsonb_agg(distinct r.reason) reasons, max(r.created_at) last_at
              from public.reports r group by r.reported_profile_id
            having count(*) > 1 or count(*) filter (where r.status = 'open') > 0
             order by count(*) filter (where r.status = 'open') desc, count(*) desc limit 100) x), '[]'),
    -- the blocked numbers list, with any profiles that still show the number
    'blocked', coalesce((select jsonb_agg(jsonb_build_object('phone', private.safety_phone(b.phone, v_full), 'key', case when v_full then b.phone end,
               'reason', b.reason, 'at', b.created_at, 'by', private.staff_name(b.created_by),
               'profiles', coalesce((select jsonb_agg(distinct private.profile_label(pp.profile_id)) from public.profile_private pp
                                      where private.pk_phone(pp.contact_phone) = b.phone or private.pk_phone(pp.whatsapp_number) = b.phone), '[]'))
               order by b.created_at desc)
      from public.blocked_numbers b), '[]')
  );
end $$;
revoke all on function public.admin_safety(int) from public, anon;
grant execute on function public.admin_safety(int) to authenticated;
revoke all on function private.safety_phone(text, boolean) from public, anon, authenticated;

-- ================================================================ reports ====
create or replace function public.admin_report(p_from date, p_to date, p_unit text default 'day') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  tz constant text := 'Asia/Karachi';
  v_from timestamptz; v_to timestamptz; v_pfrom timestamptz; v_len int; v_step interval;
begin
  perform private.require_staff();
  if not private.is_super_admin() and not private.staff_can('reports') then
    raise exception 'no_permission' using errcode = '42501', hint = 'reports';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 731 or p_unit not in ('day', 'week', 'month') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_from := p_from::timestamp at time zone tz;
  v_to := (p_to + 1)::timestamp at time zone tz;               -- end is exclusive
  v_len := p_to - p_from + 1;
  v_pfrom := (p_from - v_len)::timestamp at time zone tz;       -- the same number of days just before
  v_step := ('1 ' || p_unit)::interval;

  return jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'unit', p_unit, 'days', v_len),
    'kpis', jsonb_build_object(
      'signups',       (select count(*) from public.profiles where created_at >= v_from and created_at < v_to),
      'signups_prev',  (select count(*) from public.profiles where created_at >= v_pfrom and created_at < v_from),
      'approvals',     (select count(*) from public.audit_log where action = 'profile_approved' and created_at >= v_from and created_at < v_to),
      'approvals_prev',(select count(*) from public.audit_log where action = 'profile_approved' and created_at >= v_pfrom and created_at < v_from),
      'revenue',       (select coalesce(sum(amount_pkr), 0) from public.payments where status = 'approved'
                          and coalesce(reviewed_at, created_at) >= v_from and coalesce(reviewed_at, created_at) < v_to),
      'revenue_prev',  (select coalesce(sum(amount_pkr), 0) from public.payments where status = 'approved'
                          and coalesce(reviewed_at, created_at) >= v_pfrom and coalesce(reviewed_at, created_at) < v_from),
      'payments',      (select count(*) from public.payments where status = 'approved'
                          and coalesce(reviewed_at, created_at) >= v_from and coalesce(reviewed_at, created_at) < v_to),
      'payments_waiting', (select count(*) from public.payments where status = 'pending'),
      'new_paid',      (select count(distinct profile_id) from public.subscriptions where created_at >= v_from and created_at < v_to and cancelled_at is null),
      'paying_now',    (select count(distinct profile_id) from public.subscriptions where now() between starts_at and ends_at and cancelled_at is null),
      'live_now',      (select count(*) from public.profiles where status = 'active'),
      'waiting_now',   (select count(*) from public.profiles where status = 'pending_review'),
      'verified',      (select count(*) from public.verification_requests where status = 'approved' and reviewed_at >= v_from and reviewed_at < v_to)
                     + (select count(*) from public.phone_verifications where status = 'verified' and decided_at >= v_from and decided_at < v_to),
      'interests',     (select count(*) from public.interests where created_at >= v_from and created_at < v_to),
      'interests_prev',(select count(*) from public.interests where created_at >= v_pfrom and created_at < v_from),
      'chats',         (select count(*) from public.conversations where created_at >= v_from and created_at < v_to),
      'rishtas',       (select count(distinct entity_id) from public.audit_log where created_at >= v_from and created_at < v_to
                          and (action in ('rishta_confirmed', 'connection_stage_rishta_confirmed')
                               or (action = 'rishta_stage_changed' and details ->> 'to' in ('rishta_confirmed', 'engaged', 'married')))),
      'rishtas_now',   (select count(*) from public.conversations where stage in ('rishta_confirmed', 'engaged', 'married'))),

    'series', (select coalesce(jsonb_agg(jsonb_build_object(
        'period', b.d,
        'signups_m', (select count(*) from public.profiles p where p.gender = 'male' and p.created_at >= b.s and p.created_at < b.e),
        'signups_f', (select count(*) from public.profiles p where p.gender = 'female' and p.created_at >= b.s and p.created_at < b.e),
        'approvals', (select count(*) from public.audit_log a where a.action = 'profile_approved' and a.created_at >= b.s and a.created_at < b.e),
        'revenue',   (select coalesce(sum(amount_pkr), 0) from public.payments pm where pm.status = 'approved'
                        and coalesce(pm.reviewed_at, pm.created_at) >= b.s and coalesce(pm.reviewed_at, pm.created_at) < b.e),
        'payments',  (select count(*) from public.payments pm where pm.status = 'approved'
                        and coalesce(pm.reviewed_at, pm.created_at) >= b.s and coalesce(pm.reviewed_at, pm.created_at) < b.e),
        'interests', (select count(*) from public.interests i where i.created_at >= b.s and i.created_at < b.e),
        'chats',     (select count(*) from public.conversations c where c.created_at >= b.s and c.created_at < b.e)) order by b.d), '[]')
      from (select g::date d, greatest(g::timestamp at time zone tz, v_from) s, least((g + v_step)::timestamp at time zone tz, v_to) e
              from generate_series(date_trunc(p_unit, p_from::timestamp), p_to::timestamp, v_step) g) b),

    'funnel', (select jsonb_build_array(
        jsonb_build_object('step', 'signed_up', 'n', count(*)),
        jsonb_build_object('step', 'sent_for_review', 'n', count(*) filter (where p.status <> 'draft')),
        jsonb_build_object('step', 'approved', 'n', count(*) filter (where p.approved_at is not null)),
        jsonb_build_object('step', 'photo', 'n', count(*) filter (where exists (select 1 from public.profile_photos ph where ph.profile_id = p.id and ph.status = 'approved'))),
        jsonb_build_object('step', 'verified', 'n', count(*) filter (where p.verification_level > 'none')),
        jsonb_build_object('step', 'paid', 'n', count(*) filter (where exists (select 1 from public.subscriptions s where s.profile_id = p.id and s.cancelled_at is null))))
      from public.profiles p where p.created_at >= v_from and p.created_at < v_to),

    'gender', (select jsonb_build_object('male', count(*) filter (where gender = 'male'), 'female', count(*) filter (where gender = 'female'))
                 from public.profiles where status = 'active'),

    'cities', (select coalesce(jsonb_agg(jsonb_build_object('city', x.city, 'label', x.label, 'male', x.m, 'female', x.f) order by x.m + x.f desc, x.label), '[]')
      from (select p.city, coalesce(l.label_en, initcap(replace(p.city, '_', ' '))) label,
                   count(*) filter (where p.gender = 'male') m, count(*) filter (where p.gender = 'female') f
              from public.profiles p left join public.lookups l on l.category = 'city' and l.value = p.city
             where p.status = 'active' and p.city is not null
             group by p.city, l.label_en order by count(*) desc limit 20) x),

    'ages', (select coalesce(jsonb_agg(jsonb_build_object('band', x.band, 'male', x.m, 'female', x.f) order by x.band), '[]')
      from (select case when a < 22 then '18–21' when a < 26 then '22–25' when a < 31 then '26–30' when a < 36 then '31–35'
                        when a < 41 then '36–40' else '41+' end band,
                   count(*) filter (where g = 'male') m, count(*) filter (where g = 'female') f
              from (select extract(year from age(current_date, p.date_of_birth))::int a, p.gender g
                      from public.profiles p where p.status = 'active' and p.date_of_birth is not null) y group by 1) x),

    'sources', (select jsonb_build_object(
        'self', count(*) filter (where p.source = 'self_registered' and p.bureau_id is null),
        'bureau', count(*) filter (where p.bureau_id is not null and p.source = 'self_registered'),
        'offline', count(*) filter (where p.source = 'bureau_offline'))
      from public.profiles p where p.created_at >= v_from and p.created_at < v_to),

    'money_by_plan', (select coalesce(jsonb_agg(jsonb_build_object('plan', x.plan_id, 'label', x.label, 'count', x.n, 'amount', x.amt) order by x.amt desc), '[]')
      from (select pm.plan_id, pl.name_en label, count(*) n, sum(pm.amount_pkr) amt
              from public.payments pm join public.plans pl on pl.id = pm.plan_id
             where pm.status = 'approved' and coalesce(pm.reviewed_at, pm.created_at) >= v_from and coalesce(pm.reviewed_at, pm.created_at) < v_to
             group by pm.plan_id, pl.name_en) x),
    'money_by_method', (select coalesce(jsonb_agg(jsonb_build_object('method', x.method, 'count', x.n, 'amount', x.amt) order by x.amt desc), '[]')
      from (select pm.method, count(*) n, sum(pm.amount_pkr) amt from public.payments pm
             where pm.status = 'approved' and coalesce(pm.reviewed_at, pm.created_at) >= v_from and coalesce(pm.reviewed_at, pm.created_at) < v_to
             group by pm.method) x),
    'plans_now', (select coalesce(jsonb_agg(jsonb_build_object('plan', x.plan_id, 'label', x.label, 'count', x.n) order by x.n desc), '[]')
      from (select s.plan_id, pl.name_en label, count(distinct s.profile_id) n from public.subscriptions s join public.plans pl on pl.id = s.plan_id
             where now() between s.starts_at and s.ends_at and s.cancelled_at is null group by s.plan_id, pl.name_en) x),

    'bureaus', (select coalesce(jsonb_agg(x.j order by (x.j ->> 'profiles')::int desc), '[]') from (
      select jsonb_build_object('id', b.id, 'name', b.name, 'code', b.code, 'status', b.status, 'is_platform', b.is_platform,
        'profiles', (select count(*) from public.profiles p where p.bureau_id = b.id and p.status <> 'deleted'),
        'live',     (select count(*) from public.profiles p where p.bureau_id = b.id and p.status = 'active'),
        'new',      (select count(*) from public.profiles p where p.bureau_id = b.id and p.created_at >= v_from and p.created_at < v_to),
        'interests',(select count(*) from public.interests i join public.profiles p on p.id = i.receiver_profile_id
                      where p.bureau_id = b.id and i.created_at >= v_from and i.created_at < v_to),
        'chats',    (select count(*) from public.conversations c join public.profiles p on p.id in (c.profile_a, c.profile_b)
                      where p.bureau_id = b.id and c.created_at >= v_from and c.created_at < v_to),
        'rishtas',  (select count(distinct c.id) from public.conversations c join public.profiles p on p.id in (c.profile_a, c.profile_b)
                      where p.bureau_id = b.id and c.stage in ('rishta_confirmed', 'engaged', 'married'))) j
        from public.bureaus b) x),

    'staff', (select coalesce(jsonb_agg(x.j order by (x.j ->> 'total')::int desc), '[]') from (
      select jsonb_build_object('name', s.display_name, 'role', s.role, 'is_active', s.is_active,
        'profiles_approved', y.pa, 'profiles_returned', y.pr, 'photos', y.ph, 'checks', y.ch, 'payments', y.pm,
        'total', y.pa + y.pr + y.ph + y.ch + y.pm) j
        from public.staff_members s
        cross join lateral (select
          (select count(*) from public.audit_log a where a.actor_id = s.user_id and a.action = 'profile_approved' and a.created_at >= v_from and a.created_at < v_to) pa,
          (select count(*) from public.audit_log a where a.actor_id = s.user_id and a.action = 'profile_returned' and a.created_at >= v_from and a.created_at < v_to) pr,
          (select count(*) from public.profile_photos ph where ph.reviewed_by = s.user_id and ph.reviewed_at >= v_from and ph.reviewed_at < v_to) ph,
          (select count(*) from public.verification_requests v where v.reviewed_by = s.user_id and v.reviewed_at >= v_from and v.reviewed_at < v_to)
          + (select count(*) from public.phone_verifications v where v.decided_by = s.user_id and v.decided_at >= v_from and v.decided_at < v_to) ch,
          (select count(*) from public.payments p where p.reviewed_by = s.user_id and p.reviewed_at >= v_from and p.reviewed_at < v_to) pm) y) x)
  );
end $$;
revoke all on function public.admin_report(date, date, text) from public, anon;
grant execute on function public.admin_report(date, date, text) to authenticated;

create index if not exists audit_log_action_created_idx on public.audit_log (action, created_at);
create index if not exists number_views_created_idx on public.number_views (created_at);
