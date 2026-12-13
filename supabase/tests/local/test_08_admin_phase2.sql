-- Staff panel phase 2: members search, tick-many actions, bureau page.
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
  ('00000000-0000-0000-0000-00000000f8a1', 'boss8@example.com', '920000800001', now(), '{"full_name":"Boss8"}', now()),
  ('00000000-0000-0000-0000-00000000f8a2', 'checker8@example.com', '920000800002', now(), '{"full_name":"Checker8"}', now()),
  ('00000000-0000-0000-0000-00000000f8a4', 'acct8@example.com', '920000800004', now(), '{"full_name":"Counter8"}', now()),
  ('00000000-0000-0000-0000-00000000f8b1', 'hina8@example.com', '920000800011', now(), '{"full_name":"Hina"}', now() - interval '3 days'),
  ('00000000-0000-0000-0000-00000000f8b2', 'asad8@example.com', '920000800012', now(), '{"full_name":"Asad"}', now() - interval '100 days'),
  ('00000000-0000-0000-0000-00000000f8c1', 'bowner8@example.com', '920000800021', now(), '{"full_name":"Bureau Owner"}', now()),
  ('00000000-0000-0000-0000-00000000f8c2', 'bstaff8@example.com', '920000800022', now(), '{"full_name":"Bureau Staff"}', null);
insert into public.staff_members (user_id, role, display_name) values
  ('00000000-0000-0000-0000-00000000f8a1', 'super_admin', 'Boss8'),
  ('00000000-0000-0000-0000-00000000f8a2', 'verifier', 'Checker8'),
  ('00000000-0000-0000-0000-00000000f8a4', 'accountant', 'Counter8');
insert into t.ids (name, id) values
  ('boss', '00000000-0000-0000-0000-00000000f8a1'), ('checker', '00000000-0000-0000-0000-00000000f8a2'),
  ('acct', '00000000-0000-0000-0000-00000000f8a4'),
  ('hina_u', '00000000-0000-0000-0000-00000000f8b1'), ('asad_u', '00000000-0000-0000-0000-00000000f8b2'),
  ('bown', '00000000-0000-0000-0000-00000000f8c1'), ('bstaff', '00000000-0000-0000-0000-00000000f8c2');

insert into public.bureaus (code, name, city, status, phone) values ('TB8', 'Test Bureau Eight', 'Multan', 'active', '0611234567');
insert into t.ids (name, id) select 'b8', id from public.bureaus where code = 'TB8';
insert into public.bureau_members (bureau_id, user_id, role) values
  (t.id('b8'), t.id('bown'), 'owner'), (t.id('b8'), t.id('bstaff'), 'staff');

insert into public.profiles (owner_user_id, first_name, gender, date_of_birth, status, approved_at, city, sect, caste,
                             education_level, marital_status, legacy_ref)
values (t.id('hina_u'), 'Hina', 'female', current_date - interval '26 years 2 months', 'active', now(), 'Testabad',
        'sunni_hanafi', 'Arain', 'masters', 'never_married', 'WA-4411'),
       (t.id('asad_u'), 'Asad', 'male', current_date - interval '33 years 1 month', 'active', now(), 'Testabad',
        'shia', 'Jatt', 'bachelors', 'divorced', null);
insert into t.ids (name, id) select 'hina', id from public.profiles where owner_user_id = t.id('hina_u');
insert into t.ids (name, id) select 'asad', id from public.profiles where owner_user_id = t.id('asad_u');
insert into public.profiles (first_name, gender, date_of_birth, status, approved_at, city, source, bureau_id, listing_consent)
values ('Sadia', 'female', current_date - interval '24 years', 'active', now(), 'Testabad', 'bureau_offline', t.id('b8'), true),
       ('Kamran', 'male', current_date - interval '29 years', 'pending_review', null, 'Multan', 'bureau_offline', t.id('b8'), false);
