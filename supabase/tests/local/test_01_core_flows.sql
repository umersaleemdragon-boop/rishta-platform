-- ============================================================================
-- End-to-end tests of the database rules, run as real "authenticated" users
-- (RLS active). Everything runs in one transaction and is rolled back.
-- ============================================================================
\set ON_ERROR_STOP 1
begin;

create schema test;
grant usage on schema test to anon, authenticated;
create table test.ids (name text primary key, id uuid not null);
grant all on test.ids to anon, authenticated;

create function test.id(p text) returns uuid language sql stable as $$ select id from test.ids where name = p $$;
create function test.save(p text, v uuid) returns uuid language sql as $$
  insert into test.ids values (p, v) on conflict (name) do update set id = excluded.id returning id $$;
create function test.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function test.as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
end $$;
create function test.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
-- Runs p_sql and asserts it fails with an error containing p_expected.
create function test.throws(p_sql text, p_expected text) returns void language plpgsql as $$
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
grant execute on all functions in schema test to anon, authenticated;

-- ------------------------------------------------------------------ setup ----
insert into auth.users (id, phone, phone_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', '920000000001', now(), '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', '920000000002', now(), '{"full_name":"Verifier"}'),
  ('00000000-0000-0000-0000-0000000000a3', '920000000003', now(), '{"full_name":"Matchmaker"}'),
  ('00000000-0000-0000-0000-0000000000a4', '920000000004', now(), '{"full_name":"Accountant"}'),
  ('00000000-0000-0000-0000-0000000000b1', '920000000011', now(), '{"full_name":"Ali"}'),
  ('00000000-0000-0000-0000-0000000000b2', '920000000012', now(), '{"full_name":"Sara"}'),
  ('00000000-0000-0000-0000-0000000000b3', '920000000013', now(), '{"full_name":"Sara Mother"}'),
  ('00000000-0000-0000-0000-0000000000b4', '920000000014', now(), '{"full_name":"Hina"}'),
  ('00000000-0000-0000-0000-0000000000b5', '920000000015', now(), '{"full_name":"Kamran"}'),
  ('00000000-0000-0000-0000-0000000000b9', '920000000019', null,  '{"full_name":"Stranger"}');
insert into public.staff_members (user_id, role, display_name) values
  ('00000000-0000-0000-0000-0000000000a1', 'super_admin', 'Admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'verifier',    'Verifier'),
  ('00000000-0000-0000-0000-0000000000a3', 'matchmaker',  'Matchmaker'),
  ('00000000-0000-0000-0000-0000000000a4', 'accountant',  'Accountant');
select test.save('admin',  '00000000-0000-0000-0000-0000000000a1'), test.save('verifier', '00000000-0000-0000-0000-0000000000a2'),
       test.save('mm',     '00000000-0000-0000-0000-0000000000a3'), test.save('acct',     '00000000-0000-0000-0000-0000000000a4'),
       test.save('u_ali',  '00000000-0000-0000-0000-0000000000b1'), test.save('u_sara',   '00000000-0000-0000-0000-0000000000b2'),
       test.save('u_mom',  '00000000-0000-0000-0000-0000000000b3'), test.save('u_hina',   '00000000-0000-0000-0000-0000000000b4'),
       test.save('u_kamran','00000000-0000-0000-0000-0000000000b5'), test.save('u_stranger','00000000-0000-0000-0000-0000000000b9');

insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000e1', 'family@example.com', '{}');
do $$ begin
  assert (select count(*) from public.app_users where id = test.id('u_ali')) = 1, 'auth trigger creates app_users row';
  assert (select email from public.app_users where id = '00000000-0000-0000-0000-0000000000e1') = 'family@example.com', 'email sign-up stored';
  update auth.users set email = 'new@example.com' where id = '00000000-0000-0000-0000-0000000000e1';
  assert (select email from public.app_users where id = '00000000-0000-0000-0000-0000000000e1') = 'new@example.com', 'email change mirrored';
  perform test.login('00000000-0000-0000-0000-0000000000e1');
  perform test.throws($q$ update public.app_users set email = 'x@y.z' where id = auth.uid() $q$, 'permission denied');
  perform test.logout();
end $$;

-- ===================================================== 1. profile creation ===
do $$
declare v_id uuid; v public.profiles;
begin
  perform test.login(test.id('u_ali'));
  insert into public.profiles (owner_user_id, first_name, gender, date_of_birth, status, verification_level, is_featured)
  values (auth.uid(), 'Ali', 'male', '1994-04-10', 'active', 'bureau', true)
  returning id into v_id;
  perform test.save('ali', v_id);
  select * into v from public.profiles where id = v_id;
  assert v.status = 'draft', 'users cannot self-activate';
  assert v.verification_level = 'none', 'users cannot self-verify';
  assert not v.is_featured, 'users cannot self-feature';
  assert v.listing_consent, 'self-registered = consent';
  assert v.public_code like 'ZJ-%', 'public code generated';
  assert exists (select 1 from public.profile_private where profile_id = v_id), 'private row auto-created';
  assert exists (select 1 from public.partner_preferences where profile_id = v_id), 'prefs row auto-created';

  perform test.throws($q$ update public.profiles set status = 'pending_review' where id = test.id('ali') $q$, 'profile_incomplete');
  update public.profiles set city = 'lahore', education_level = 'masters', height_cm = 175, sect = 'sunni',
         caste = 'arain', socioeconomic_class = 'upper_middle', religiosity = 'practising', mother_tongue = 'punjabi'
   where id = v_id;
  update public.profiles set status = 'pending_review' where id = v_id;
  perform test.throws($q$ update public.profiles set is_featured = true where id = test.id('ali') $q$, 'field_locked');
  perform test.throws($q$ update public.profiles set status = 'active' where id = test.id('ali') $q$, 'invalid_status_change');
  perform test.throws($q$ insert into public.profiles (owner_user_id, first_name, gender, date_of_birth)
                         values (auth.uid(), 'Kid', 'male', current_date - interval '15 years') $q$, 'must_be_18_or_older');
  perform test.throws($q$ insert into public.profiles (owner_user_id, first_name, gender, date_of_birth)
                         values (test.id('u_sara'), 'Fake', 'female', '1990-01-01') $q$, 'not_authorized');
  perform test.throws($q$ update public.profiles set about = 'Call me on 0301 1234567' where id = test.id('ali') $q$, 'contact_info_in_profile');
  perform test.throws($q$ update public.partner_preferences set notes = 'email ali@example.com' where profile_id = test.id('ali') $q$, 'contact_info_in_profile');
  update public.profiles set about = 'Software engineer, 2 brothers, living in DHA phase 5.' where id = v_id;
  update public.profile_private set contact_phone = '03011234567', whatsapp_number = '03011234567' where profile_id = v_id;
  update public.partner_preferences set age_min = 22, age_max = 30, sects = '{sunni}', cities = '{lahore}' where profile_id = v_id;
  perform test.logout();
end $$;

-- Sara (profile managed by her mother's guardian login later), Hina, Kamran
do $$
declare v_id uuid;
begin
  perform test.login(test.id('u_sara'));
  insert into public.profiles (owner_user_id, managed_by, first_name, gender, date_of_birth, city, education_level, height_cm,
                               sect, caste, socioeconomic_class, religiosity, mother_tongue)
  values (auth.uid(), 'self', 'Sara', 'female', '1998-02-01', 'lahore', 'masters', 162, 'sunni', 'arain', 'upper_middle', 'practising', 'punjabi')
  returning id into v_id;
  perform test.save('sara', v_id);
  update public.profiles set status = 'pending_review' where id = v_id;
  update public.profile_private set contact_phone = '03027654321', whatsapp_number = '03027654321' where profile_id = v_id;
  update public.partner_preferences set age_min = 26, age_max = 34, sects = '{sunni}', sect_is_must = true where profile_id = v_id;
  -- guardian (wali) linking only via invite code
  perform test.throws(format('insert into public.profile_guardians (profile_id, user_id, relation) values (%L, %L, %L)',
                             v_id, test.id('u_stranger'), 'other'), 'row-level security');
  perform test.save('invite_' || (public.create_guardian_invite(v_id, 'mother') ->> 'code'), v_id);
  perform test.throws($q$ select public.redeem_guardian_invite((select substr(name, 8) from test.ids where name like 'invite_%')) $q$, 'invalid_invite');
  perform test.login(test.id('u_stranger'));
  perform test.throws(format('select public.create_guardian_invite(%L, %L)', v_id, 'other'), 'not_authorized');
  assert public.redeem_guardian_invite('WRONGCODE') is null, 'wrong guardian code returns nothing';
  perform test.login(test.id('u_mom'));
  assert public.redeem_guardian_invite(lower((select substr(name, 8) from test.ids where name like 'invite_%'))) = v_id, 'mother redeems';
  assert (select relation from public.list_my_guarded_profiles()) = 'mother', 'guardian sees ward';
  perform test.login(test.id('u_stranger'));
  assert public.redeem_guardian_invite((select substr(name, 8) from test.ids where name like 'invite_%')) is null, 'used code returns nothing';
  perform test.login(test.id('u_sara'));

  perform test.login(test.id('u_hina'));
  insert into public.profiles (owner_user_id, first_name, gender, date_of_birth, city, education_level, height_cm, sect)
  values (auth.uid(), 'Hina', 'female', '1996-06-06', 'karachi', 'bachelors', 158, 'sunni') returning id into v_id;
  perform test.save('hina', v_id);
  update public.profiles set status = 'pending_review' where id = v_id;

  perform test.login(test.id('u_kamran'));
  insert into public.profiles (owner_user_id, first_name, gender, date_of_birth, city, education_level, height_cm, sect)
  values (auth.uid(), 'Kamran', 'male', '1990-06-06', 'karachi', 'bachelors', 170, 'shia') returning id into v_id;
  perform test.save('kamran', v_id);
  update public.profiles set status = 'pending_review' where id = v_id;
  perform test.logout();
end $$;

-- ======================================================== 2. privacy (RLS) ===
do $$ begin
  perform test.login(test.id('u_sara'));
  assert (select count(*) from public.profiles where id = test.id('ali')) = 0, 'cannot read other profiles directly';
  assert (select count(*) from public.profile_private where profile_id = test.id('ali')) = 0, 'cannot read others private data';
  assert (select count(*) from public.profiles) = 1, 'sees only own profile';
  perform test.login(test.id('u_mom'));
  assert (select count(*) from public.profiles where id = test.id('sara')) = 1, 'guardian can read ward profile';
  update public.profiles set about = 'x' where id = test.id('sara');   -- silently matches 0 rows (RLS)
  assert (select about from public.profiles where id = test.id('sara')) is null, 'guardian cannot edit';
  perform test.as_anon();
  perform test.throws($q$ select * from public.profiles $q$, 'permission denied');
  assert (select count(*) from public.plans) = 5, 'anon can read plans';
  perform test.throws($q$ select public.search_profiles(test.id('ali')) $q$, 'permission denied');
  perform test.logout();
end $$;

-- ================================================ 3. staff approval flow ===
do $$ begin
  perform test.login(test.id('u_ali'));
  perform test.throws($q$ select public.admin_review_profile(test.id('ali'), true) $q$, 'not_authorized');
  perform test.login(test.id('acct'));
  perform test.throws($q$ select public.admin_review_profile(test.id('ali'), true) $q$, 'not_authorized');
  perform test.login(test.id('verifier'));
  perform public.admin_review_profile(test.id('ali'), true);
  perform public.admin_review_profile(test.id('sara'), true);
  perform public.admin_review_profile(test.id('hina'), true);
  perform public.admin_review_profile(test.id('kamran'), false, 'Please add your education details');
  assert (select status from public.profiles where id = test.id('ali')) = 'active', 'approved';
  assert (select verification_level from public.profiles where id = test.id('ali')) = 'phone', 'phone verified badge';
  assert (select status from public.profiles where id = test.id('kamran')) = 'draft', 'sent back';
  assert (select count(*) from public.audit_log) = 0, 'verifier cannot read audit log';
  perform test.logout();
  assert (select count(*) from public.audit_log where action = 'profile_approved') = 3, 'audited';
end $$;

-- ================================================== 4. search + plan gating ===
do $$
declare r record; n int;
begin
  perform test.login(test.id('u_ali'));
  select * into r from public.search_profiles(test.id('ali')) where profile_id = test.id('sara');
  assert r.profile_id is not null, 'free user sees Sara in previews';
  assert not r.is_limited_preview and r.first_name = 'Sara', 'free tier sees full profile text';
  assert r.match_score between 1 and 100, 'score computed';
  assert not exists (select 1 from public.search_profiles(test.id('ali')) where profile_id = test.id('kamran')), 'no same gender / non-active';
  assert (public.get_profile_detail(test.id('ali'), test.id('sara')) ->> 'first_name') = 'Sara', 'free sees detail';
  perform test.throws($q$ select public.get_photo_paths(test.id('sara'), test.id('ali')) $q$, 'upgrade_required');
  perform test.throws($q$ select public.send_interest(test.id('ali'), test.id('sara')) $q$, 'upgrade_required');
  perform test.throws($q$ select public.search_profiles(test.id('sara')) $q$, 'not_authorized');

  -- Hina's sect preference is not a "must", Sara's is: Kamran (shia) would be excluded for Sara
  perform test.login(test.id('acct'));
  perform public.admin_record_payment(test.id('ali'), 'standard', 'cash', 10000, null, 'paid at office');
  perform test.login(test.id('u_ali'));
  select * into r from public.search_profiles(test.id('ali')) where profile_id = test.id('sara');
  assert not r.is_limited_preview and r.first_name = 'Sara', 'standard sees full card';
  assert (public.my_entitlements(test.id('ali')) ->> 'tier') = 'standard', 'entitlement = standard';
  assert (public.get_profile_detail(test.id('ali'), test.id('sara')) ->> 'first_name') = 'Sara', 'basic sees detail';
  assert (public.get_profile_detail(test.id('ali'), test.id('sara')) ? 'last_name') = false, 'no last name in detail';
  perform test.logout();
end $$;

-- ============================================================ 5. interests ===
do $$
declare v_int uuid; v_conv uuid;
begin
  perform test.login(test.id('u_sara'));
  perform test.throws($q$ select public.send_interest(test.id('sara'), test.id('ali')) $q$, 'upgrade_required');

  perform test.login(test.id('u_ali'));
  perform test.throws($q$ select public.send_interest(test.id('ali'), test.id('sara'), 'call me 0300 1234567') $q$, 'contact_info_not_allowed');
  perform test.throws($q$ select public.send_interest(test.id('ali'), test.id('sara'), 'mail ali@example.com') $q$, 'contact_info_not_allowed');
  perform test.throws($q$ select public.send_interest(test.id('ali'), test.id('kamran')) $q$, 'not_found');
  v_int := public.send_interest(test.id('ali'), test.id('sara'), 'Assalam o Alaikum, our families may be a good match.');
  perform test.save('int_ali_sara', v_int);
  perform test.throws($q$ select public.send_interest(test.id('ali'), test.id('sara')) $q$, 'interest_already_exists');
  perform test.throws($q$ insert into public.interests (sender_profile_id, receiver_profile_id) values (test.id('ali'), test.id('hina')) $q$, 'permission denied');

  -- Sara is FREE but may view Ali (he contacted her) and accept.
  perform test.login(test.id('u_sara'));
  assert (public.get_profile_detail(test.id('sara'), test.id('ali')) ->> 'first_name') = 'Ali', 'free user can view whoever sent interest';
  assert exists (select 1 from public.notifications where type = 'interest_received'), 'Sara notified';
  assert exists (select 1 from public.list_interests(test.id('sara'), 'received')), 'received inbox';
  perform test.login(test.id('u_mom'));
  assert exists (select 1 from public.notifications where type = 'interest_received'), 'guardian notified too';
  perform test.throws(format('select public.respond_interest(%L, true)', v_int), 'not_authorized');
  perform test.login(test.id('u_sara'));
  v_conv := public.respond_interest(v_int, true);
  perform test.save('conv', v_conv);
  assert v_conv is not null, 'conversation created';
  perform test.login(test.id('u_ali'));
  assert exists (select 1 from public.notifications where type = 'interest_accepted'), 'Ali notified of acceptance';
  assert not exists (select 1 from public.notifications where user_id is distinct from auth.uid()), 'Ali sees only his own notifications';
  perform test.logout();
end $$;

-- ================================================================= 6. chat ===
do $$ begin
  perform test.login(test.id('u_sara'));   -- free, but Ali is paid -> chat allowed
  perform public.send_message(test.id('conv'), test.id('sara'), 'Walaikum Assalam! Tell me about your family.');
  perform test.throws($q$ select public.send_message(test.id('conv'), test.id('sara'), 'my number 0 3 0 0 - 1 2 3 4 5 6 7') $q$, 'contact_info_not_allowed');
  perform test.throws($q$ select public.send_message(test.id('conv'), test.id('sara'), 'add me on whatsapp') $q$, 'contact_info_not_allowed');
  perform test.throws($q$ select public.send_message(test.id('conv'), test.id('sara'), 'number: ۰۳۰۰۱۲۳۴۵۶۷') $q$, 'contact_info_not_allowed');
  perform test.throws($q$ select public.send_message(test.id('conv'), test.id('ali'), 'spoof') $q$, 'not_authorized');

  perform test.login(test.id('u_ali'));
  perform public.send_message(test.id('conv'), test.id('ali'), 'We are a family of five from Lahore.');
  assert (select count(*) from public.messages where conversation_id = test.id('conv')) = 3, 'participants read chat (incl. system msg)';
  assert (select unread_count from public.list_conversations(test.id('ali'))) = 0, 'own messages not unread';

  perform test.login(test.id('u_mom'));
  assert (select count(*) from public.messages where conversation_id = test.id('conv')) = 3, 'guardian can read chat';
  perform test.throws($q$ select public.send_message(test.id('conv'), test.id('sara'), 'hello from mother') $q$, 'not_authorized');

  perform test.login(test.id('u_stranger'));
  assert (select count(*) from public.messages) = 0, 'stranger sees no messages';
  assert (select count(*) from public.conversations) = 0, 'stranger sees no conversations';
  perform test.login(test.id('verifier'));
  assert (select count(*) from public.messages) = 0, 'non-admin staff cannot read private chats';
  perform test.login(test.id('admin'));
  assert (select count(*) from public.messages) = 3, 'super admin can review chats (for reports)';
  perform test.logout();
end $$;

-- ======================================================== 7. photo privacy ===
do $$
declare v_req uuid; v_photo uuid;
begin
  perform test.login(test.id('u_sara'));
  insert into storage.objects (bucket_id, name) values ('profile-photos', test.id('sara') || '/p1.jpg');
  insert into public.profile_photos (profile_id, storage_path, status) values (test.id('sara'), test.id('sara') || '/p1.jpg', 'approved')
  returning id into v_photo;
  assert (select status from public.profile_photos where id = v_photo) = 'pending', 'user cannot self-approve photo';
  perform test.throws($q$ insert into storage.objects (bucket_id, name) values ('profile-photos', test.id('ali') || '/hack.jpg') $q$, 'row-level security');

  perform test.login(test.id('u_ali'));
  assert (select count(*) from public.profile_photos where profile_id = test.id('sara')) = 0, 'photo rows hidden';
  assert (select count(*) from storage.objects where bucket_id = 'profile-photos') = 0, 'photo files hidden';
  assert (select count(*) from public.get_photo_paths(test.id('sara'), test.id('ali'))) = 0, 'no access -> no real photos';
  v_req := public.request_photo_access(test.id('conv'), test.id('ali'));
  perform test.throws($q$ select public.request_photo_access(test.id('conv'), test.id('ali')) $q$, 'already_requested');
  perform test.throws(format('select public.respond_photo_request(%L, true)', v_req), 'not_authorized');

  perform test.login(test.id('verifier'));
  perform public.admin_review_photo(v_photo, true);

  perform test.login(test.id('u_sara'));
  perform public.respond_photo_request(v_req, true);
  perform test.login(test.id('u_ali'));
  assert (select count(*) from public.get_photo_paths(test.id('sara'), test.id('ali'))) = 1, 'approved -> can see photo';
  assert (select i_can_see_their_photos from public.list_conversations(test.id('ali'))), 'inbox shows access';

  perform test.login(test.id('u_sara'));
  perform public.revoke_photo_access(test.id('sara'), test.id('ali'));
  perform test.login(test.id('u_ali'));
  assert (select count(*) from public.get_photo_paths(test.id('sara'), test.id('ali'))) = 0, 'revoked -> real photo hidden';
  -- a display picture is visible to paid members without asking, nothing else
  perform test.login(test.id('u_sara'));
  update public.profile_photos set is_display = true where id = v_photo;
  perform test.login(test.id('u_ali'));
  assert (select count(*) from public.get_photo_paths(test.id('sara'), test.id('ali'))) = 1, 'paid sees display picture';
  perform test.login(test.id('u_sara'));
  update public.profile_photos set is_display = false where id = v_photo;
  -- Sara re-shares voluntarily
  perform test.login(test.id('u_sara'));
  perform public.share_photos(test.id('conv'), test.id('sara'));
  perform test.login(test.id('u_ali'));
  assert (select count(*) from public.get_photo_paths(test.id('sara'), test.id('ali'))) = 1, 're-shared';
  perform test.logout();
end $$;

-- ==================================================== 8. payments flow ===

-- receipts must exist in storage before a payment is submitted
insert into storage.buckets (id, name) values ('payment-receipts', 'payment-receipts') on conflict do nothing;
insert into storage.objects (bucket_id, name)
select 'payment-receipts', test.id(p) || f from (values ('ali', '/receipt1.jpg'), ('ali', '/receipt2.jpg'), ('ali', '/receipt3.jpg'),
  ('hina', '/r.jpg'), ('hina', '/r2.jpg'), ('sara', '/bv.jpg'), ('sara', '/b.jpg')) v(p, f);

do $$
declare v_pay uuid; v_pay2 uuid;
begin
  perform test.login(test.id('u_sara'));
  perform test.throws($q$ select public.request_contact(test.id('conv'), test.id('sara')) $q$, 'upgrade_required');
  perform test.login(test.id('u_ali'));
  perform test.throws($q$ insert into public.payments (profile_id, plan_id, amount_pkr, method, transaction_ref)
                         values (test.id('ali'), 'premium', 1, 'jazzcash', 'X') $q$, 'permission denied');
  perform test.throws($q$ select public.submit_payment(test.id('ali'), 'premium', 'jazzcash', 'TID-1', test.id('sara') || '/r.jpg') $q$, 'invalid_input');
  v_pay := public.submit_payment(test.id('ali'), 'premium', 'jazzcash', '0123 4567 89', test.id('ali') || '/receipt1.jpg', repeat('ab', 32));
  assert (select amount_pkr from public.payments where id = v_pay) = 100000, 'amount comes from plan, not user';
  perform test.throws($q$ select public.submit_payment(test.id('ali'), 'premium', 'jazzcash', '0123456789', test.id('ali') || '/receipt2.jpg') $q$, 'duplicate_transaction');
  perform test.throws($q$ select public.submit_payment(test.id('ali'), 'premium', 'easypaisa', 'OTHER-1', test.id('ali') || '/receipt3.jpg', repeat('ab', 32)) $q$, 'duplicate_transaction');

  perform test.login(test.id('verifier'));
  perform test.throws(format('select public.approve_payment(%L)', v_pay), 'not_authorized');
  assert (select count(*) from public.payments) = 0, 'verifier cannot see payments';
  perform test.login(test.id('acct'));
  assert (select count(*) from public.payments where status = 'pending') = 1, 'accountant sees pending payment';
  perform public.approve_payment(v_pay);
  perform test.throws(format('select public.approve_payment(%L)', v_pay), 'invalid_state');
  assert (public.admin_dashboard_stats() ->> 'revenue_this_month_pkr')::int = 110000, 'revenue = 10000 cash + 100000';

  perform test.login(test.id('u_ali'));
  assert (public.my_entitlements(test.id('ali')) ->> 'tier') = 'premium', 'now premium';
  assert exists (select 1 from public.notifications where type = 'payment_approved'), 'payment notification';

  -- rejected receipts can be resubmitted with the same TID
  perform test.login(test.id('u_hina'));
  v_pay2 := public.submit_payment(test.id('hina'), 'standard', 'easypaisa', 'EP-999', test.id('hina') || '/r.jpg');
  perform test.login(test.id('acct'));
  perform public.reject_payment(v_pay2, 'Amount not received');
  perform test.login(test.id('u_hina'));
  perform public.submit_payment(test.id('hina'), 'standard', 'easypaisa', 'EP-999', test.id('hina') || '/r2.jpg');
  perform test.logout();
end $$;

-- ================================================== 9. contact sharing ===
do $$
declare v_req uuid; v jsonb;
begin
  perform test.login(test.id('u_ali'));
  perform test.throws($q$ select public.get_contact_details(test.id('ali'), test.id('sara')) $q$, 'contact_not_shared');
  v_req := public.request_contact(test.id('conv'), test.id('ali'));
  perform test.login(test.id('u_sara'));
  perform public.respond_contact_request(v_req, true);
  perform test.login(test.id('u_ali'));
  v := public.get_contact_details(test.id('ali'), test.id('sara'));
  assert v ->> 'whatsapp' = '03027654321', 'premium + approved -> contact revealed';
  perform test.login(test.id('u_sara'));   -- Sara is free: cannot unlock Ali's number
  perform test.throws($q$ select public.get_contact_details(test.id('sara'), test.id('ali')) $q$, 'upgrade_required');
  perform test.logout();
  assert exists (select 1 from public.audit_log where action = 'contact_revealed'), 'contact reveal audited';
end $$;

-- ============================================== 10. meetings + rishta ===
do $$
declare v_m uuid;
begin
  perform test.login(test.id('u_ali'));
  perform test.throws($q$ select public.propose_meeting(test.id('conv'), test.id('ali'), 'video_call', now() - interval '1 day') $q$, 'invalid_input');
  v_m := public.propose_meeting(test.id('conv'), test.id('ali'), 'in_person_family', now() + interval '3 days', 'Family restaurant, Gulberg', null, 'Both families');
  perform test.throws(format('select public.respond_meeting(%L, test.id(''ali''), true)', v_m), 'invalid_state');
  perform test.login(test.id('u_sara'));
  perform public.respond_meeting(v_m, test.id('sara'), true);
  assert (select status from public.meetings where id = v_m) = 'scheduled', 'scheduled';
  perform public.complete_meeting(v_m, test.id('sara'), 'Went well');

  assert public.confirm_rishta(test.id('conv'), test.id('sara')) = 'meeting_planned', 'one side only -> pending';
  perform test.login(test.id('u_ali'));
  assert public.confirm_rishta(test.id('conv'), test.id('ali')) = 'rishta_confirmed', 'both sides -> confirmed';
  assert (select status from public.profiles where id = test.id('ali')) = 'matched', 'Ali hidden from search';
  perform public.update_connection_stage(test.id('conv'), test.id('ali'), 'engaged');
  perform test.throws($q$ select public.update_connection_stage(test.id('conv'), test.id('ali'), 'chatting') $q$, 'invalid_state');
  perform test.logout();
end $$;

-- ===================================================== 11. block + report ===
do $$
declare v_int uuid; v_conv uuid;
begin
  -- Kamran fixes his profile and gets approved + Basic
  perform test.login(test.id('u_kamran'));
  update public.profiles set education_level = 'masters', status = 'pending_review' where id = test.id('kamran');
  perform test.login(test.id('verifier'));
  perform public.admin_review_profile(test.id('kamran'), true);
  perform test.login(test.id('acct'));
  perform public.admin_grant_subscription(test.id('kamran'), 'standard', 30, 'launch offer');

  perform test.login(test.id('u_kamran'));
  -- Sara's sect is a MUST (sunni) and Kamran is shia -> excluded both ways
  assert not exists (select 1 from public.search_profiles(test.id('kamran')) where profile_id = test.id('sara')), 'sect dealbreaker';
  v_int := public.send_interest(test.id('kamran'), test.id('hina'));
  perform test.login(test.id('u_hina'));
  v_conv := public.respond_interest(v_int, true);
  perform test.save('conv_kh', v_conv);
  -- Hina has no paid plan (her payment is still pending): she can chat back but not request photos
  perform public.send_message(v_conv, test.id('hina'), 'Hello');
  perform test.throws($q$ select public.request_photo_access(test.id('conv_kh'), test.id('hina')) $q$, 'upgrade_required');
  perform test.logout();
end $$;

do $$
declare v_conv uuid := test.id('conv_kh'); v_rep uuid;
begin
  perform test.login(test.id('u_kamran'));
  perform public.share_photos(v_conv, test.id('kamran'));
  perform test.login(test.id('u_hina'));
  perform public.block_profile(test.id('hina'), test.id('kamran'));
  v_rep := public.report_profile(test.id('hina'), test.id('kamran'), 'harassment', 'Rude messages', v_conv);
  assert (select closed_at from public.conversations where id = v_conv) is not null, 'block closes chat';
  assert not exists (select 1 from public.photo_access where status = 'approved' and viewer_profile_id = test.id('hina')), 'block revokes photo access';
  perform test.login(test.id('u_kamran'));
  perform test.throws(format('select public.send_message(%L, test.id(''kamran''), ''hello?'')', v_conv), 'conversation_closed');
  perform test.throws($q$ select public.get_profile_detail(test.id('kamran'), test.id('hina')) $q$, 'not_found');
  perform test.throws($q$ select public.send_interest(test.id('kamran'), test.id('hina')) $q$, 'not_found');
  perform test.login(test.id('verifier'));
  perform public.admin_resolve_report(v_rep, 'actioned', 'Warned user', true);
  assert (select status from public.profiles where id = test.id('kamran')) = 'suspended', 'suspended after report';
  perform test.logout();
end $$;

-- ==================================================== 12. CNIC verification ===
do $$
declare v_r1 uuid; v_r2 uuid;
begin
  perform test.login(test.id('u_sara'));
  v_r1 := public.submit_verification(test.id('sara'), test.id('sara') || '/f.jpg', test.id('sara') || '/b.jpg', test.id('sara') || '/s.jpg');
  perform test.throws($q$ select public.submit_verification(test.id('sara'), test.id('sara') || '/f.jpg', test.id('sara') || '/b.jpg', test.id('sara') || '/s.jpg') $q$, 'already_requested');
  insert into storage.objects (bucket_id, name) values ('verification-docs', test.id('sara') || '/f.jpg');
  assert (select count(*) from storage.objects where bucket_id = 'verification-docs') = 0, 'user cannot read CNIC images back';
  perform test.throws($q$ update public.profile_private set cnic_hash = 'x' where profile_id = test.id('sara') $q$, 'field_locked');
  perform test.login(test.id('u_hina'));
  v_r2 := public.submit_verification(test.id('hina'), test.id('hina') || '/f.jpg', test.id('hina') || '/b.jpg', test.id('hina') || '/s.jpg');

  perform test.login(test.id('verifier'));
  assert (select count(*) from storage.objects where bucket_id = 'verification-docs') = 1, 'verifier reads CNIC images';
  perform test.throws(format('select public.admin_review_verification(%L, true, %L)', v_r1, '35202-123'), 'invalid_input');
  perform public.admin_review_verification(v_r1, true, '35202-1234567-1');
  assert (select verification_level from public.profiles where id = test.id('sara')) = 'cnic', 'CNIC badge';
  assert (select cnic_hash from public.profile_private where profile_id = test.id('sara')) !~ '1234567', 'CNIC stored only as hash';
  perform test.throws(format('select public.admin_review_verification(%L, true, %L)', v_r2, '3520212345671'), 'cnic_already_registered');
  perform test.logout();
end $$;

-- ================================================ 13. WhatsApp bulk import ===
do $$
declare v jsonb; v_zainab uuid;
begin
  perform test.login(test.id('u_ali'));
  perform test.throws($q$ select public.admin_import_offline_profiles('[]') $q$, 'not_authorized');
  perform test.login(test.id('mm'));
  v := public.admin_import_offline_profiles($j$[
    {"legacy_ref": "WA-001", "first_name": "Zainab", "last_name": "Ahmad", "gender": "female", "age": "27",
     "height_feet": "5", "height_inches": "4", "city": "Lahore", "sect": "sunni", "caste": "arain",
     "education_level": "masters", "degree_title": "M.Phil", "socioeconomic_class": "upper_middle",
     "religiosity": "practising", "contact_phone": "03005555555", "pref_cities": "lahore, islamabad",
     "pref_age_min": "26", "pref_age_max": "35", "listing_consent": "no", "staff_notes": "Father prefers Lahore families"},
    {"legacy_ref": "WA-002", "first_name": "Bad Row", "gender": "unknown", "age": "30"},
    {"legacy_ref": "WA-001", "first_name": "Duplicate", "gender": "female", "age": "25"}
  ]$j$);
  assert (v -> 0 ->> 'ok')::boolean, 'valid row imported: ' || v::text;
  assert not (v -> 1 ->> 'ok')::boolean, 'bad gender rejected';
  assert not (v -> 2 ->> 'ok')::boolean, 'duplicate legacy_ref rejected';
  v_zainab := (v -> 0 ->> 'profile_id')::uuid;
  perform test.save('zainab', v_zainab);
  assert (select height_cm from public.profiles where id = v_zainab) = 163, '5ft4in = 163cm';
  assert (select cities from public.partner_preferences where profile_id = v_zainab) = '{lahore,islamabad}', 'pref cities parsed';
  assert exists (select 1 from public.profile_notes where profile_id = v_zainab), 'staff note saved';

  -- not listed until consent recorded
  perform test.login(test.id('u_kamran'));
  -- (Kamran is suspended; use matchmaker view via admin_top_matches instead)
  perform test.login(test.id('mm'));
  assert not exists (select 1 from public.admin_top_matches(test.id('ali')) where profile_id = v_zainab), 'no consent -> not matchable';
  perform public.admin_record_listing_consent(v_zainab, true, 'Father agreed on phone');
  perform test.logout();
end $$;

-- ============================ 14. offline client handled by the bureau ===
do $$
declare v_man uuid; v_int uuid; v_conv uuid; v jsonb;
begin
  -- a new paying male user finds Zainab
  insert into auth.users (id, phone, phone_confirmed_at) values ('00000000-0000-0000-0000-0000000000b6', '920000000016', now());
  perform test.login('00000000-0000-0000-0000-0000000000b6');
  insert into public.profiles (owner_user_id, first_name, gender, date_of_birth, city, education_level, height_cm, sect, caste)
  values (auth.uid(), 'Imran', 'male', '1993-01-01', 'lahore', 'masters', 180, 'sunni', 'arain') returning id into v_man;
  update public.profiles set status = 'pending_review' where id = v_man;
  perform test.login(test.id('verifier'));
  perform public.admin_review_profile(v_man, true);
  perform test.login(test.id('acct'));
  perform public.admin_record_payment(v_man, 'premium', 'bank_transfer', 8500, 'IBFT-77');

  perform test.login(test.id('mm'));
  assert exists (select 1 from public.admin_top_matches(v_man) where profile_id = test.id('zainab')), 'matchmaker sees Zainab for Imran';
  perform public.admin_suggest_match(v_man, test.id('zainab'), 'Similar family background, both from Lahore');

  perform test.login('00000000-0000-0000-0000-0000000000b6');
  assert not exists (select 1 from public.search_profiles(v_man) where profile_id = test.id('zainab')), 'bureau clients not in Matches';
  assert exists (select 1 from public.search_bureau_profiles(v_man) where profile_id = test.id('zainab') and is_platform), 'consented offline client in Bureau rishtas';
  assert exists (select 1 from public.bureau_suggestions where profile_id = v_man), 'suggestion visible';
  v_int := public.send_interest(v_man, test.id('zainab'));

  -- staff inbox gets it; matchmaker responds on Zainab's behalf after calling her family
  perform test.login(test.id('mm'));
  assert exists (select 1 from public.notifications where user_id is null and type = 'interest_received'), 'staff inbox';
  v_conv := public.respond_interest(v_int, true);
  perform public.send_message(v_conv, test.id('zainab'), 'The family has agreed to talk. (Bureau on behalf of Zainab)');
  perform test.login(test.id('verifier'));
  perform test.throws(format('select public.send_message(%L, test.id(''zainab''), ''x'')', v_conv), 'not_authorized');

  perform test.login(test.id('mm'));
  perform public.share_photos(v_conv, test.id('zainab'));
  perform test.save('imran', v_man);
  perform test.save('conv_iz', v_conv);
  -- staff act only for offline clients, never for app users
  perform test.throws($q$ select public.request_contact(test.id('conv_iz'), test.id('imran')) $q$, 'not_authorized');
  perform test.logout();
end $$;

do $$
declare v_man uuid := test.id('imran'); v_conv uuid := test.id('conv_iz'); v_req uuid; v jsonb;
begin
  perform test.login('00000000-0000-0000-0000-0000000000b6');
  assert (select count(*) from public.get_photo_paths(test.id('zainab'), v_man)) = 0, 'Zainab has no approved photos yet, but access is granted';
  v_req := public.request_contact(v_conv, v_man);
  perform test.login(test.id('mm'));
  perform public.respond_contact_request(v_req, true);
  perform test.login('00000000-0000-0000-0000-0000000000b6');
  v := public.get_contact_details(v_man, test.id('zainab'));
  assert (v ->> 'via_bureau')::boolean, 'offline client contact goes via bureau';
  assert v -> 'bureau' ? 'phone', 'bureau phone returned';
  perform test.logout();
end $$;

-- ============================================= 15. maintenance + stats ===
do $$
declare v jsonb;
begin
  update public.interests set created_at = now() - interval '31 days'
   where id = (select id from public.interests where status = 'pending' limit 1);
  update public.subscriptions set ends_at = now() + interval '3 days' where profile_id = test.id('kamran');
  v := public.run_daily_maintenance();
  assert (v ->> 'expiry_reminders')::int >= 1, 'expiry reminder sent: ' || v::text;
  v := public.run_daily_maintenance();
  assert (v ->> 'expiry_reminders')::int = 0, 'reminders not duplicated';

  perform test.login(test.id('u_ali'));
  perform test.throws($q$ select public.admin_dashboard_stats() $q$, 'not_authorized');
  perform test.throws($q$ select public.admin_reveal_contact(test.id('sara')) $q$, 'not_authorized');
  perform test.throws($q$ select public.run_daily_maintenance() $q$, 'not_authorized');
  assert (select count(*) from public.audit_log) = 0, 'users cannot read audit log';
  perform test.login(test.id('admin'));
  v := public.admin_dashboard_stats();
  assert (v ->> 'rishtas_confirmed_total')::int = 1, 'stats: ' || v::text;
  assert (public.admin_reveal_contact(test.id('sara')) ->> 'contact_phone') = '03027654321', 'staff can reveal contact';
  assert exists (select 1 from public.audit_log where action = 'contact_viewed_by_staff'), 'staff reveal is logged';
  assert (select count(*) from public.audit_log) > 10, 'audit trail recorded';
  perform test.logout();
end $$;

-- ===================================================== 16. match scoring ===
do $$
declare a public.profiles; ap public.partner_preferences; b public.profiles; bp public.partner_preferences;
begin
  select * into a from public.profiles where id = test.id('ali');
  select * into ap from public.partner_preferences where profile_id = a.id;
  select * into b from public.profiles where id = test.id('sara');
  select * into bp from public.partner_preferences where profile_id = b.id;
  assert private.match_score_one_way(a, ap, b) = 100, 'Sara fits all of Ali''s prefs: ' || private.match_score_one_way(a, ap, b);
  assert private.mutual_score(a, ap, b, bp) >= 90, 'high mutual score';
  b.sect := 'shia';
  assert private.passes_dealbreakers(ap, b), 'sect is a preference, not a must, for Ali';
  assert private.match_score_one_way(a, ap, b) = 85, 'sect mismatch costs 15 points';
  assert private.passes_dealbreakers(bp, a), 'Ali passes Sara dealbreakers';
  a.sect := 'shia';
  assert not private.passes_dealbreakers(bp, a), 'shia excluded by Sara''s must-sect';
end $$;

-- ========================================== 17. WhatsApp mobile number check ===
do $$
declare r jsonb; r2 jsonb; v_req uuid;
begin
  assert private.phone_digits('0300-1234567') = '923001234567', 'local format';
  assert private.phone_digits('+92 300 1234567') = '923001234567', 'intl format';
  assert private.phone_digits('00923001234567') = '923001234567', '00 format';

  perform test.login(test.id('admin'));
  update public.profiles set verification_level = 'none' where id = test.id('hina');
  update public.profile_private set contact_phone = '0321-5550000' where profile_id = test.id('hina');
  update public.app_settings set value = value || '{"whatsapp": ""}' where key = 'bureau_contact';

  perform test.login(test.id('u_hina'));
  perform test.throws(format('select public.start_phone_verification(%L)', test.id('hina')), 'bureau_whatsapp_missing');
  perform test.throws(format('select public.start_phone_verification(%L)', test.id('ali')), 'not_authorized');
  perform test.throws($q$ insert into public.phone_verifications (profile_id, phone_digits, code)
                          select id, '923215550000', '123456' from public.profiles limit 1 $q$, 'permission denied');

  perform test.login(test.id('admin'));
  update public.app_settings set value = value || '{"whatsapp": "0300 9998887"}' where key = 'bureau_contact';

  perform test.login(test.id('u_hina'));
  r := public.start_phone_verification(test.id('hina'));
  assert r ->> 'status' = 'pending' and r ->> 'code' ~ '^[0-9]{6}$', 'code issued: ' || r::text;
  assert r ->> 'whatsapp' = '923009998887' and r ->> 'phone' = '923215550000', 'numbers: ' || r::text;
  r2 := public.start_phone_verification(test.id('hina'));
  assert r2 ->> 'code' = r ->> 'code', 'same pending code reused';
  assert (select count(*) from public.phone_verifications where profile_id = test.id('hina')) = 1, 'member sees own request';
  select id into v_req from public.phone_verifications where profile_id = test.id('hina') and status = 'pending';
  perform test.throws(format('select public.admin_decide_phone_verification(%L, true)', v_req), 'not_authorized');

  perform test.login(test.id('u_ali'));
  assert (select count(*) from public.phone_verifications where profile_id = test.id('hina')) = 0, 'others cannot see the code';

  perform test.login(test.id('verifier'));
  perform public.admin_decide_phone_verification(v_req, true);
  assert (select verification_level from public.profiles where id = test.id('hina')) = 'phone', 'phone level granted';
  perform test.throws(format('select public.admin_decide_phone_verification(%L, true)', v_req), 'invalid_state');

  perform test.login(test.id('u_hina'));
  assert public.start_phone_verification(test.id('hina')) ->> 'status' = 'verified', 'already verified';
  update public.profile_private set contact_phone = '+92 321 5550000' where profile_id = test.id('hina');
  assert (select verification_level from public.profiles where id = test.id('hina')) = 'phone', 'same number, other format keeps badge';
  update public.profile_private set contact_phone = '03331112222' where profile_id = test.id('hina');
  assert (select verification_level from public.profiles where id = test.id('hina')) = 'none', 'new number removes badge';

  r := public.start_phone_verification(test.id('hina'));
  assert r ->> 'status' = 'pending' and r ->> 'phone' = '923331112222', 'new code for new number';
  select id into v_req from public.phone_verifications where profile_id = test.id('hina') and status = 'pending';
  perform test.login(test.id('verifier'));
  perform public.admin_decide_phone_verification(v_req, false, 'Code did not match');
  assert (select status from public.phone_verifications where id = v_req) = 'rejected', 'rejected';
  assert (select verification_level from public.profiles where id = test.id('hina')) = 'none', 'still unverified';
  perform test.login(test.id('admin'));
  assert exists (select 1 from public.audit_log where action = 'phone_verification_rejected'), 'logged';
  perform test.logout();
end $$;

-- ======================================================= 18. team management ===
do $$
declare r jsonb;
begin
  update public.app_users set email = 'hina@example.com' where id = test.id('u_hina');
  update public.app_users set email = 'owner@example.com' where id = test.id('admin');
  perform test.login(test.id('verifier'));
  perform test.throws($q$ select public.admin_set_staff('hina@example.com', 'verifier') $q$, 'not_authorized');
  perform test.login(test.id('admin'));
  perform test.throws($q$ select public.admin_set_staff('nobody@example.com', 'verifier') $q$, 'account_not_found');
  perform test.throws($q$ select public.admin_set_staff('owner@example.com', 'verifier') $q$, 'cannot_change_self');
  r := public.admin_set_staff('HINA@example.com', 'super_admin');
  assert r ->> 'role' = 'super_admin', 'made super admin: ' || r::text;
  perform test.login(test.id('u_hina'));
  assert private.has_staff_role(array['super_admin']::public.staff_role[]), 'Hina is now super admin';
  perform test.login(test.id('admin'));
  perform public.admin_set_staff('hina@example.com', 'super_admin', false);
  perform test.login(test.id('u_hina'));
  assert not private.is_staff(), 'access removed';
  perform test.login(test.id('admin'));
  assert exists (select 1 from public.audit_log where action = 'staff_access_changed'), 'logged';
  perform test.logout();
end $$;

-- ===================================================== 19. account deletion ===
do $$
declare n int;
begin
  perform test.login(test.id('u_kamran'));
  n := public.request_account_deletion('Found a match elsewhere');
  assert n >= 1, 'profiles removed: ' || n;
  assert (select status from public.profiles where id = test.id('kamran')) = 'deleted', 'kamran deleted';
  perform test.login(test.id('admin'));
  assert exists (select 1 from public.notifications where user_id is null and type = 'account_deletion_requested'), 'staff told';
  perform test.as_anon();
  perform test.throws($q$ select public.request_account_deletion() $q$, 'permission denied');
  perform test.logout();
end $$;

-- =============================================== 20. photo swap protection ===
do $$
declare v_path text := test.id('ali') || '/approved.jpg'; n int;
begin
  insert into public.profile_photos (profile_id, storage_path, status) values (test.id('ali'), v_path, 'approved');
  insert into storage.objects (bucket_id, name) values ('profile-photos', v_path);
  perform test.login(test.id('u_ali'));
  delete from storage.objects where bucket_id = 'profile-photos' and name = v_path;
  get diagnostics n = row_count;
  assert n = 0, 'owner cannot delete the file of an approved photo';
  perform test.throws(format($q$ insert into storage.objects (bucket_id, name) values ('profile-photos', %L) $q$, v_path), 'row-level security');
  insert into storage.objects (bucket_id, name) values ('profile-photos', test.id('ali') || '/fresh.jpg');
  perform test.throws(format($q$ insert into public.profile_photos (profile_id, storage_path) values (%L, %L) $q$,
                             test.id('ali'), test.id('sara') || '/x.jpg'), 'not_authorized');
  perform test.throws(format($q$ update public.profile_photos set profile_id = %L where storage_path = %L $q$,
                             test.id('sara'), v_path), 'field_locked');
  perform test.logout();
end $$;

-- ===================================== 21. plans v2: premium numbers + add-on ===
do $$
declare v jsonb; n int;
begin
  perform test.logout();
  update public.profiles set status = 'active' where id in (test.id('ali'), test.id('hina'));
  delete from public.blocks where test.id('ali') in (blocker_profile_id, blocked_profile_id);
  -- Hina (female, Standard) allows Premium members to see her number
  update public.profile_private set contact_phone = '03001112233' where profile_id = test.id('hina');
  perform test.login(test.id('acct'));
  perform public.admin_record_payment(test.id('hina'), 'standard', 'cash', 10000, null, 'office');
  perform test.login(test.id('u_hina'));
  assert (public.my_entitlements(test.id('hina')) ->> 'tier') = 'standard', 'hina standard';
  assert (public.my_entitlements(test.id('hina')) ->> 'can_unlock_contacts')::boolean, 'standard can exchange numbers';
  perform test.throws($q$ select public.premium_view_number(test.id('hina'), test.id('ali')) $q$, 'upgrade_required');

  -- Ali is Premium but not CNIC-verified yet
  perform test.login(test.id('u_ali'));
  perform test.throws($q$ select public.premium_view_number(test.id('ali'), test.id('hina')) $q$, 'cnic_required');
  perform test.logout();
  update public.profiles set verification_level = 'cnic' where id = test.id('ali');
  perform test.login(test.id('u_ali'));
  perform test.throws($q$ select public.premium_view_number(test.id('ali'), test.id('hina')) $q$, 'number_not_shared');
  perform test.login(test.id('u_hina'));
  update public.profiles set show_number_to_premium = true where id = test.id('hina');
  perform test.login(test.id('u_ali'));
  assert (public.get_profile_detail(test.id('ali'), test.id('hina')) ->> 'number_for_premium')::boolean, 'detail shows opt-in';
  v := public.premium_view_number(test.id('ali'), test.id('hina'));
  assert v ->> 'phone' = '03001112233', 'premium sees opted-in number';
  perform public.premium_view_number(test.id('ali'), test.id('hina'));
  assert (select count(*) from public.number_views where viewer_profile_id = test.id('ali')) = 2, 'every view logged';
  perform test.login(test.id('u_hina'));
  select count(*) into n from public.notifications where profile_id = test.id('hina') and type = 'number_viewed';
  assert n = 1, 'member told once, not per view';
  assert (select count(*) from public.number_views where owner_profile_id = test.id('hina')) = 2, 'member can see who viewed';

  -- Bureau verification add-on: needs a paid plan, does not change the tier
  perform test.login(test.id('u_sara'));
  perform test.throws($q$ select public.submit_payment(test.id('sara'), 'bureau_service', 'jazzcash', 'BV-1', test.id('sara') || '/bv.jpg') $q$, 'upgrade_required');
  perform test.throws($q$ select public.submit_payment(test.id('sara'), 'basic', 'jazzcash', 'B-1', test.id('sara') || '/b.jpg') $q$, 'invalid_input');
  perform test.login(test.id('acct'));
  perform public.admin_record_payment(test.id('hina'), 'bureau_service', 'cash', 30000, null, 'office');
  perform test.login(test.id('u_hina'));
  assert (public.my_entitlements(test.id('hina')) ->> 'tier') = 'standard', 'add-on does not change tier';
  assert (public.my_entitlements(test.id('hina')) ->> 'has_bureau_service')::boolean, 'add-on active';
  perform test.logout();
end $$;

-- ================================================= 22. partner bureaus ===
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000c1', 'owner.a@bureau.test', '{"full_name":"Bureau A Owner"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'owner.b@bureau.test', '{"full_name":"Bureau B Owner"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'client@example.com',  '{"full_name":"Client"}'),
  ('00000000-0000-0000-0000-0000000000c4', 'staff.a@bureau.test', '{"full_name":"Bureau A Staff"}');
do $$
declare v_a uuid; v_b uuid; v_ay uuid; v_bi uuid; v_int uuid; v_conv uuid; v jsonb; v_code text; v_client uuid; v_shared uuid; n int;
  c1 uuid := '00000000-0000-0000-0000-0000000000c1'; c2 uuid := '00000000-0000-0000-0000-0000000000c2';
  c3 uuid := '00000000-0000-0000-0000-0000000000c3'; c4 uuid := '00000000-0000-0000-0000-0000000000c4';
begin
  perform test.login(test.id('u_ali'));
  perform test.throws($q$ select public.admin_create_bureau('X', null, null, null, null, 'owner.a@bureau.test') $q$, 'not_authorized');
  perform test.login(test.id('admin'));
  v_a := public.admin_create_bureau('Rishta House', 'Lahore', '03001230000', '03001230000', null, 'owner.a@bureau.test');
  v_b := public.admin_create_bureau('Milan Bureau', 'Karachi', '03211110000', null, null, 'owner.b@bureau.test');
  perform test.throws($q$ select public.admin_create_bureau('YY', null, null, null, null, 'nobody@x.test') $q$, 'account_not_found');
  perform test.throws($q$ select public.admin_create_bureau('YY', null, null, null, null, 'owner.a@bureau.test') $q$, 'already_in_bureau');

  -- Bureau A adds a client itself (needs the client's consent)
  perform test.login(c1);
  assert (public.bureau_me() ->> 'name') = 'Rishta House' and (public.bureau_me() ->> 'role') = 'owner', 'bureau_me';
  perform test.throws($q$ select public.bureau_create_profile('Ayesha', 'female', '1998-01-01', 'never_married', 0::smallint, 160::smallint, false) $q$, 'consent_required');
  v_ay := public.bureau_create_profile('Ayesha', 'female', '1998-01-01', 'never_married', 0::smallint, 160::smallint, true);
  perform test.logout();   -- copy Sara's community details so Ali's preferences match
  update public.profiles set (city, sect, caste, education_level, mother_tongue, religiosity) =
    (select city, sect, caste, education_level, mother_tongue, religiosity from public.profiles where id = test.id('sara'))
   where id = v_ay;
  perform test.login(c1);
  update public.profile_private set contact_phone = '03005556666' where profile_id = v_ay;
  update public.profiles set status = 'pending_review' where id = v_ay;
  assert (select contact_phone from public.profile_private where profile_id = v_ay) = '03005556666', 'bureau reads own client number';
  perform test.throws(format('update public.profiles set bureau_id = %L where id = %L', v_b, v_ay), 'field_locked');
  perform test.login(test.id('verifier'));
  perform public.admin_review_profile(v_ay, true, null);

  -- Bureau B: a male client
  perform test.login(c2);
  v_bi := public.bureau_create_profile('Bilal', 'male', '1994-05-05', 'never_married', 0::smallint, 178::smallint, true);
  update public.profiles set (city, sect, education_level) = ('lahore', 'sunni', 'masters') where id = v_bi;
  update public.profiles set status = 'pending_review' where id = v_bi;
  perform test.login(test.id('verifier'));
  perform public.admin_review_profile(v_bi, true, null);

  -- Bureau B sees A's client, but not the number (until A shares) and not the raw rows
  perform test.login(c2);
  select count(*) into n from public.bureau_browse('others') where profile_id = v_ay and phone is null;
  assert n = 1, 'other bureau client listed without number';
  assert (select count(*) from public.profiles where id = v_ay) = 0, 'no direct row access to other bureau clients';
  assert (select count(*) from public.profile_private where profile_id = v_ay) = 0, 'no private access to other bureau clients';
  assert (public.bureau_profile_detail(v_ay) -> 'contact') = 'null'::jsonb, 'detail hides number';
  assert exists (select 1 from public.bureau_directory() where name = 'Rishta House'), 'bureau directory';
  -- partner bureaus never see or contact self-registered members
  perform test.throws(format('select * from public.search_profiles(%L)', v_bi), 'not_authorized');
  perform test.throws(format('select public.get_profile_detail(%L, %L)', v_bi, test.id('sara')), 'not_found');
  perform test.throws(format('select public.send_interest(%L, %L)', v_bi, test.id('sara')), 'bureau_cannot_contact_members');
  perform test.throws(format('select * from public.search_bureau_profiles(%L)', v_bi), 'not_authorized');
  -- bureau to bureau is fine
  v_int := public.send_interest(v_bi, v_ay, 'Assalam o Alaikum, our client may suit yours');
  perform test.login(c1);
  perform test.throws(format('update public.bureaus set name = ''hack'' where id = %L', v_a), 'permission denied');
  perform public.bureau_update('Rishta House', 'Lahore', '03001230000', '03001230000', null, true);
  assert exists (select 1 from public.bureau_activity() where kind = 'interest' and item_id = v_int), 'bureau inbox shows interest';
  v_conv := public.respond_interest(v_int, true);
  perform public.send_message(v_conv, v_ay, 'Walaikum salam, please share details');
  perform test.login(c2);
  assert (select phone from public.bureau_browse('others') where profile_id = v_ay) = '03005556666', 'shared number visible';
  assert exists (select 1 from public.bureau_activity() where kind = 'chat' and item_id = v_conv), 'chat in bureau inbox';

  -- Members: bureau clients only in "Bureau rishtas", contact goes to the bureau
  perform test.login(test.id('u_ali'));
  assert not exists (select 1 from public.search_profiles(test.id('ali')) where profile_id = v_ay), 'not in Matches';
  assert exists (select 1 from public.search_bureau_profiles(test.id('ali')) where profile_id = v_ay and bureau_name = 'Rishta House'), 'in Bureau rishtas';
  assert (public.get_profile_detail(test.id('ali'), v_ay) -> 'bureau' ->> 'name') = 'Rishta House', 'detail names the bureau';
  perform test.throws(format('select public.premium_view_number(%L, %L)', test.id('ali'), v_ay), 'number_not_shared');
  perform public.send_interest(test.id('ali'), v_ay);
  perform test.login(c1);
  assert exists (select 1 from public.notifications where user_id = c1 and type = 'interest_received'), 'bureau login notified';

  -- "Add member" link
  v := public.bureau_create_invite('Client from office');
  v_code := v ->> 'code';
  assert length(v_code) = 12, 'code length';
  perform test.throws(format('select public.bureau_invite_create_profile(%L, ''X'', ''male'', ''1990-01-01'', ''never_married'', 0::smallint, 170::smallint)', v_code), 'not_authorized');
  perform test.login(c3);
  assert (public.bureau_invite_info(lower(substr(v_code,1,4)) || '-' || substr(v_code,5)) ->> 'valid')::boolean, 'code accepted with dashes / lower case';
  assert (public.bureau_invite_info('ZZZZZZZZZZZZ') ->> 'valid')::boolean = false, 'unknown code rejected';
  v_client := public.bureau_invite_create_profile(v_code, 'Usman', 'male', '1992-02-02', 'never_married', 0::smallint, 175::smallint);
  assert (select bureau_id from public.profiles where id = v_client) = v_a, 'client profile under the bureau';
  -- the same link can be shared: a second person gets their own separate profile
  perform test.login(test.id('u_sara'));
  v_shared := public.bureau_invite_create_profile(v_code, 'Hina', 'female', '1996-03-03', 'never_married', 0::smallint, 160::smallint);
  assert v_shared <> v_client, 'separate profile for the second person';
  assert (select bureau_id = v_a and owner_user_id = test.id('u_sara') from public.profiles where id = v_shared), 'second profile is theirs, under the bureau';
  perform test.logout();
  assert (select use_count from public.bureau_invites where code = v_code) = 2, 'link used twice';
  perform test.login(c3);
  assert (select listing_consent from public.profiles where id = v_client), 'client consent recorded';
  update public.profiles set about = 'I am a doctor' where id = v_client;
  assert (select about from public.profiles where id = v_client) = 'I am a doctor', 'client edits own details';
  update public.profile_private set contact_phone = '03117778888' where profile_id = v_client;
  perform test.throws(format('select * from public.search_profiles(%L)', v_client), 'not_authorized');
  perform test.throws(format('select public.send_interest(%L, %L)', v_client, test.id('sara')), 'not_authorized');
  perform test.throws(format('update public.profiles set bureau_id = null, source = ''self_registered'' where id = %L', v_client), 'field_locked');
  perform test.login(c1);
  assert (select client_has_login and phone = '03117778888' from public.bureau_browse('mine') where profile_id = v_client), 'bureau sees client + number';
  assert exists (select 1 from public.notifications where user_id = c1 and type = 'bureau_client_joined'), 'bureau told client joined';
  perform public.bureau_revoke_invite((select id from public.bureau_invites where code = v_code));
  assert (public.bureau_invite_info(v_code) ->> 'reason') = 'revoked', 'used link can be cancelled';
  -- bureau pauses / deletes its profiles; client with a login is told
  perform test.throws(format('select public.bureau_set_profile_status(%L, ''pause'')', v_client), 'invalid_status_change');
  perform test.throws(format('select public.bureau_set_profile_status(%L, ''delete'')', test.id('sara')), 'not_found');
  if (select bureau_id = v_a and status = 'active' from public.profiles where id = v_ay) then
    perform public.bureau_set_profile_status(v_ay, 'pause');
    perform test.login(c2);
    assert not exists (select 1 from public.bureau_browse('others') where profile_id = v_ay), 'paused hidden from other bureaus';
    perform test.login(c1);
    perform public.bureau_set_profile_status(v_ay, 'unpause');
    assert (select status from public.profiles where id = v_ay) = 'active', 'unpaused';
  else
    raise exception 'test setup: v_ay not an active profile of bureau A';
  end if;
  perform public.bureau_set_profile_status(v_shared, 'delete');
  assert not exists (select 1 from public.bureau_browse('mine') where profile_id = v_shared), 'deleted profile gone from bureau list';
  perform test.throws(format('select public.bureau_set_profile_status(%L, ''delete'')', v_shared), 'not_found');
  perform test.login(test.id('u_sara'));
  assert exists (select 1 from public.notifications where user_id = test.id('u_sara') and type = 'profile_removed_by_bureau'
                 and data ->> 'bureau_name' = 'Rishta House'), 'client told profile removed';
  perform test.throws(format('select public.bureau_set_profile_status(%L, ''delete'')', v_client), 'not_authorized');
  perform test.login(c1);
  v := public.bureau_create_invite(null);
  perform public.bureau_revoke_invite((v ->> 'id')::uuid);
  assert (public.bureau_invite_info(v ->> 'code') ->> 'reason') = 'revoked', 'revoked link';
  v := public.bureau_create_invite(null);
  perform test.logout();
  update public.bureau_invites set expires_at = now() - interval '1 minute' where id = (v ->> 'id')::uuid;
  perform test.login(c3);
  assert (public.bureau_invite_info(v ->> 'code') ->> 'reason') = 'expired', 'expired link';

  -- team: owner adds staff; staff cannot add more
  perform test.login(c1);
  perform public.bureau_add_member('staff.a@bureau.test');
  perform test.login(c4);
  assert (public.bureau_me() ->> 'role') = 'staff', 'staff joined';
  assert exists (select 1 from public.bureau_browse('mine') where profile_id = v_ay), 'staff sees bureau profiles';
  perform test.throws($q$ select public.bureau_add_member('client@example.com') $q$, 'not_authorized');

  -- public share link: staff can get it, only the owner can change it; works without a login
  v := public.bureau_share_link();
  v_code := v ->> 'code';
  assert v_code ~ '^[0-9a-f]{16}$' and (v ->> 'enabled')::boolean, 'share link made';
  assert (public.bureau_share_link() ->> 'code') = v_code, 'same link next time';
  perform test.throws($q$ select public.bureau_share_update(false) $q$, 'not_authorized');
  perform test.logout();
  insert into public.profile_photos (profile_id, storage_path, status, is_display)
  values (v_ay, v_ay::text || '/dp.jpg', 'approved', true);
  perform set_config('test.ay_code', (select public_code from public.profiles where id = v_ay), true);
  perform test.as_anon();
  v := public.public_bureau_profiles(v_code);
  assert (v ->> 'valid')::boolean and v #>> '{bureau,name}' = 'Rishta House', 'public link works without login';
  assert exists (select 1 from jsonb_array_elements(v -> 'profiles') e where (e ->> 'public_code') = current_setting('test.ay_code')), 'live profile listed';
  assert not exists (select 1 from jsonb_array_elements(v -> 'profiles') e where e ? 'id'), 'internal ids not shared';
  assert not exists (select 1 from jsonb_array_elements(v -> 'profiles') e
                      where e ? 'date_of_birth' or e ? 'monthly_income_pkr' or e ? 'owner_user_id' or e ? 'last_name'), 'no private fields';
  assert not exists (select 1 from jsonb_array_elements(v -> 'profiles') e where (e ->> 'has_photo')::boolean), 'no photo without consent';
  assert (public.public_bureau_profiles('0000000000000000') ->> 'valid') = 'false', 'wrong code';
  assert (public.public_bureau_profiles('bad') ->> 'valid') = 'false', 'bad code';
  perform test.throws(format('select * from public.public_bureau_photo_paths(%L)', v_code), 'permission denied');
  perform test.logout();
  assert not exists (select 1 from public.public_bureau_photo_paths(v_code)), 'no photo paths without consent';
  perform test.login(c1);
  update public.profiles set photos_public = true where id = v_ay;
  perform test.as_anon();
  assert exists (select 1 from jsonb_array_elements(public.public_bureau_profiles(v_code) -> 'profiles') e
                  where (e ->> 'public_code') = current_setting('test.ay_code') and (e ->> 'has_photo')::boolean), 'photo shown with consent';
  perform test.logout();
  assert exists (select 1 from public.public_bureau_photo_paths(v_code) p where p.public_code = current_setting('test.ay_code')), 'photo path for signing';
  -- owner switches the link off, then replaces it
  perform test.login(c1);
  perform public.bureau_share_update(false);
  perform test.as_anon();
  assert (public.public_bureau_profiles(v_code) ->> 'valid') = 'false', 'link switched off';
  perform test.login(c1);
  v := public.bureau_share_update(true, true);
  assert (v ->> 'code') <> v_code and (v ->> 'enabled')::boolean, 'new link';
  perform test.as_anon();
  assert (public.public_bureau_profiles(v_code) ->> 'valid') = 'false', 'old link stops working';
  assert (public.public_bureau_profiles(v ->> 'code') ->> 'valid') = 'true', 'new link works';
  perform test.throws($q$ select public.bureau_share_link() $q$, 'permission denied');
  perform test.logout();
  delete from public.profile_photos where profile_id = v_ay and storage_path = v_ay::text || '/dp.jpg';

  -- bureau asks Zaujyn to verify its client by interview
  perform test.login(c1);
  assert (public.verification_status(v_ay) ->> 'bureau') is null, 'no bureau request yet';
  perform test.throws(format('select public.request_bureau_verification(%L, %L, %L)', v_ay, 'zoom', '03001234567'), 'invalid_input');
  perform test.throws(format('select public.request_bureau_verification(%L, %L, %L)', v_ay, 'video', '123'), 'invalid_input');
  v := to_jsonb(public.request_bureau_verification(v_ay, 'video', '0300 1234567', 'Evenings please'));
  perform test.throws(format('select public.request_bureau_verification(%L, %L, %L)', v_ay, 'video', '03001234567'), 'already_requested');
  assert public.verification_status(v_ay) #>> '{bureau,status}' = 'pending' and public.verification_status(v_ay) #>> '{bureau,mode}' = 'video', 'status pending';
  perform public.cancel_bureau_verification(v_ay);
  assert public.verification_status(v_ay) #>> '{bureau,status}' = 'rejected', 'cancelled';
  v := to_jsonb(public.request_bureau_verification(v_ay, 'in_person', '03001234567'));
  perform test.login(c2);
  perform test.throws(format('select public.request_bureau_verification(%L, %L, %L)', v_ay, 'video', '03001234567'), 'not_authorized');
  perform test.throws(format('select public.verification_status(%L)', v_ay), 'not_authorized');
  perform test.login(test.id('verifier'));
  perform public.admin_review_verification((v #>> '{}')::uuid, true);
  assert (select verification_level from public.profiles where id = v_ay) = 'bureau', 'bureau verified after interview';
  perform test.login(c1);
  perform test.throws(format('select public.request_bureau_verification(%L, %L, %L)', v_ay, 'video', '03001234567'), 'already_verified');

  -- suspension cuts access
  perform test.login(test.id('admin'));
  perform public.admin_set_bureau_status(v_b, 'suspended');
  assert (select count(*) from public.admin_list_bureaus()) = 3, 'admin lists platform + 2 partners';
  perform test.login(c2);
  assert (public.bureau_me() ->> 'status') = 'suspended', 'suspended bureau sees only its status';
  perform test.throws($q$ select * from public.bureau_browse('all') $q$, 'not_authorized');
  perform test.login(test.id('u_hina'));
  assert not exists (select 1 from public.search_bureau_profiles(test.id('hina')) where profile_id = v_bi), 'suspended bureau profiles hidden';
  perform test.logout();
end $$;

-- ============================================= 23. bureau self sign-up ===
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'new.bureau@bureau.test', '{"full_name":"New Bureau Owner"}');
do $$
declare d1 uuid := '00000000-0000-0000-0000-0000000000d1'; c1 uuid := '00000000-0000-0000-0000-0000000000c1';
  v_n uuid; v_p uuid; v_ay uuid; v jsonb;
begin
  select id into v_ay from public.profiles where first_name = 'Ayesha' and source = 'bureau_offline';
  -- a member login cannot become a bureau
  perform test.login(test.id('u_ali'));
  perform test.throws($q$ select public.bureau_register('X Bureau', 'Lahore', '03001112222', null, null, 'Owner', '3520212345671') $q$, 'has_member_profile');
  perform test.login(d1);
  perform test.throws($q$ select public.bureau_register('X Bureau', 'Lahore', '03001112222', null, null, 'Owner', '123') $q$, 'invalid_input');
  v_n := public.bureau_register('Naya Bureau', 'Multan', '0300-1112222', null, null, 'Owner Name', '35202-1234567-1');
  assert (public.bureau_me() ->> 'status') = 'pending', 'pending after sign-up';
  perform test.throws($q$ select public.bureau_register('Again', 'Lahore', '03001112222', null, null, 'Owner', '3520212345671') $q$, 'already_in_bureau');
  -- pending: own work is allowed
  v_p := public.bureau_create_profile('Sana', 'female', '1997-03-03', 'never_married', 0::smallint, 158::smallint, true);
  assert exists (select 1 from public.bureau_browse('mine') where profile_id = v_p), 'pending bureau sees own profiles';
  v := public.bureau_create_invite(null);
  assert (public.bureau_invite_info(v ->> 'code') ->> 'valid')::boolean, 'pending bureau links work';
  assert (select owner_cnic from public.bureau_applications where bureau_id = v_n) = '3520212345671', 'owner sees own application';
  -- pending: cannot see or contact other bureaus
  perform test.throws($q$ select * from public.bureau_browse('others') $q$, 'bureau_pending');
  perform test.throws($q$ select * from public.bureau_directory() $q$, 'bureau_pending');
  perform test.throws(format('select public.bureau_profile_detail(%L)', v_ay), 'bureau_pending');
  assert (select count(*) from public.bureaus where id <> v_n) = 0, 'pending bureau reads no other bureau rows';
  perform test.logout();
  update public.profiles set (city, sect, caste, education_level, mother_tongue, religiosity) =
    (select city, sect, caste, education_level, mother_tongue, religiosity from public.profiles where id = test.id('sara'))
   where id = v_p;
  perform test.login(d1);
  update public.profiles set status = 'pending_review' where id = v_p;
  perform test.login(test.id('verifier'));
  perform public.admin_review_profile(v_p, true, null);
  perform test.throws(format('select public.admin_set_bureau_status(%L, ''active'')', v_n), 'not_authorized');
  -- members never see a bureau that is not approved
  perform test.login(test.id('u_ali'));
  assert not exists (select 1 from public.search_bureau_profiles(test.id('ali')) where profile_id = v_p), 'pending bureau hidden from members';
  perform test.throws(format('select public.get_profile_detail(%L, %L)', test.id('ali'), v_p), 'not_found');
  perform test.throws(format('select public.send_interest(%L, %L)', test.id('ali'), v_p), 'not_found');
  -- other bureaus see neither the application nor the pending bureau
  perform test.login(c1);
  assert (select count(*) from public.bureau_applications) = 0, 'other bureaus cannot read applications';
  assert not exists (select 1 from public.bureau_directory() where bureau_id = v_n), 'pending not in directory';
  assert not exists (select 1 from public.bureau_browse('others') where profile_id = v_p), 'pending bureau profiles hidden from bureaus';
  -- super admin approves
  perform test.login(test.id('admin'));
  assert (select status = 'pending' and owner_cnic = '3520212345671' from public.admin_list_bureaus() where bureau_id = v_n), 'admin sees application';
  perform public.admin_set_bureau_status(v_n, 'active', 'Called and checked');
  perform test.throws(format('select public.admin_set_bureau_status(%L, ''rejected'')', v_n), 'invalid_state');
  perform test.login(d1);
  assert (public.bureau_me() ->> 'status') = 'active', 'approved';
  assert exists (select 1 from public.notifications where user_id = d1 and type = 'bureau_active'), 'owner told about approval';
  assert exists (select 1 from public.bureau_browse('others') where profile_id = v_ay), 'approved bureau sees others';
  perform test.login(test.id('u_ali'));
  assert exists (select 1 from public.search_bureau_profiles(test.id('ali')) where profile_id = v_p), 'approved bureau listed to members';
  perform test.logout();
end $$;


-- ============================================ security review fixes (Dec) ===
do $$
declare v_owner uuid; v_prev public.profile_status;
begin
  -- accountants can't see members' contact details
  perform test.login(test.id('acct'));
  perform test.throws(format('select public.admin_reveal_contact(%L)', test.id('sara')), 'not_authorized');
  -- share-link codes are not readable from the bureaus table
  perform test.login(test.id('u_ali'));
  perform test.throws('select share_code from public.bureaus limit 1', 'permission denied');
  assert (select count(*) from public.bureaus) >= 0, 'other bureau columns still readable';
  -- a payment needs a receipt that was really uploaded
  perform test.throws(format('select public.submit_payment(%L, ''premium'', ''jazzcash'', ''NOFILE-1'', %L)',
                             test.id('ali'), test.id('ali') || '/missing.jpg'), 'invalid_input');
  -- no bulk copying of search results
  assert not exists (select 1 from public.search_profiles(test.id('ali'), '{}', 20, 600)), 'no results past 500';
  -- same gender never sees pictures
  perform test.throws(format('select * from public.get_photo_paths(%L, %L)', test.id('kamran'), test.id('ali')), 'photo_access_required');
  -- a profile still waiting for approval can't see pictures or open suspended-viewer details
  perform test.logout();
  select status into v_prev from public.profiles where id = test.id('ali');
  update public.profiles set status = 'pending_review' where id = test.id('ali');
  perform test.login(test.id('u_ali'));
  perform test.throws(format('select * from public.get_photo_paths(%L, %L)', test.id('sara'), test.id('ali')), 'photo_access_required');
  perform test.logout();
  update public.profiles set status = 'suspended' where id = test.id('ali');
  perform test.login(test.id('u_ali'));
  perform test.throws(format('select public.get_profile_detail(%L, %L)', test.id('ali'), test.id('sara')), 'profile_not_active');
  perform test.logout();
  update public.profiles set status = v_prev where id = test.id('ali');
  -- reports: one per person a day
  perform test.login(test.id('u_hina'));
  perform test.throws(format('select public.report_profile(%L, %L, ''harassment'')', test.id('hina'), test.id('kamran')), 'already_requested');
  -- guardian codes: 10 wrong tries a day
  perform test.login(test.id('u_stranger'));
  -- (two wrong tries happened earlier in these tests)
  for i in 1..8 loop perform public.redeem_guardian_invite('WRONG' || i); end loop;
  perform test.throws($q$ select public.redeem_guardian_invite('WRONGAGAIN') $q$, 'too_many_requests');
  -- a bureau can't pull a member's own login into its team
  perform test.logout();
  update public.app_users set email = 'ali.member@example.com' where id = test.id('u_ali');
  select user_id into v_owner from public.bureau_members where role = 'owner' and is_active order by created_at limit 1;
  perform test.login(v_owner);
  perform test.throws($q$ select public.bureau_add_member('ali.member@example.com') $q$, 'has_member_profile');
  -- the small copy of a saved photo can't be replaced
  perform test.logout();
  insert into public.profile_photos (profile_id, storage_path, status) values (test.id('ali'), test.id('ali') || '/p9.jpg', 'approved');
  assert private.photo_path_in_use(test.id('ali') || '/p9.t.jpg'), 'thumbnail locked with its photo';
  assert not private.photo_path_in_use(test.id('ali') || '/p10.t.jpg'), 'new thumbnail allowed';
  -- consent to public photos is recorded
  perform test.login(v_owner);
  update public.profiles set photos_public = not photos_public
   where id = (select id from public.profiles where bureau_id = private.my_bureau_id() limit 1);
  perform test.logout();
  assert exists (select 1 from public.profiles where photos_public_changed_by = v_owner and photos_public_changed_at is not null), 'consent change recorded';
end $$;

-- staff who run a bureau can't review their own bureau's profiles
do $$ declare v_owner uuid; v_mine uuid; begin
  select user_id into v_owner from public.bureau_members where role = 'owner' and is_active order by created_at limit 1;
  select p.id into v_mine from public.profiles p join public.bureau_members bm on bm.bureau_id = p.bureau_id
   where bm.user_id = v_owner limit 1;
  insert into public.staff_members (user_id, role, display_name) values (v_owner, 'verifier', 'Bureau owner');
  perform test.login(v_owner);
  assert (select count(*) from public.staff_own_profile_ids() x where x = v_mine) = 1, 'own bureau profiles listed';
  assert (select count(*) from public.staff_own_profile_ids() x where x = test.id('ali')) = 0, 'other profiles not listed';
  perform test.throws(format('select public.admin_mark_bureau_verified(%L)', v_mine), 'own_bureau_profile');
  perform test.throws(format('select public.admin_set_profile_status(%L, ''suspended'')', v_mine), 'own_bureau_profile');
  perform test.logout();
  insert into public.verification_requests (profile_id, level, status, submitted_by) values (v_mine, 'bureau', 'pending', v_owner);
  perform test.login(v_owner);
  perform test.throws(format('select public.admin_review_verification(%L, true)',
    (select id from public.verification_requests where profile_id = v_mine and status = 'pending' limit 1)), 'own_bureau_profile');
  -- other members' profiles still work
  perform public.admin_mark_bureau_verified(test.id('ali'));
  -- another verifier can check the bureau's profile
  perform test.login(test.id('verifier'));
  assert (select count(*) from public.staff_own_profile_ids()) = 0, 'verifier has no own profiles';
  perform public.admin_mark_bureau_verified(v_mine);
  perform test.logout();
  assert (select verification_level from public.profiles where id = v_mine) = 'bureau', 'other verifier approved it';
  -- the dashboard leaves out what the bureau-owner verifier can't act on
  update public.profiles set status = 'pending_review' where id = v_mine;
  perform test.login(v_owner);
  assert (public.admin_dashboard_stats() ->> 'profiles_pending_review')::int
       = (select count(*) from public.profiles where status = 'pending_review' and id <> v_mine), 'own item not counted';
  -- a super admin who runs a bureau is trusted with their own bureau's profiles
  perform test.logout();
  update public.staff_members set role = 'super_admin' where user_id = v_owner;
  perform test.login(v_owner);
  assert (select count(*) from public.staff_own_profile_ids()) = 0, 'super admin has nothing hidden';
  assert (public.admin_dashboard_stats() ->> 'profiles_pending_review')::int
       = (select count(*) from public.profiles where status = 'pending_review'), 'super admin sees full count';
  perform public.admin_review_profile(v_mine, true);
  perform public.admin_set_profile_status(v_mine, 'suspended');
  perform test.logout();
  assert (select status from public.profiles where id = v_mine) = 'suspended', 'super admin acted on own bureau profile';
end $$;

\echo '>>> all core flow tests passed'
rollback;
