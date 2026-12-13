-- Staff panel phase 3: rishta board, meetings, messages, reminders.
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
  ('00000000-0000-0000-0000-00000000f9a1', 'boss9@example.com', '920000900001', now(), '{"full_name":"Boss9"}', now()),
  ('00000000-0000-0000-0000-00000000f9a2', 'mm9@example.com', '920000900002', now(), '{"full_name":"Matcher9"}', now()),
  ('00000000-0000-0000-0000-00000000f9a3', 'ver9@example.com', '920000900003', now(), '{"full_name":"Checker9"}', now()),
  ('00000000-0000-0000-0000-00000000f9b1', 'zara9@example.com', '920000900011', now(), '{"full_name":"Zara"}', now()),
  ('00000000-0000-0000-0000-00000000f9b2', 'bilal9@example.com', '920000900012', now(), '{"full_name":"Bilal"}', now()),
  ('00000000-0000-0000-0000-00000000f9b3', 'umar9@example.com', '920000900013', now(), '{"full_name":"Umar"}', now());
insert into public.staff_members (user_id, role, display_name) values
  ('00000000-0000-0000-0000-00000000f9a1', 'super_admin', 'Boss9'),
  ('00000000-0000-0000-0000-00000000f9a2', 'matchmaker', 'Matcher9'),
  ('00000000-0000-0000-0000-00000000f9a3', 'verifier', 'Checker9');
insert into t.ids (name, id) values
  ('boss', '00000000-0000-0000-0000-00000000f9a1'), ('mm', '00000000-0000-0000-0000-00000000f9a2'),
  ('ver', '00000000-0000-0000-0000-00000000f9a3'),
  ('zara_u', '00000000-0000-0000-0000-00000000f9b1'), ('bilal_u', '00000000-0000-0000-0000-00000000f9b2'),
  ('umar_u', '00000000-0000-0000-0000-00000000f9b3');
insert into public.profiles (owner_user_id, first_name, gender, date_of_birth, status, approved_at, city, listing_consent)
values (t.id('zara_u'), 'Zara', 'female', current_date - interval '25 years', 'active', now(), 'Rishtapur', true),
       (t.id('bilal_u'), 'Bilal', 'male', current_date - interval '29 years', 'active', now(), 'Rishtapur', true),
       (t.id('umar_u'), 'Umar', 'male', current_date - interval '31 years', 'active', now(), 'Rishtapur', true);
insert into t.ids (name, id) select lower(first_name), id from public.profiles where city = 'Rishtapur';
insert into public.profiles (first_name, gender, date_of_birth, status, approved_at, city, source, listing_consent)
values ('Noor', 'female', current_date - interval '23 years', 'active', now(), 'Rishtapur', 'bureau_offline', true);
insert into t.ids (name, id) select 'noor', id from public.profiles where first_name = 'Noor' and city = 'Rishtapur';

