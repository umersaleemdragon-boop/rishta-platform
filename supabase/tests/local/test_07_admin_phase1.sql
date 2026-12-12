-- Staff panel phase 1: member page, history, staff controls, photo controls, Done lists with Undo.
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
grant execute on all functions in schema t to anon, authenticated;

-- ------------------------------------------------------------------ setup ----
insert into auth.users (id, email, phone, phone_confirmed_at, raw_user_meta_data, last_sign_in_at) values
  ('00000000-0000-0000-0000-00000000f0a1', 'boss@example.com', '920000700001', now(), '{"full_name":"Boss"}', now()),
  ('00000000-0000-0000-0000-00000000f0a2', 'checker@example.com', '920000700002', now(), '{"full_name":"Checker"}', now()),
  ('00000000-0000-0000-0000-00000000f0a3', 'mm@example.com', '920000700003', now(), '{"full_name":"Matcher"}', now()),
  ('00000000-0000-0000-0000-00000000f0a4', 'acct@example.com', '920000700004', now(), '{"full_name":"Counter"}', now()),
  ('00000000-0000-0000-0000-00000000f0b1', 'zara@example.com', '920000700011', now(), '{"full_name":"Zara Member"}', now() - interval '2 days'),
  ('00000000-0000-0000-0000-00000000f0b2', 'omar@example.com', '920000700012', now(), '{"full_name":"Omar Member"}', null);
insert into public.staff_members (user_id, role, display_name) values
  ('00000000-0000-0000-0000-00000000f0a1', 'super_admin', 'Boss'),
  ('00000000-0000-0000-0000-00000000f0a2', 'verifier', 'Checker'),
  ('00000000-0000-0000-0000-00000000f0a3', 'matchmaker', 'Matcher'),
  ('00000000-0000-0000-0000-00000000f0a4', 'accountant', 'Counter');
insert into t.ids (name, id) values
  ('boss', '00000000-0000-0000-0000-00000000f0a1'), ('checker', '00000000-0000-0000-0000-00000000f0a2'),
  ('mm', '00000000-0000-0000-0000-00000000f0a3'), ('acct', '00000000-0000-0000-0000-00000000f0a4'),
  ('zara_u', '00000000-0000-0000-0000-00000000f0b1'), ('omar_u', '00000000-0000-0000-0000-00000000f0b2');

-- Zara makes her own profile (as herself) so "profile_created" is recorded for her.
select t.login(t.id('zara_u'));
insert into public.profiles (owner_user_id, first_name, gender, date_of_birth, city, education_level, height_cm, sect)
values (t.id('zara_u'), 'Zara', 'female', '1998-04-01', 'Lahore', 'bachelors', 160, 'sunni_hanafi');
select t.out();
insert into t.ids (name, id) select 'zara', id from public.profiles where owner_user_id = t.id('zara_u');
insert into public.profiles (owner_user_id, first_name, gender, date_of_birth, status, approved_at, city)
values (t.id('omar_u'), 'Omar', 'male', '1995-02-02', 'active', now(), 'Lahore');
insert into t.ids (name, id) select 'omar', id from public.profiles where owner_user_id = t.id('omar_u');
insert into public.profile_private (profile_id, contact_phone, last_name)
values (t.id('zara'), '03001234567', 'Khan') on conflict (profile_id) do update set contact_phone = excluded.contact_phone, last_name = excluded.last_name;

do $$
declare
  ov jsonb; r jsonb; v_b uuid; v_req uuid; v_pv uuid; v_ph1 uuid; v_ph2 uuid; v_n int;
