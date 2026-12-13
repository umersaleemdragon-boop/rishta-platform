-- Staff panel phase 4: permissions, reports, settings, blocked numbers, safety.
\set ON_ERROR_STOP 1
begin;

create schema t;
grant usage on schema t to anon, authenticated;
create table t.ids (name text primary key, id uuid, j jsonb);
grant all on t.ids to anon, authenticated;
create function t.id(p text) returns uuid language sql stable as $$ select id from t.ids where name = p $$;
create function t.j(p text) returns jsonb language sql stable as $$ select j from t.ids where name = p $$;
create function t.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function t.out() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function t.throws(p_sql text, p_expected text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_expected in sqlerrm) = 0 then
      raise exception 'expected error "%" but got "%" for: %', p_expected, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'expected error "%" but statement succeeded: %', p_expected, p_sql;
end $$;

-- ------------------------------------------------------------------ setup ----
insert into auth.users (id, email, phone, phone_confirmed_at, raw_user_meta_data, last_sign_in_at) values
  ('00000000-0000-0000-0000-00000000fa01', 'boss10@example.com', '920001000001', now(), '{"full_name":"Boss10"}', now()),
  ('00000000-0000-0000-0000-00000000fa02', 'ver10@example.com', '920001000002', now(), '{"full_name":"Checker10"}', now()),
  ('00000000-0000-0000-0000-00000000fa03', 'mm10@example.com', '920001000003', now(), '{"full_name":"Matcher10"}', now()),
  ('00000000-0000-0000-0000-00000000fa04', 'acc10@example.com', '920001000004', now(), '{"full_name":"Counter10"}', now()),
  ('00000000-0000-0000-0000-00000000fa11', 'sana10@example.com', '920001000011', now(), '{"full_name":"Sana"}', now()),
  ('00000000-0000-0000-0000-00000000fa12', 'hamza10@example.com', '920001000012', now(), '{"full_name":"Hamza"}', now()),
  ('00000000-0000-0000-0000-00000000fa13', 'ali10@example.com', '920001000013', now(), '{"full_name":"Ali"}', now());
insert into public.staff_members (user_id, role, display_name) values
  ('00000000-0000-0000-0000-00000000fa01', 'super_admin', 'Boss10'),
  ('00000000-0000-0000-0000-00000000fa02', 'verifier', 'Checker10'),
  ('00000000-0000-0000-0000-00000000fa03', 'matchmaker', 'Matcher10'),
  ('00000000-0000-0000-0000-00000000fa04', 'accountant', 'Counter10');
insert into t.ids (name, id) values
  ('boss', '00000000-0000-0000-0000-00000000fa01'), ('ver', '00000000-0000-0000-0000-00000000fa02'),
  ('mm', '00000000-0000-0000-0000-00000000fa03'), ('acc', '00000000-0000-0000-0000-00000000fa04'),
  ('sana_u', '00000000-0000-0000-0000-00000000fa11'), ('hamza_u', '00000000-0000-0000-0000-00000000fa12'),
  ('ali_u', '00000000-0000-0000-0000-00000000fa13');
insert into public.profiles (owner_user_id, first_name, gender, date_of_birth, status, city, listing_consent)
values (t.id('sana_u'), 'Sana', 'female', '1999-04-02', 'pending_review', 'Testabad', true),
       (t.id('hamza_u'), 'Hamza', 'male', '1996-08-15', 'pending_review', 'Testabad', true),
       (t.id('ali_u'), 'Ali', 'male', '1995-01-20', 'active', 'Testabad', true);
insert into t.ids (name, id) select lower(first_name), id from public.profiles where city = 'Testabad';
-- an offline client with the same name and date of birth as Hamza
insert into public.profiles (first_name, gender, date_of_birth, status, approved_at, city, source, listing_consent)
values ('hamza ', 'male', '1996-08-15', 'active', now(), 'Testabad', 'bureau_offline', true);
insert into t.ids (name, id) select 'hamza2', id from public.profiles where first_name = 'hamza ' and city = 'Testabad';