do $$
declare r jsonb; v_conv uuid; v_meet uuid; v_rem uuid; v_n int; v_cnt int;
begin
  -- ---------------------------------------------------------------- access
  perform t.login(t.id('ver'));
  perform t.throws('select public.admin_rishta_board()', 'not_authorized');
  perform t.throws($q$select public.admin_send_message('Hi', 'Hello there', array[t.id('zara')])$q$, 'not_authorized');
  perform t.login(t.id('zara_u'));
  perform t.throws('select public.admin_meetings()', 'not_authorized');
  perform t.throws($q$select public.admin_add_reminder('Call', now())$q$, 'not_authorized');

  -- ---------------------------------------------------------------- board: suggestion and interest
  perform t.login(t.id('mm'));
  perform public.admin_suggest_match(t.id('zara'), t.id('umar'), 'Good family');
  perform t.out();
  insert into public.interests (sender_profile_id, receiver_profile_id) values (t.id('bilal'), t.id('noor'));
  perform t.login(t.id('mm'));
  r := public.admin_rishta_board('Rishtapur');
  r := public.admin_rishta_board(null);
  if not (r -> 'columns' -> 'suggested' @> jsonb_build_array(jsonb_build_object('a', jsonb_build_object('name', 'Zara'), 'b', jsonb_build_object('name', 'Umar')))) then
    raise exception 'suggested column: %', r -> 'columns' -> 'suggested'; end if;
  if not (r -> 'columns' -> 'interest' @> jsonb_build_array(jsonb_build_object('a', jsonb_build_object('name', 'Bilal')))) then
    raise exception 'interest column: %', r -> 'columns' -> 'interest'; end if;
  r := public.admin_rishta_board('umar');
  if jsonb_array_length(r -> 'columns' -> 'suggested') <> 1 or jsonb_array_length(r -> 'columns' -> 'interest') <> 0 then
    raise exception 'board search: %', r; end if;

  -- ---------------------------------------------------------------- introduce
  perform t.throws($q$select public.admin_introduce(t.id('bilal'), t.id('umar'))$q$, 'invalid_input');
  v_conv := public.admin_introduce(t.id('zara'), t.id('umar'), 'Both families agreed on the phone');
  r := public.admin_rishta_board(null);
  if not (r -> 'columns' -> 'chatting' @> jsonb_build_array(jsonb_build_object('id', v_conv))) then raise exception 'not chatting: %', r; end if;
  if r -> 'columns' -> 'suggested' @> jsonb_build_array(jsonb_build_object('b', jsonb_build_object('name', 'Umar'))) then
    raise exception 'suggestion still shown after intro'; end if;
  perform t.out();
  if (select status from public.bureau_suggestions where profile_id = t.id('zara') and suggested_profile_id = t.id('umar')) <> 'interested' then
    raise exception 'suggestion not marked'; end if;
  if not exists (select 1 from public.messages where conversation_id = v_conv and body = 'staff_introduced') then raise exception 'no intro message'; end if;
  if (select count(*) from public.notifications where type = 'staff_introduced' and profile_id in (t.id('zara'), t.id('umar'))) <> 2 then
    raise exception 'intro notifications'; end if;
  -- interest + intro: pending interest gets accepted
  perform t.login(t.id('mm'));
  perform public.admin_introduce(t.id('noor'), t.id('bilal'));
  perform t.out();
  if (select status from public.interests where sender_profile_id = t.id('bilal') and receiver_profile_id = t.id('noor')) <> 'accepted' then
    raise exception 'interest not accepted'; end if;

  -- ---------------------------------------------------------------- meetings
  perform t.login(t.id('mm'));
  perform t.throws(format($q$select public.admin_arrange_meeting(%L, 'video_call', now() - interval '1 hour')$q$, v_conv), 'invalid_input');
  v_meet := public.admin_arrange_meeting(v_conv, 'in_person_family', now() + interval '3 days', 'Zaujyn office, Multan', null, 'Bring both mothers');
  r := public.admin_meetings(null, null, null);
  if not (r @> jsonb_build_array(jsonb_build_object('id', v_meet, 'status', 'scheduled', 'location', 'Zaujyn office, Multan', 'proposed_by', 'Zaujyn · Matcher9'))) then
    raise exception 'meetings list: %', r; end if;
  r := public.admin_rishta_board(null);
  if not (r -> 'columns' -> 'meeting_planned' @> jsonb_build_array(jsonb_build_object('id', v_conv))) then raise exception 'not meeting_planned'; end if;
  if (r -> 'columns' -> 'meeting_planned' -> 0 ->> 'next_meeting') is null then raise exception 'no next meeting on card'; end if;
  perform public.admin_update_meeting(v_meet, null, now() + interval '4 days', null, 'Zaujyn office, Lahore');
  perform public.admin_update_meeting(v_meet, 'completed', null, 'Went well, families want to proceed');
  r := public.admin_rishta_detail(v_conv);
  if r -> 'meetings' -> 0 ->> 'status' <> 'completed' or r -> 'meetings' -> 0 ->> 'location' <> 'Zaujyn office, Lahore'
     or r -> 'meetings' -> 0 ->> 'outcome' <> 'Went well, families want to proceed' then raise exception 'meeting update: %', r; end if;
  if jsonb_array_length(r -> 'history') < 3 then raise exception 'history: %', r -> 'history'; end if;
  perform t.throws(format($q$select public.admin_update_meeting(%L, 'requested')$q$, v_meet), 'invalid_input');

  -- ---------------------------------------------------------------- stage moves
  perform public.admin_set_rishta_stage(v_conv, 'rishta_confirmed', 'Both sides said yes');
  perform t.out();
  if (select count(*) from public.profiles where id in (t.id('zara'), t.id('umar')) and status = 'matched') <> 2 then
    raise exception 'not matched'; end if;
  if (select a_confirmed_at is null or b_confirmed_at is null from public.conversations where id = v_conv) then raise exception 'confirm dates'; end if;
  perform t.login(t.id('mm'));
  perform public.admin_set_rishta_stage(v_conv, 'engaged');
  perform public.admin_set_rishta_stage(v_conv, 'chatting', 'Paused, still talking');
  perform t.out();
  if (select count(*) from public.profiles where id in (t.id('zara'), t.id('umar')) and status = 'active') <> 2 then
    raise exception 'moving back did not make them live'; end if;
  perform t.login(t.id('mm'));
  perform public.admin_set_rishta_stage(v_conv, 'closed', 'Families decided no');
  perform t.out();
  if (select stage from public.conversations where id = v_conv) <> 'closed' or (select closed_at from public.conversations where id = v_conv) is null then
    raise exception 'not closed'; end if;
  perform t.login(t.id('mm'));
  perform t.throws(format($q$select public.admin_arrange_meeting(%L, 'video_call', now() + interval '1 day')$q$, v_conv), 'invalid_state');
  r := public.admin_rishta_board(null);
  if not (r -> 'columns' -> 'closed' @> jsonb_build_array(jsonb_build_object('id', v_conv))) then raise exception 'closed column'; end if;
  perform public.admin_set_rishta_stage(v_conv, 'married', null, false);
  perform t.out();
  if (select stage from public.conversations where id = v_conv) <> 'married' or (select closed_at from public.conversations where id = v_conv) is not null then
    raise exception 'reopen as married'; end if;
  if exists (select 1 from public.profiles where id in (t.id('zara'), t.id('umar')) and status = 'matched') then
    raise exception 'mark_matched false still matched'; end if;
  if (select count(*) from public.audit_log where entity_type = 'conversation' and entity_id = v_conv::text and action = 'rishta_stage_changed') <> 5 then
    raise exception 'stage audit count'; end if;

  -- ---------------------------------------------------------------- messages
  perform t.login(t.id('mm'));
  perform t.throws($q$select public.admin_send_message('Hi', 'x', array[t.id('zara')])$q$, 'invalid_input');
  perform t.throws($q$select public.admin_send_message('Hi', 'Call me on 0300 1234567', array[t.id('zara')])$q$, 'contact_info_not_allowed');
  perform t.throws($q$select public.admin_send_message('Eid offer', 'Basic plan is half price', null, '{"city":"Rishtapur"}')$q$, 'not_authorized');
  r := public.admin_send_message('Please add photos', 'Profiles with photos get more interest.', array[t.id('zara')]);
  if (r ->> 'profiles')::int <> 1 or (r ->> 'reached')::int <> 1 then raise exception 'one message: %', r; end if;
  r := public.admin_send_message('Meeting reminder', 'Please confirm your meeting time.', array[t.id('bilal'), t.id('noor'), t.id('bilal')]);
  if (r ->> 'profiles')::int <> 2 or (r ->> 'reached')::int <> 1 then raise exception 'ticked message: %', r; end if;
  perform t.login(t.id('boss'));
  r := public.admin_send_message('Eid Mubarak', 'Eid Mubarak from the Zaujyn team.', null, '{"city":"Rishtapur"}');
  if (r ->> 'profiles')::int <> 4 or (r ->> 'reached')::int <> 3 then raise exception 'group message: %', r; end if;
  -- member reads it
  perform t.login(t.id('zara_u'));
  select count(*) into v_n from public.notifications where type = 'staff_message';
  if v_n <> 2 then raise exception 'zara sees % staff messages', v_n; end if;
  update public.notifications set read_at = now() where type = 'staff_message' and data ->> 'title' = 'Eid Mubarak';
  perform t.login(t.id('mm'));
  r := public.admin_message_history();
  if not (r @> jsonb_build_array(jsonb_build_object('title', 'Eid Mubarak', 'audience', 'group', 'profiles', 4, 'reached', 3, 'read', 1, 'by', 'Boss9'))) then
    raise exception 'history: %', r; end if;
  if not (r @> jsonb_build_array(jsonb_build_object('title', 'Please add photos', 'audience', 'one', 'to', jsonb_build_object('name', 'Zara')))) then
    raise exception 'history one: %', r; end if;

  -- ---------------------------------------------------------------- reminders
  perform t.login(t.id('mm'));
  perform t.throws($q$select public.admin_add_reminder('x', now())$q$, 'invalid_input');
  perform t.throws($q$select public.admin_add_reminder('Call', now(), null, null, null, null, t.id('zara_u'))$q$, 'invalid_input');
  v_rem := public.admin_add_reminder('Call Zara''s father', now() - interval '1 hour', 'About the meeting', t.id('zara'), v_conv);
  perform public.admin_add_reminder('Send Bilal new matches', now() + interval '2 days', null, t.id('bilal'), null, null, t.id('boss'));
  r := public.admin_reminders('mine', 'open');
  if jsonb_array_length(r) <> 2 or not (r -> 0 @> jsonb_build_object('id', v_rem, 'overdue', true, 'profile', jsonb_build_object('name', 'Zara'))) then
    raise exception 'my reminders: %', r; end if;
  -- verifier sees nothing of mine, and cannot change it
  perform t.login(t.id('ver'));
  if jsonb_array_length(public.admin_reminders('mine', 'open')) <> 0 then raise exception 'verifier sees reminders'; end if;
  if jsonb_array_length(public.admin_reminders('all', 'open')) <> 0 then raise exception 'verifier sees all'; end if;
  perform t.throws(format($q$select public.admin_update_reminder(%L, true)$q$, v_rem), 'not_authorized');
  perform t.throws(format($q$select public.admin_delete_reminder(%L)$q$, v_rem), 'not_authorized');
  -- boss sees all, and the one given to them
  perform t.login(t.id('boss'));
  if jsonb_array_length(public.admin_reminders('all', 'open')) < 2 then raise exception 'boss all'; end if;
  r := public.admin_reminders('mine', 'open');
  if jsonb_array_length(r) <> 1 or r -> 0 ->> 'created_by' <> 'Matcher9' then raise exception 'boss mine: %', r; end if;
  if jsonb_array_length(public.admin_reminders('all', 'open', t.id('zara'))) <> 1 then raise exception 'profile filter'; end if;
  perform t.login(t.id('mm'));
  perform public.admin_update_reminder(v_rem, true);
  r := public.admin_reminders('mine', 'done');
  if jsonb_array_length(r) <> 1 or r -> 0 ->> 'done_by' <> 'Matcher9' then raise exception 'done: %', r; end if;
  perform public.admin_update_reminder(v_rem, false, now() + interval '1 day', 'Call Zara''s father again');
  r := public.admin_reminders('mine', 'open');
  if not (r @> jsonb_build_array(jsonb_build_object('id', v_rem, 'title', 'Call Zara''s father again', 'overdue', false))) then raise exception 'undo: %', r; end if;
  perform public.admin_delete_reminder(v_rem);
  if jsonb_array_length(public.admin_reminders('mine', 'all')) <> 1 then raise exception 'delete'; end if;
  r := public.admin_staff_list();
  if not (r @> '[{"name":"Matcher9","role":"matchmaker"}]') then raise exception 'staff list: %', r; end if;
  perform t.out();
  raise notice 'admin phase 3 tests passed';
end $$;

rollback;