begin
  -- the member submits for review; history records it
  perform t.login(t.id('zara_u'));
  update public.profiles set status = 'pending_review', about = 'Teacher, loves books' where id = t.id('zara');
  perform t.out();

  -- photos uploaded by the member
  insert into public.profile_photos (profile_id, storage_path, is_display, sort_order)
  values (t.id('zara'), t.id('zara') || '/a.jpg', true, 0), (t.id('zara'), t.id('zara') || '/b.jpg', false, 1);
  select id into v_ph1 from public.profile_photos where storage_path = t.id('zara') || '/a.jpg';
  select id into v_ph2 from public.profile_photos where storage_path = t.id('zara') || '/b.jpg';

  -- ---------------------------------------------------------------- approvals + Done tab + Undo
  perform t.login(t.id('checker'));
  perform public.admin_review_profile(t.id('zara'), true);
  perform public.admin_review_photo(v_ph1, true);
  perform public.admin_review_photo(v_ph2, false);
  r := public.admin_recent_decisions('profiles');
  if not exists (select 1 from jsonb_array_elements(r) e where e -> 'profile' ->> 'id' = t.id('zara')::text
                   and e ->> 'action' = 'profile_approved' and e ->> 'by' = 'Checker' and e ->> 'status_now' = 'active') then
    raise exception 'Done tab must show the approval: %', r;
  end if;
  r := public.admin_recent_decisions('photos');
  if (select count(*) from jsonb_array_elements(r) e where e -> 'profile' ->> 'id' = t.id('zara')::text) <> 2 then
    raise exception 'Done tab must show both photo decisions: %', r;
  end if;
  perform t.throws($q$ select public.admin_recent_decisions('bogus') $q$, 'invalid_input');
  -- undo the rejected photo: back to checking
  perform public.admin_reopen_photo(v_ph2);
  if (select status from public.profile_photos where id = v_ph2) <> 'pending' then raise exception 'photo undo failed'; end if;
  perform t.throws(format($q$ select public.admin_reopen_photo(%L) $q$, v_ph2), 'invalid_state');
  -- undo a profile approval: back to the approvals queue
  perform public.admin_set_profile_status(t.id('zara'), 'pending_review', 'Undo approval');
  perform public.admin_review_profile(t.id('zara'), true);

  -- ---------------------------------------------------------------- photo controls
  perform public.admin_set_display_photo(v_ph2);
  if not (select is_display from public.profile_photos where id = v_ph2)
     or (select is_display from public.profile_photos where id = v_ph1) then
    raise exception 'display photo not moved';
  end if;
  r := public.admin_delete_photo(v_ph2, 'Not a real photo');
  if r ->> 0 <> t.id('zara') || '/b.jpg' or r ->> 1 <> t.id('zara') || '/b.t.jpg' then raise exception 'delete paths wrong: %', r; end if;
  if not (select is_display from public.profile_photos where id = v_ph1) then
    raise exception 'another photo must become the display picture';
  end if;
  r := public.admin_photo_library('approved', 'Zara');
  if (r ->> 'total')::int <> 1 or r -> 'items' -> 0 -> 'profile' ->> 'code' is null then raise exception 'library wrong: %', r; end if;
  r := public.admin_photo_library(null, null, 'male');
  if (r ->> 'total')::int <> 0 and exists (select 1 from jsonb_array_elements(r -> 'items') e where e -> 'profile' ->> 'gender' = 'female') then
    raise exception 'gender filter wrong';
  end if;
  perform t.throws($q$ select public.admin_photo_library('everything') $q$, 'invalid_input');

  -- ---------------------------------------------------------------- CNIC check + Undo
  perform t.out();
  insert into public.verification_requests (profile_id, level, cnic_front_path, cnic_back_path, selfie_path, submitted_by)
  values (t.id('zara'), 'cnic', t.id('zara') || '/f.jpg', t.id('zara') || '/b.jpg', t.id('zara') || '/s.jpg', t.id('zara_u'))
  returning id into v_req;
  perform t.login(t.id('checker'));
  perform public.admin_review_verification(v_req, true, '35202-1234567-1');
  if (select verification_level from public.profiles where id = t.id('zara')) <> 'cnic'
     or (select cnic_hash from public.profile_private where profile_id = t.id('zara')) is null then
    raise exception 'cnic approval did not apply';
  end if;
  r := public.admin_recent_decisions('verifications');
  if not exists (select 1 from jsonb_array_elements(r) e where (e ->> 'id')::uuid = v_req and (e ->> 'can_undo')::boolean) then
    raise exception 'verification Done tab wrong: %', r;
  end if;
  perform public.admin_reopen_verification(v_req);
  if (select status from public.verification_requests where id = v_req) <> 'pending'
     or (select cnic_hash from public.profile_private where profile_id = t.id('zara')) is not null
     or (select verification_level from public.profiles where id = t.id('zara')) <> 'phone' then  -- her login phone is verified
    raise exception 'cnic undo did not reset: %, %', (select verification_level from public.profiles where id = t.id('zara')),
      (select status from public.verification_requests where id = v_req);
  end if;
  perform public.admin_review_verification(v_req, true, '35202-1234567-1');

  -- ---------------------------------------------------------------- phone check + Undo keeps the CNIC badge
  perform t.out();
  insert into public.phone_verifications (profile_id, requested_by, phone_digits, code)
  values (t.id('zara'), t.id('zara_u'), private.phone_digits('03001234567'), '482913') returning id into v_pv;
  perform t.login(t.id('checker'));
  perform public.admin_decide_phone_verification(v_pv, true);
  r := public.admin_recent_decisions('phones');
  if not exists (select 1 from jsonb_array_elements(r) e where (e ->> 'id')::uuid = v_pv) then raise exception 'phone Done tab wrong'; end if;
  perform public.admin_reopen_phone_verification(v_pv);
  if (select status from public.phone_verifications where id = v_pv) <> 'pending' then raise exception 'phone undo failed'; end if;
  if (select verification_level from public.profiles where id = t.id('zara')) <> 'cnic' then
    raise exception 'undoing the phone check must not remove the CNIC badge';
  end if;
  perform public.admin_decide_phone_verification(v_pv, true);

  -- ---------------------------------------------------------------- staff edit with reason
  perform t.throws(format($q$ select public.admin_update_profile(%L, '{"city":"Karachi"}', null, '') $q$, t.id('zara')), 'invalid_input');
  perform t.throws(format($q$ select public.admin_update_profile(%L, '{"owner_user_id":null}', null, 'try') $q$, t.id('zara')), 'invalid_input');
  perform t.throws(format($q$ select public.admin_update_profile(%L, null, '{"cnic_hash":"x"}', 'try') $q$, t.id('zara')), 'invalid_input');
  perform public.admin_update_profile(t.id('zara'), '{"city":"Karachi","height_cm":162,"education_level":"masters"}',
                                      '{"last_name":"Ahmed"}', 'Father called to correct details');
  if (select city || height_cm || education_level from public.profiles where id = t.id('zara')) <> 'Karachi162masters'
     or (select last_name from public.profile_private where profile_id = t.id('zara')) <> 'Ahmed' then
    raise exception 'staff edit not saved';
  end if;

  -- ---------------------------------------------------------------- member page
  ov := public.admin_member_overview(t.id('zara'));
  if ov -> 'account' ->> 'email' is not null then raise exception 'only the owner sees login details straight away'; end if;
  if not exists (select 1 from jsonb_array_elements(ov -> 'history') e where e ->> 'action' = 'private_edited' and e -> 'details' ? 'hidden') then
    raise exception 'private edits must be hidden from non-owner staff';
  end if;
  perform t.login(t.id('boss'));
  if public.admin_member_overview(t.id('zara')) -> 'account' ->> 'email' <> 'zara@example.com' then raise exception 'owner must see the login email'; end if;
  ov := public.admin_member_overview(t.id('zara'));
  perform t.login(t.id('checker'));
  if ov -> 'account' ->> 'last_sign_in_at' is null
     or (ov -> 'account' ->> 'blocked')::boolean then
    raise exception 'account section wrong: %', ov -> 'account';
  end if;
  if jsonb_array_length(ov -> 'photos') <> 1 or ov -> 'photos' -> 0 ->> 'reviewed_by' <> 'Checker' then
    raise exception 'photos section wrong: %', ov -> 'photos';
  end if;
  if ov -> 'verifications' -> 0 ->> 'cnic_front_path' is null then raise exception 'verifier must see the CNIC paths'; end if;
  if (select count(*) from jsonb_array_elements(ov -> 'history') e where e ->> 'action' in
        ('profile_created', 'profile_edited', 'private_edited', 'profile_approved', 'photo_uploaded', 'photo_deleted',
         'photo_removed_by_staff', 'photo_approved', 'photo_rejected', 'photo_reopened', 'photo_set_display',
         'verification_submitted', 'verification_approved', 'verification_reopened', 'phone_check_requested',
         'phone_verified', 'phone_check_reopened', 'profile_status_changed')) < 18 then
    raise exception 'history incomplete: %', (select jsonb_agg(distinct e ->> 'action') from jsonb_array_elements(ov -> 'history') e);
  end if;
  -- the staff edit shows old and new values and the reason
  select e into r from jsonb_array_elements(ov -> 'history') e
   where e ->> 'action' = 'profile_edited' and (e -> 'details' ->> 'by_staff')::boolean limit 1;
  if r -> 'details' -> 'changes' -> 'city' ->> 0 <> 'Lahore' or r -> 'details' -> 'changes' -> 'city' ->> 1 <> 'Karachi'
     or r -> 'details' ->> 'reason' <> 'Father called to correct details' or r ->> 'by' <> 'Checker' then
    raise exception 'edit history wrong: %', r;
  end if;
  -- the member's own edit is in history too, marked as made by the owner
  if not exists (select 1 from jsonb_array_elements(ov -> 'history') e
                  where e ->> 'action' = 'profile_edited' and (e ->> 'by_owner')::boolean
                    and e -> 'details' -> 'changes' ? 'about') then
    raise exception 'member edit missing from history';
  end if;
  -- review buttons are not logged twice as edits
  if exists (select 1 from jsonb_array_elements(ov -> 'history') e
              where e ->> 'action' = 'profile_edited' and e -> 'details' -> 'changes' ? 'verification_level'
                and (e -> 'details' ->> 'by_staff')::boolean) then
    raise exception 'review change logged twice';
  end if;

  -- accountant: no phone/email, no CNIC paths, private edits hidden
  perform t.login(t.id('acct'));
  ov := public.admin_member_overview(t.id('zara'));
  if ov -> 'account' ->> 'email' is not null or ov -> 'verifications' -> 0 ->> 'cnic_front_path' is not null then
    raise exception 'accountant sees too much';
  end if;
  if exists (select 1 from jsonb_array_elements(ov -> 'history') e
              where e ->> 'action' = 'private_edited' and not (e -> 'details' ? 'hidden')) then
    raise exception 'accountant sees private edits';
  end if;
  perform t.throws(format($q$ select public.admin_update_profile(%L, '{"city":"Multan"}', null, 'x reason') $q$, t.id('zara')), 'not_authorized');
  perform t.throws($q$ select public.admin_recent_decisions('photos') $q$, 'not_authorized');

  -- members cannot use any of it
  perform t.login(t.id('omar_u'));
  perform t.throws(format($q$ select public.admin_member_overview(%L) $q$, t.id('zara')), 'not_authorized');
  perform t.throws(format($q$ select public.admin_delete_photo(%L) $q$, v_ph1), 'not_authorized');
  perform t.throws($q$ select public.admin_photo_library() $q$, 'not_authorized');

  -- ---------------------------------------------------------------- block login (super admin only)
  perform t.out();
  insert into auth.sessions (user_id) values (t.id('zara_u'));
  insert into auth.refresh_tokens (user_id) values (t.id('zara_u')::text);
  perform t.login(t.id('checker'));
  perform t.throws(format($q$ select public.admin_set_login_blocked(%L, true) $q$, t.id('zara_u')), 'not_authorized');
  perform t.login(t.id('boss'));
  perform t.throws(format($q$ select public.admin_set_login_blocked(%L, true) $q$, t.id('boss')), 'invalid_input');
  perform t.throws(format($q$ select public.admin_set_login_blocked(%L, true) $q$, t.id('checker')), 'invalid_input');
  perform public.admin_set_login_blocked(t.id('zara_u'), true, 'Fake account reports');
  perform t.out();
  if (select banned_until from auth.users where id = t.id('zara_u')) < now() + interval '50 years'
     or exists (select 1 from auth.sessions where user_id = t.id('zara_u'))
     or exists (select 1 from auth.refresh_tokens where user_id = t.id('zara_u')::text)
     or not (select is_banned from public.app_users where id = t.id('zara_u')) then
    raise exception 'block did not apply';
  end if;
  perform t.login(t.id('boss'));
  if not (public.admin_member_overview(t.id('zara')) -> 'account' ->> 'blocked')::boolean then raise exception 'blocked flag missing'; end if;
  perform public.admin_set_login_blocked(t.id('zara_u'), false);
  perform t.out();
  if (select banned_until from auth.users where id = t.id('zara_u')) is not null then raise exception 'unblock failed'; end if;

  -- ---------------------------------------------------------------- move bureau (super admin only)
  perform t.login(t.id('checker'));
  perform t.throws(format($q$ select public.admin_move_profile_bureau(%L, (select id from public.bureaus where is_platform)) $q$, t.id('zara')), 'not_authorized');
  perform t.login(t.id('boss'));
  perform t.throws(format($q$ select public.admin_move_profile_bureau(%L, (select id from public.bureaus where is_platform limit 1)) $q$, t.id('zara')), 'invalid_input');
  perform t.out();
  insert into public.bureaus (code, name, city, status) values ('TSTB2', 'Second Bureau', 'Multan', 'active');
  insert into public.profiles (owner_user_id, first_name, gender, date_of_birth, source, bureau_id)
  values (null, 'Bilal', 'male', '1994-01-01', 'bureau_offline', (select id from public.bureaus where is_platform limit 1))
  returning id into v_b;
  perform t.login(t.id('boss'));
  perform public.admin_move_profile_bureau(v_b,
                                           (select id from public.bureaus where code = 'TSTB2'), 'Family asked');
  if (select b.code from public.profiles p join public.bureaus b on b.id = p.bureau_id where p.id = v_b) <> 'TSTB2' then
    raise exception 'move failed';
  end if;
  if not exists (select 1 from public.audit_log where action = 'profile_moved' and details ->> 'to' = 'Second Bureau') then
    raise exception 'move not logged';
  end if;
  perform t.throws(format($q$ select public.admin_move_profile_bureau(%L, null) $q$, v_b), 'not_found');

  -- ---------------------------------------------------------------- delete forever (super admin only)
  perform t.throws(format($q$ select public.admin_delete_profile_forever(%L) $q$, t.id('zara')), 'invalid_state');
  perform public.admin_set_profile_status(t.id('zara'), 'deleted', 'Asked to be removed');
  perform t.login(t.id('checker'));
  perform t.throws(format($q$ select public.admin_delete_profile_forever(%L) $q$, t.id('zara')), 'not_authorized');
  perform t.login(t.id('boss'));
  r := public.admin_delete_profile_forever(t.id('zara'), 'Family request');
  if jsonb_array_length(r -> 'photos') <> 2 or jsonb_array_length(r -> 'docs') <> 3 then raise exception 'paths wrong: %', r; end if;
  perform t.out();
  if exists (select 1 from public.profiles where id = t.id('zara')) then raise exception 'profile not deleted'; end if;
  if not exists (select 1 from public.audit_log where action = 'profile_deleted_forever' and entity_id = t.id('zara')::text
                  and details -> 'profile' ->> 'first_name' = 'Zara' and not (details -> 'private' ? 'cnic_hash')) then
    raise exception 'deleted profile copy not kept';
  end if;

  -- a profile with payments is never deleted for good
  insert into public.payments (profile_id, submitted_by, plan_id, amount_pkr, method, transaction_ref, status)
  values (t.id('omar'), t.id('omar_u'), (select id from public.plans where not is_addon and price_pkr > 0 limit 1), 1000, 'easypaisa', 'TX1', 'pending');
  update public.profiles set status = 'deleted' where id = t.id('omar');
  perform t.login(t.id('boss'));
  perform t.throws(format($q$ select public.admin_delete_profile_forever(%L) $q$, t.id('omar')), 'has_payments');
  perform t.out();
end $$;

rollback;
\echo 'admin phase 1: OK'