do $$
declare r jsonb; v_n int; v_val text; i int; v_pid uuid;
begin
  -- ============================================================ permissions
  perform t.login(t.id('ver'));
  r := public.staff_my_permissions();
  if r ->> 'role' <> 'verifier' or (r -> 'perms' ->> 'approve_profiles')::boolean is not true
     or (r -> 'perms' ->> 'reports')::boolean is not false or r -> 'perms' ? 'payments' then raise exception 'ver perms: %', r; end if;
  perform t.throws($q$select public.admin_set_staff_permissions(t.id('mm'), '{"rishtas": false}')$q$, 'not_authorized');
  perform t.throws('select public.admin_staff_overview()', 'not_authorized');
  perform t.login(t.id('sana_u'));
  perform t.throws('select public.staff_my_permissions()', 'not_authorized');

  perform t.login(t.id('boss'));
  r := public.staff_my_permissions();
  if (r -> 'perms' ->> 'payments')::boolean is not true then raise exception 'boss perms: %', r; end if;
  perform t.throws($q$select public.admin_set_staff_permissions(t.id('boss'), '{"reports": false}')$q$, 'cannot_change_self');
  perform t.throws($q$select public.admin_set_staff_permissions(t.id('ver'), '{"payments": true}')$q$, 'invalid_input');
  perform t.throws($q$select public.admin_set_staff_permissions(t.id('ver'), '{"reports": "yes"}')$q$, 'invalid_input');
  r := public.admin_set_staff_permissions(t.id('ver'), '{"approve_profiles": false, "review_photos": true}');
  if (r ->> 'approve_profiles')::boolean is not false or (r ->> 'review_photos')::boolean is not true then raise exception 'set perms: %', r; end if;
  perform t.out();
  if (select permissions from public.staff_members where user_id = t.id('ver')) <> '{"approve_profiles": false}' then
    raise exception 'only differences stored: %', (select permissions from public.staff_members where user_id = t.id('ver')); end if;

  -- switched off: the action is refused; other actions still work
  perform t.login(t.id('ver'));
  perform t.throws(format($q$select public.admin_review_profile(%L, true)$q$, t.id('sana')), 'no_permission');
  perform t.login(t.id('boss'));
  perform public.admin_review_profile(t.id('sana'), true);
  perform public.admin_set_staff_permissions(t.id('ver'), '{"approve_profiles": true}');
  perform t.login(t.id('ver'));
  perform public.admin_review_profile(t.id('hamza'), true);
  -- reports are off for verifiers by default
  perform t.throws($q$select public.admin_report(current_date - 6, current_date, 'day')$q$, 'no_permission');
  -- a matchmaker with messages switched off
  perform t.login(t.id('boss'));
  perform public.admin_set_staff_permissions(t.id('mm'), '{"messages": false, "reveal_contacts": false}');
  perform t.login(t.id('mm'));
  perform t.throws(format($q$select public.admin_send_message('Hi', 'Hello there', array[%L::uuid])$q$, t.id('ali')), 'no_permission');
  perform t.throws(format($q$select public.admin_reveal_contact(%L)$q$, t.id('ali')), 'no_permission');
  -- the role's own limits still apply (a matchmaker cannot approve payments, whatever the ticks)
  perform t.throws(format($q$select public.admin_record_payment(%L, 'basic', 'cash', 4000)$q$, t.id('ali')), 'not_authorized');
  -- changing the role drops ticks the new role does not have
  perform t.out();
  update public.staff_members set role = 'accountant' where user_id = t.id('mm');
  if (select permissions from public.staff_members where user_id = t.id('mm')) <> '{"reveal_contacts": false}' then
    raise exception 'role change: %', (select permissions from public.staff_members where user_id = t.id('mm')); end if;
  update public.staff_members set role = 'matchmaker', permissions = '{}' where user_id = t.id('mm');

  perform t.login(t.id('boss'));
  r := public.admin_staff_overview(30);
  if not (r @> jsonb_build_array(jsonb_build_object('name', 'Checker10', 'activity', jsonb_build_object('profiles_approved', 1)))) then
    raise exception 'overview activity: %', r; end if;
  if not (r @> jsonb_build_array(jsonb_build_object('name', 'Boss10', 'activity', jsonb_build_object('profiles_approved', 1)))) then
    raise exception 'overview boss: %', r; end if;

  -- ================================================================ reports
  perform t.login(t.id('acc'));
  perform public.admin_record_payment(t.id('ali'), 'basic', 'cash', 4000);
  r := public.admin_report(current_date - 6, current_date, 'day');
  if (r -> 'kpis' ->> 'approvals')::int < 2 or (r -> 'kpis' ->> 'revenue')::int < 4000 or (r -> 'kpis' ->> 'signups')::int < 4 then
    raise exception 'kpis: %', r -> 'kpis'; end if;
  if jsonb_array_length(r -> 'series') <> 7 then raise exception 'series length: %', jsonb_array_length(r -> 'series'); end if;
  select sum((e ->> 'signups_m')::int + (e ->> 'signups_f')::int), sum((e ->> 'revenue')::int) into v_n, i
    from jsonb_array_elements(r -> 'series') e;
  if v_n <> (r -> 'kpis' ->> 'signups')::int or i <> (r -> 'kpis' ->> 'revenue')::int then
    raise exception 'series do not add up to totals: % % vs %', v_n, i, r -> 'kpis'; end if;
  if not (r -> 'staff' @> '[{"name":"Checker10","profiles_approved":1},{"name":"Counter10","payments":1}]') then
    raise exception 'staff table: %', r -> 'staff'; end if;
  if not (r -> 'money_by_plan' @> '[{"plan":"basic","count":1,"amount":4000}]') then raise exception 'money by plan: %', r -> 'money_by_plan'; end if;
  if not (r -> 'cities' @> '[{"city":"Testabad"}]') then raise exception 'cities: %', r -> 'cities'; end if;
  if (r -> 'funnel' -> 0 ->> 'n')::int < (r -> 'funnel' -> 2 ->> 'n')::int then raise exception 'funnel: %', r -> 'funnel'; end if;
  r := public.admin_report(current_date - 60, current_date, 'week');
  if jsonb_array_length(r -> 'series') not between 9 and 10 then raise exception 'weeks: %', jsonb_array_length(r -> 'series'); end if;
  r := public.admin_report(current_date - 365, current_date, 'month');
  if jsonb_array_length(r -> 'series') not between 12 and 13 then raise exception 'months'; end if;
  perform t.throws($q$select public.admin_report(current_date, current_date - 1, 'day')$q$, 'invalid_input');
  perform t.throws($q$select public.admin_report(current_date - 800, current_date, 'day')$q$, 'invalid_input');
  perform t.throws($q$select public.admin_report(current_date - 1, current_date, 'year')$q$, 'invalid_input');
  perform t.login(t.id('boss'));
  perform public.admin_set_staff_permissions(t.id('ver'), '{"reports": true}');
  perform t.login(t.id('ver'));
  perform public.admin_report(current_date - 6, current_date, 'day');

  -- =============================================================== settings
  perform t.login(t.id('ver'));
  perform t.throws($q$select public.admin_save_setting('photo_rules', '{"max_photos": 2}')$q$, 'not_authorized');
  perform t.throws($q$select public.admin_update_plan('basic', 5000, 90, 10, true)$q$, 'not_authorized');
  perform t.throws($q$select public.admin_save_lookup('city', null, 'New Town', null, 100, true)$q$, 'not_authorized');
  perform t.login(t.id('boss'));
  perform t.throws($q$select public.admin_save_setting('photo_rules', '{"max_photos": 40}')$q$, 'invalid_input');
  perform t.throws($q$select public.admin_save_setting('photo_rules', '{"max_photos": "lots"}')$q$, 'invalid_input');
  perform t.throws($q$select public.admin_save_setting('colour', '{}')$q$, 'invalid_input');
  perform public.admin_save_setting('photo_rules', '{"max_photos": 2}');
  perform t.out();
  insert into public.profile_photos (profile_id, storage_path) values (t.id('ali'), t.id('ali') || '/a.jpg'), (t.id('ali'), t.id('ali') || '/b.jpg');
  perform t.throws(format($q$insert into public.profile_photos (profile_id, storage_path) values (%L, %L)$q$, t.id('ali'), t.id('ali') || '/c.jpg'), 'too_many_photos');
  update public.profile_photos set status = 'rejected' where storage_path = t.id('ali') || '/b.jpg';
  insert into public.profile_photos (profile_id, storage_path) values (t.id('ali'), t.id('ali') || '/c.jpg');
  perform t.login(t.id('boss'));
  perform public.admin_save_setting('photo_rules', '{"max_photos": 6}');
  perform public.admin_save_setting('safety', '{"number_view_alert": 5}');

  perform t.login(t.id('acc'));
  perform t.throws($q$select public.admin_update_plan('free', 100, 0, 5, true)$q$, 'invalid_input');
  perform t.throws($q$select public.admin_update_plan('basic', 0, 90, 5, true)$q$, 'invalid_input');
  perform t.throws($q$select public.admin_update_plan('gold', 100, 90, 5, true)$q$, 'not_found');
  perform public.admin_update_plan('basic', 4500, 120, 8, true, 'Basic plus');
  perform t.out();
  if (select row(price_pkr, duration_days, daily_interest_limit, name_en) from public.plans where id = 'basic')
     is distinct from row(4500, 120, 8, 'Basic plus'::text) then raise exception 'plan not saved'; end if;
  if not exists (select 1 from public.audit_log where action = 'plan_updated' and details -> 'old' ->> 'price' = '4000') then
    raise exception 'plan audit'; end if;
  -- an accountant with payments switched off cannot change prices
  perform t.login(t.id('boss'));
  perform public.admin_set_staff_permissions(t.id('acc'), '{"payments": false}');
  perform t.login(t.id('acc'));
  perform t.throws($q$select public.admin_update_plan('basic', 4000, 90, 5, true)$q$, 'no_permission');
  perform t.login(t.id('boss'));
  perform public.admin_set_staff_permissions(t.id('acc'), '{"payments": true}');

  v_val := public.admin_save_lookup('city', null, 'Pak Pattan Sharif', 'پاکپتن شریف', 50, true);
  if v_val <> 'pak_pattan_sharif' then raise exception 'slug: %', v_val; end if;
  perform t.throws($q$select public.admin_save_lookup('city', null, 'Pak-Pattan Sharif', null, 50, true)$q$, 'already_exists');
  perform t.throws($q$select public.admin_save_lookup('colour', null, 'Blue', null, 50, true)$q$, 'invalid_input');
  perform t.throws($q$select public.admin_save_lookup('city', 'nowhere_xyz', 'Nowhere', null, 50, true)$q$, 'not_found');
  perform public.admin_save_lookup('city', 'pak_pattan_sharif', 'Pakpattan', 'پاکپتن', 60, false);
  perform t.out();
  if (select row(label_en, sort_order, is_active) from public.lookups where category = 'city' and value = 'pak_pattan_sharif')
     is distinct from row('Pakpattan'::text, 60, false) then raise exception 'lookup edit'; end if;
  perform t.login(t.id('boss'));
  r := public.admin_lookup_usage('city');
  if (r ->> 'Testabad')::int < 4 then raise exception 'usage: %', r; end if;

  -- ======================================================== blocked numbers
  perform t.login(t.id('ver'));
  perform t.throws($q$select public.admin_block_number('03001112223', 'Fake profiles')$q$, 'not_authorized');
  perform t.login(t.id('boss'));
  perform t.throws($q$select public.admin_block_number('12', 'Fake profiles')$q$, 'invalid_input');
  perform t.throws($q$select public.admin_block_number('03001112223', '')$q$, 'invalid_input');
  if public.admin_block_number('+92 300 111-2223', 'Made fake profiles') <> '03001112223' then raise exception 'block normalise'; end if;
  perform t.out();
  perform t.throws(format($q$insert into public.profile_private (profile_id, whatsapp_number) values (%L, '0300 1112223')$q$, t.id('sana')), 'number_blocked');
  insert into public.profile_private (profile_id, contact_phone) values (t.id('sana'), '03004445556')
    on conflict (profile_id) do update set contact_phone = excluded.contact_phone;
  perform t.throws(format($q$update public.profile_private set contact_phone = '923001112223' where profile_id = %L$q$, t.id('sana')), 'number_blocked');
  perform t.throws(format($q$insert into public.phone_verifications (profile_id, phone_digits, code) values (%L, '923001112223', 'ZJ-1')$q$, t.id('sana')), 'number_blocked');
  perform t.login(t.id('boss'));
  perform public.admin_unblock_number('0300-1112223');
  perform t.throws($q$select public.admin_unblock_number('0300-1112223')$q$, 'not_found');
  perform t.out();
  update public.profile_private set contact_phone = '03001112223' where profile_id = t.id('sana');
  perform t.login(t.id('boss'));
  perform public.admin_block_number('03001112223', 'Made fake profiles');
  -- editing another field is still fine while the number is blocked
  perform t.out();
  update public.profile_private set last_name = 'Khan' where profile_id = t.id('sana');

  -- ================================================================ safety
  insert into public.profile_private (profile_id, contact_phone) values (t.id('hamza'), '0300-4445556')
    on conflict (profile_id) do update set contact_phone = excluded.contact_phone;
  insert into public.profile_private (profile_id, whatsapp_number) values (t.id('ali'), '+923004445556')
    on conflict (profile_id) do update set whatsapp_number = excluded.whatsapp_number;
  insert into storage.objects (bucket_id, name, metadata) values
    ('profile-photos', t.id('ali') || '/a.jpg', '{"eTag": "\"same-file\""}'),
    ('profile-photos', t.id('hamza') || '/x.jpg', '{"eTag": "\"same-file\""}'),
    ('profile-photos', t.id('ali') || '/c.jpg', '{"eTag": "\"other-file\""}');
  insert into public.profile_photos (profile_id, storage_path) values (t.id('hamza'), t.id('hamza') || '/x.jpg');
  for i in 1..6 loop
    insert into public.profiles (first_name, gender, date_of_birth, status, approved_at, city, source, listing_consent)
    values ('Viewed' || i, 'female', '2000-01-01'::date + i, 'active', now(), 'Viewtown', 'bureau_offline', true) returning id into v_pid;
    insert into public.number_views (viewer_profile_id, owner_profile_id) values (t.id('ali'), v_pid);
  end loop;
  insert into public.reports (reporter_profile_id, reported_profile_id, reason) values
    (t.id('sana'), t.id('ali'), 'asking_for_money'), (t.id('hamza'), t.id('ali'), 'fake_profile');

  perform t.login(t.id('mm'));
  perform t.throws('select public.admin_safety()', 'not_authorized');
  perform t.login(t.id('ver'));
  r := public.admin_safety(7);
  if (r ->> 'full_numbers')::boolean then raise exception 'verifier sees full numbers'; end if;
  if not (r -> 'same_phone' @> '[{"phone":"0300••••556"}]') then raise exception 'masked same phone: %', r -> 'same_phone'; end if;
  if jsonb_array_length((select e -> 'profiles' from jsonb_array_elements(r -> 'same_phone') e where e ->> 'phone' = '0300••••556')) <> 2 then
    raise exception 'same phone profiles: %', r -> 'same_phone'; end if;
  if jsonb_array_length(r -> 'same_photo') <> 1 or jsonb_array_length(r -> 'same_photo' -> 0 -> 'profiles') <> 2 then
    raise exception 'same photo: %', r -> 'same_photo'; end if;
  if not (r -> 'same_person' @> '[{"name":"hamza","dob":"1996-08-15"}]') then raise exception 'same person: %', r -> 'same_person'; end if;
  if not (r -> 'heavy_viewers' @> jsonb_build_array(jsonb_build_object('profile', jsonb_build_object('name', 'Ali'), 'busiest_day', 6))) then
    raise exception 'heavy viewers: %', r -> 'heavy_viewers'; end if;
  if not (r -> 'reported' @> jsonb_build_array(jsonb_build_object('profile', jsonb_build_object('name', 'Ali'), 'total', 2, 'open', 2))) then
    raise exception 'reported: %', r -> 'reported'; end if;
  if not (r -> 'blocked' @> '[{"phone":"0300••••223","reason":"Made fake profiles"}]') or r -> 'blocked' -> 0 ->> 'key' is not null then
    raise exception 'blocked list for verifier: %', r -> 'blocked'; end if;
  if jsonb_array_length(r -> 'blocked' -> 0 -> 'profiles') <> 1 then raise exception 'blocked profile in use: %', r -> 'blocked'; end if;
  perform t.login(t.id('boss'));
  r := public.admin_safety(7);
  if not (r -> 'same_phone' @> '[{"phone":"03004445556"}]') or not (r -> 'blocked' @> '[{"key":"03001112223"}]') then
    raise exception 'super admin full numbers: %', r; end if;
  perform t.out();
  raise notice 'admin phase 4 tests passed';
end $$;

rollback;