insert into t.ids (name, id) select 'sadia', id from public.profiles where first_name = 'Sadia' and bureau_id = t.id('b8');
insert into t.ids (name, id) select 'kamran', id from public.profiles where first_name = 'Kamran' and bureau_id = t.id('b8');
insert into public.profile_private (profile_id, contact_phone, last_name) values (t.id('sadia'), '0300 7654321', 'Malik')
on conflict (profile_id) do update set contact_phone = excluded.contact_phone, last_name = excluded.last_name;
insert into public.profile_photos (profile_id, storage_path, status, is_display) values (t.id('hina'), t.id('hina') || '/h.jpg', 'pending', true);
insert into public.subscriptions (profile_id, plan_id, starts_at, ends_at) values (t.id('asad'), 'premium', now() - interval '1 day', now() + interval '20 days');

do $$
declare r jsonb; v_codes text[]; v_n int;
begin
  -- ---------------------------------------------------------------- search & filters
  perform t.login(t.id('checker'));
  r := public.admin_search_members('{"city":"testabad"}', 'newest', 50, 0);
  select array_agg(e ->> 'first_name' order by e ->> 'first_name') into v_codes from jsonb_array_elements(r -> 'items') e
   where e ->> 'first_name' in ('Hina', 'Asad', 'Sadia');
  if v_codes <> array['Asad', 'Hina', 'Sadia'] then raise exception 'city filter: %', r; end if;
  if (r ->> 'total')::int < 3 then raise exception 'total too small: %', r; end if;
  r := public.admin_search_members('{"city":"testabad","gender":"female","age_min":"25","age_max":"27"}');
  if (select count(*) from jsonb_array_elements(r -> 'items') e where e ->> 'first_name' in ('Hina', 'Asad', 'Sadia')) <> 1
     or not (r -> 'items' @> jsonb_build_array(jsonb_build_object('first_name', 'Hina', 'age', 26))) then
    raise exception 'age/gender filter: %', r;
  end if;
  r := public.admin_search_members('{"education_min":"masters","city":"testabad"}');
  if jsonb_array_length(r -> 'items') <> 1 or r -> 'items' -> 0 ->> 'first_name' <> 'Hina' then raise exception 'education filter: %', r; end if;
  r := public.admin_search_members('{"plan":"premium"}');
  if not (r -> 'items' @> jsonb_build_array(jsonb_build_object('first_name', 'Asad', 'plan', 'premium'))) then raise exception 'plan filter: %', r; end if;
  r := public.admin_search_members('{"plan":"free","city":"testabad"}');
  if r -> 'items' @> jsonb_build_array(jsonb_build_object('first_name', 'Asad')) then raise exception 'free filter wrong: %', r; end if;
  r := public.admin_search_members(jsonb_build_object('bureau', t.id('b8')), 'name');
  select array_agg(e ->> 'first_name' order by ord) into v_codes from jsonb_array_elements(r -> 'items') with ordinality x(e, ord);
  if v_codes <> array['Kamran', 'Sadia'] then raise exception 'bureau filter / name sort: %', r; end if;
  if r -> 'items' -> 1 -> 'bureau' ->> 'code' <> 'TB8' then raise exception 'bureau in row: %', r; end if;
  r := public.admin_search_members('{"photo":"pending","city":"testabad"}');
  if jsonb_array_length(r -> 'items') <> 1 or (r -> 'items' -> 0 ->> 'photos_pending')::int <> 1
     or r -> 'items' -> 0 ->> 'photo' <> t.id('hina') || '/h.jpg' then raise exception 'photo filter: %', r; end if;
  r := public.admin_search_members('{"active":"inactive90","city":"testabad"}');
  if not (r -> 'items' @> '[{"first_name":"Asad"}]') or r -> 'items' @> '[{"first_name":"Hina"}]' then raise exception 'inactive filter: %', r; end if;
  r := public.admin_search_members('{"active":"7","city":"testabad"}');
  if not (r -> 'items' @> '[{"first_name":"Hina"}]') or r -> 'items' @> '[{"first_name":"Asad"}]' then raise exception 'active filter: %', r; end if;
  r := public.admin_search_members('{"marital_status":"divorced","sect":"shia"}');
  if not (r -> 'items' @> '[{"first_name":"Asad"}]') then raise exception 'marital/sect filter: %', r; end if;
  r := public.admin_search_members('{"q":"WA-4411"}');
  if jsonb_array_length(r -> 'items') <> 1 then raise exception 'legacy ref search: %', r; end if;
  -- non-owner: no emails / phones in rows, and searching by phone finds nothing
  r := public.admin_search_members('{"q":"hina8@example.com"}');
  if jsonb_array_length(r -> 'items') <> 0 then raise exception 'verifier must not search by email: %', r; end if;
  r := public.admin_search_members('{"city":"testabad"}', 'age_young');
  if r -> 'items' -> 0 ->> 'email' is not null or r -> 'items' -> 0 ->> 'contact_phone' is not null then raise exception 'verifier sees contact: %', r; end if;
  if r -> 'items' -> 0 ->> 'first_name' <> 'Sadia' then raise exception 'age sort: %', r; end if;
  -- paging
  r := public.admin_search_members('{"city":"testabad"}', 'name', 1, 1);
  if jsonb_array_length(r -> 'items') <> 1 or r -> 'items' -> 0 ->> 'first_name' <> 'Hina' or (r ->> 'total')::int < 3 then raise exception 'paging: %', r; end if;
  perform t.throws($q$ select public.admin_search_members('{}', 'bogus') $q$, 'invalid_input');
  -- export: owner only
  perform t.throws($q$ select public.admin_search_members('{}', 'newest', 100, 0, true) $q$, 'not_authorized');
  r := public.admin_member_filter_options();
  if not (r -> 'cities' ? 'testabad') or not (r -> 'bureaus' @> '[{"code":"TB8"}]') then raise exception 'filter options: %', r; end if;

  -- accountant can search but not act
  perform t.login(t.id('acct'));
  r := public.admin_search_members('{"city":"testabad"}');
  perform t.throws(format($q$ select public.admin_bulk_profiles(array[%L]::uuid[], 'pause') $q$, t.id('hina')), 'not_authorized');

  -- owner sees contact details, can search by email and phone, can export
  perform t.login(t.id('boss'));
  r := public.admin_search_members('{"q":"hina8@example.com"}');
  if jsonb_array_length(r -> 'items') <> 1 or r -> 'items' -> 0 ->> 'email' <> 'hina8@example.com' then raise exception 'owner email search: %', r; end if;
  r := public.admin_search_members('{"q":"0300-7654321"}');
  if jsonb_array_length(r -> 'items') <> 1 or r -> 'items' -> 0 ->> 'last_name' <> 'Malik' then raise exception 'owner phone search: %', r; end if;
  r := public.admin_search_members('{"city":"testabad"}', 'newest', 100, 0, true);
  if jsonb_array_length(r -> 'items') < 3 then raise exception 'export rows: %', r; end if;
  perform t.out();
  if not exists (select 1 from public.audit_log where action = 'members_exported' and actor_id = t.id('boss')) then
    raise exception 'export not logged';
  end if;

  -- ---------------------------------------------------------------- tick-many actions
  perform t.login(t.id('checker'));
  perform t.throws(format($q$ select public.admin_bulk_profiles(array[%L]::uuid[], 'suspend') $q$, t.id('hina')), 'invalid_input');
  perform t.throws(format($q$ select public.admin_bulk_profiles(array[%L]::uuid[], 'delete', 'spam') $q$, t.id('hina')), 'not_authorized');
  perform t.throws(format($q$ select public.admin_bulk_profiles(array[%L]::uuid[], 'grant_plan', 'gift', 'basic:30') $q$, t.id('hina')), 'not_authorized');
  r := public.admin_bulk_profiles(array[t.id('hina'), t.id('asad'), t.id('kamran')], 'suspend', 'Fake details reported');
  if (r ->> 'done')::int <> 3 then raise exception 'bulk suspend: %', r; end if;
  if (select count(*) from public.profiles where id in (t.id('hina'), t.id('asad')) and status = 'suspended') <> 2 then raise exception 'not suspended'; end if;
  perform t.out();
  if (select count(*) from public.audit_log where action = 'profile_status_changed' and details ->> 'bulk' = 'true'
        and entity_id in (t.id('hina')::text, t.id('asad')::text)) <> 2 then raise exception 'bulk not logged'; end if;
  perform t.login(t.id('checker'));
  -- reactivate: Kamran was never approved, so he is skipped
  r := public.admin_bulk_profiles(array[t.id('hina'), t.id('asad'), t.id('kamran')], 'reactivate');
  if (r ->> 'done')::int <> 2 or not (r -> 'skipped' @> '[{"why":"never approved"}]') then raise exception 'bulk reactivate: %', r; end if;
  r := public.admin_bulk_profiles(array[t.id('hina'), t.id('hina')], 'feature');
  if (r ->> 'done')::int <> 1 or not (select is_featured from public.profiles where id = t.id('hina')) then raise exception 'feature: %', r; end if;
  r := public.admin_bulk_profiles(array[t.id('hina')], 'feature');
  if (r ->> 'done')::int <> 0 then raise exception 'feature twice should skip: %', r; end if;
  perform t.out();
  if not exists (select 1 from public.audit_log where action = 'profile_edited' and entity_id = t.id('hina')::text
                   and details -> 'changes' ? 'is_featured') then raise exception 'feature not in history'; end if;
  perform t.login(t.id('checker'));
  r := public.admin_bulk_profiles(array[t.id('hina'), t.id('asad')], 'note', 'Called on Monday, no answer');
  if (select count(*) from public.profile_notes where body = 'Called on Monday, no answer') <> 2 then raise exception 'bulk note'; end if;
  r := public.admin_bulk_profiles(array[t.id('asad')], 'pause');
  if (select status from public.profiles where id = t.id('asad')) <> 'paused' then raise exception 'pause'; end if;

  -- a verifier who belongs to the bureau can't act on its profiles
  perform t.out();
  insert into public.staff_members (user_id, role, display_name) values (t.id('bown'), 'verifier', 'Owner Verifier');
  perform t.login(t.id('bown'));
  r := public.admin_bulk_profiles(array[t.id('sadia'), t.id('hina')], 'unfeature');
  if not (r -> 'skipped' @> '[{"why":"your own bureau"}]') then raise exception 'own bureau not skipped: %', r; end if;
  perform t.out();
  delete from public.staff_members where user_id = t.id('bown');

  -- owner: grant plan and soft delete
  perform t.login(t.id('boss'));
  r := public.admin_bulk_profiles(array[t.id('hina'), t.id('sadia')], 'grant_plan', 'Eid gift', 'basic:30');
  if (r ->> 'done')::int <> 2 or private.profile_tier(t.id('hina')) <> 'basic' then raise exception 'grant plan: %', r; end if;
  perform t.throws(format($q$ select public.admin_bulk_profiles(array[%L]::uuid[], 'grant_plan', 'x gift', 'gold:30') $q$, t.id('hina')), 'invalid_input');
  r := public.admin_bulk_profiles(array[t.id('asad')], 'delete', 'Asked to be removed');
  if (select status from public.profiles where id = t.id('asad')) <> 'deleted' then raise exception 'bulk delete'; end if;
  r := public.admin_search_members('{"city":"testabad"}');
  if r -> 'items' @> '[{"first_name":"Asad"}]' then raise exception 'deleted shown by default'; end if;
  r := public.admin_search_members('{"city":"testabad","status":"deleted"}');
  if not (r -> 'items' @> '[{"first_name":"Asad"}]') then raise exception 'deleted filter'; end if;

  -- ---------------------------------------------------------------- bureau page
  r := public.admin_bureau_detail(t.id('b8'));
  if r -> 'bureau' ->> 'code' <> 'TB8' or (r -> 'counts' ->> 'total')::int <> 2 or (r -> 'counts' ->> 'active')::int <> 1
     or (r -> 'counts' ->> 'suspended')::int <> 1 or (r -> 'counts' ->> 'female')::int <> 1
     or (r -> 'counts' ->> 'listed')::int <> 1 then raise exception 'bureau counts: %', r -> 'counts'; end if;
  if jsonb_array_length(r -> 'team') <> 2 or r -> 'team' -> 0 ->> 'role' <> 'owner' or r -> 'team' -> 0 ->> 'email' <> 'bowner8@example.com' then
    raise exception 'bureau team: %', r -> 'team';
  end if;
  if jsonb_array_length(r -> 'monthly') < 1 then raise exception 'monthly: %', r; end if;

  perform public.admin_update_bureau(t.id('b8'), '{"name":"Test Bureau 8","phone":"0617654321","share_numbers_with_bureaus":true}', 'Owner called');
  if (public.admin_bureau_detail(t.id('b8')) -> 'bureau' ->> 'name') <> 'Test Bureau 8' then raise exception 'bureau edit'; end if;
  perform t.throws(format($q$ select public.admin_update_bureau(%L, '{"status":"active"}') $q$, t.id('b8')), 'invalid_input');
  perform public.admin_update_bureau(t.id('b8'), '{"name":"Test Bureau 8"}');  -- no change, no log
  perform t.out();
  if (select count(*) from public.audit_log where action = 'bureau_edited' and entity_id = t.id('b8')::text) <> 1 then raise exception 'bureau edit log count'; end if;
  perform t.login(t.id('boss'));

  r := public.admin_bureau_share(t.id('b8'), false, true);
  if (r ->> 'enabled')::boolean or r ->> 'code' is null then raise exception 'share: %', r; end if;
  perform public.admin_bureau_share(t.id('b8'), true);
  perform t.out();
  if (select share_code from public.bureaus where id = t.id('b8')) <> r ->> 'code' then raise exception 'share code changed without asking'; end if;
  perform t.login(t.id('boss'));

  perform t.throws(format($q$ select public.admin_set_bureau_member(%L, %L, false) $q$, t.id('b8'), t.id('bown')), 'invalid_state');
  perform public.admin_set_bureau_member(t.id('b8'), t.id('bstaff'), false, 'Left the bureau');
  perform t.out();
  if (select is_active from public.bureau_members where user_id = t.id('bstaff')) then raise exception 'team member not turned off'; end if;
  perform t.login(t.id('boss'));

  perform public.admin_add_bureau_note(t.id('b8'), 'Visited office, looks genuine');
  r := public.admin_bureau_detail(t.id('b8'));
  if r -> 'notes' -> 0 ->> 'body' <> 'Visited office, looks genuine' or r -> 'notes' -> 0 ->> 'by' <> 'Boss8' then raise exception 'notes: %', r -> 'notes'; end if;
  if (select count(*) from jsonb_array_elements(r -> 'history') e
       where e ->> 'action' in ('bureau_edited', 'bureau_share_changed', 'bureau_login_off')) < 4 then
    raise exception 'bureau history: %', r -> 'history';
  end if;
  perform public.admin_delete_bureau_note((r -> 'notes' -> 0 ->> 'id')::uuid);
  if jsonb_array_length(public.admin_bureau_detail(t.id('b8')) -> 'notes') <> 0 then raise exception 'note not deleted'; end if;

  -- only the owner can open or change bureau pages; nobody reads notes directly
  perform t.login(t.id('checker'));
  perform t.throws(format($q$ select public.admin_bureau_detail(%L) $q$, t.id('b8')), 'not_authorized');
  perform t.throws(format($q$ select public.admin_update_bureau(%L, '{"name":"X Y"}') $q$, t.id('b8')), 'not_authorized');
  perform t.throws(format($q$ select public.admin_bureau_share(%L, false) $q$, t.id('b8')), 'not_authorized');
  perform t.throws(format($q$ select public.admin_add_bureau_note(%L, 'hi') $q$, t.id('b8')), 'not_authorized');
  perform t.throws($q$ select count(*) from public.bureau_notes $q$, 'permission denied');
  perform t.login(t.id('hina_u'));
  perform t.throws($q$ select public.admin_search_members('{}') $q$, 'not_authorized');
  perform t.out();
end $$;

rollback;
\echo 'admin phase 2: OK'
