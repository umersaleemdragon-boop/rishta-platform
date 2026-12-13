-- Staff panel phase 3: a rishta progress board (suggested → interest → chatting → meeting → confirmed →
-- engaged → married), staff introductions and stage moves, a meetings calendar, messages to members (one or a
-- group), and follow-up reminders for staff.

alter table public.meetings add column if not exists arranged_by uuid references public.app_users (id) on delete set null;

create table if not exists public.staff_messages (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(trim(title)) between 2 and 120),
  body        text not null check (char_length(trim(body)) between 2 and 2000),
  audience    text not null check (audience in ('one', 'ticked', 'group')),
  filters     jsonb,
  profiles    integer not null default 0,
  reached     integer not null default 0,
  sent_by     uuid references public.app_users (id) on delete set null,
  created_at  timestamptz not null default now()
);
alter table public.staff_messages enable row level security;
revoke all on public.staff_messages from anon, authenticated;
grant select, insert, update, delete on public.staff_messages to service_role;

create table if not exists public.staff_reminders (
  id              uuid primary key default gen_random_uuid(),
  title           text not null check (char_length(trim(title)) between 2 and 200),
  note            text check (char_length(note) <= 2000),
  due_at          timestamptz not null,
  profile_id      uuid references public.profiles (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete cascade,
  bureau_id       uuid references public.bureaus (id) on delete cascade,
  assigned_to     uuid not null references public.app_users (id) on delete cascade,
  created_by      uuid references public.app_users (id) on delete set null,
  created_at      timestamptz not null default now(),
  done_at         timestamptz,
  done_by         uuid references public.app_users (id) on delete set null
);
create index if not exists staff_reminders_open_idx on public.staff_reminders (assigned_to, due_at) where done_at is null;
create index if not exists staff_reminders_profile_idx on public.staff_reminders (profile_id);
alter table public.staff_reminders enable row level security;
revoke all on public.staff_reminders from anon, authenticated;
grant select, insert, update, delete on public.staff_reminders to service_role;

create index if not exists notifications_staff_message_idx on public.notifications ((data ->> 'message_id')) where type = 'staff_message';
create index if not exists meetings_when_idx on public.meetings (scheduled_for);

-- ------------------------------------------------------------------ rishta board ----
create or replace function public.admin_rishta_board(p_search text default null, p_days int default 90) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_q text := nullif(trim(coalesce(p_search, '')), '');
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 90), 1), 730));
  v_cols jsonb := '{}';
  v_stage text;
begin
  perform private.require_staff(array['matchmaker']::public.staff_role[]);

  -- matchmaker suggestions that have not turned into a chat yet
  v_cols := v_cols || jsonb_build_object('suggested', coalesce((select jsonb_agg(c order by c ->> 'at' desc) from (
    select jsonb_build_object('kind', 'suggestion', 'id', s.id, 'a', private.profile_label(s.profile_id),
             'b', private.profile_label(s.suggested_profile_id), 'status', s.status, 'note', s.note,
             'by', private.staff_name(s.suggested_by), 'at', coalesce(s.responded_at, s.created_at)) c
      from public.bureau_suggestions s
      join public.profiles pa on pa.id = s.profile_id
      join public.profiles pb on pb.id = s.suggested_profile_id
     where s.created_at >= v_since and s.status <> 'not_interested'
       and not exists (select 1 from public.conversations cv
                        where cv.profile_a = least(s.profile_id, s.suggested_profile_id)
                          and cv.profile_b = greatest(s.profile_id, s.suggested_profile_id))
       and not exists (select 1 from public.interests i where i.status = 'pending'
                        and ((i.sender_profile_id = s.profile_id and i.receiver_profile_id = s.suggested_profile_id)
                          or (i.sender_profile_id = s.suggested_profile_id and i.receiver_profile_id = s.profile_id)))
       and (v_q is null or pa.first_name ilike '%' || v_q || '%' or pa.public_code ilike '%' || v_q || '%'
                        or pb.first_name ilike '%' || v_q || '%' or pb.public_code ilike '%' || v_q || '%')
     order by s.created_at desc limit 100) x), '[]'));

  -- interests waiting for an answer
  v_cols := v_cols || jsonb_build_object('interest', coalesce((select jsonb_agg(c order by c ->> 'at' desc) from (
    select jsonb_build_object('kind', 'interest', 'id', i.id, 'a', private.profile_label(i.sender_profile_id),
             'b', private.profile_label(i.receiver_profile_id), 'status', i.status, 'at', i.created_at) c
      from public.interests i
      join public.profiles pa on pa.id = i.sender_profile_id
      join public.profiles pb on pb.id = i.receiver_profile_id
     where i.status = 'pending' and i.created_at >= v_since
       and (v_q is null or pa.first_name ilike '%' || v_q || '%' or pa.public_code ilike '%' || v_q || '%'
                        or pb.first_name ilike '%' || v_q || '%' or pb.public_code ilike '%' || v_q || '%')
     order by i.created_at desc limit 100) x), '[]'));

  -- chats by stage (closed ones only from the chosen period)
  foreach v_stage in array array['chatting', 'meeting_planned', 'rishta_confirmed', 'engaged', 'married', 'closed'] loop
    v_cols := v_cols || jsonb_build_object(v_stage, coalesce((select jsonb_agg(c order by c ->> 'at' desc) from (
      select jsonb_build_object('kind', 'conversation', 'id', cv.id, 'a', private.profile_label(cv.profile_a),
               'b', private.profile_label(cv.profile_b), 'stage', cv.stage,
               'at', coalesce(cv.closed_at, cv.last_message_at, cv.created_at), 'started_at', cv.created_at,
               'messages', (select count(*) from public.messages m where m.conversation_id = cv.id and m.kind = 'text'),
               'next_meeting', (select min(mt.scheduled_for) from public.meetings mt where mt.conversation_id = cv.id
                                  and mt.status in ('requested', 'scheduled') and mt.scheduled_for >= now()),
               'a_confirmed', cv.a_confirmed_at is not null, 'b_confirmed', cv.b_confirmed_at is not null,
               'reminders', (select count(*) from public.staff_reminders r where r.conversation_id = cv.id and r.done_at is null)) c
        from public.conversations cv
        join public.profiles pa on pa.id = cv.profile_a
        join public.profiles pb on pb.id = cv.profile_b
       where cv.stage::text = v_stage
         and (v_stage <> 'closed' or cv.closed_at >= v_since)
         and (v_q is null or pa.first_name ilike '%' || v_q || '%' or pa.public_code ilike '%' || v_q || '%'
                          or pb.first_name ilike '%' || v_q || '%' or pb.public_code ilike '%' || v_q || '%')
       order by coalesce(cv.closed_at, cv.last_message_at, cv.created_at) desc limit 100) x), '[]'));
  end loop;

  return jsonb_build_object('columns', v_cols, 'counts', jsonb_build_object(
    'chatting', (select count(*) from public.conversations where stage = 'chatting'),
    'meeting_planned', (select count(*) from public.conversations where stage = 'meeting_planned'),
    'rishta_confirmed', (select count(*) from public.conversations where stage = 'rishta_confirmed'),
    'engaged', (select count(*) from public.conversations where stage = 'engaged'),
    'married', (select count(*) from public.conversations where stage = 'married'),
    'interest', (select count(*) from public.interests where status = 'pending'),
    'suggested', (select count(*) from public.bureau_suggestions where status in ('sent', 'viewed', 'interested'))));
end $$;
revoke all on function public.admin_rishta_board(text, int) from public, anon;
grant execute on function public.admin_rishta_board(text, int) to authenticated;

-- Staff move a rishta to another stage. Confirmed / engaged / married also mark both profiles as matched
-- (hidden from new searches) unless p_mark_matched is false; moving back makes them live again.
create or replace function public.admin_set_rishta_stage(p_conversation uuid, p_stage public.connection_stage,
                                                         p_note text default null, p_mark_matched boolean default true)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.conversations;
begin
  perform private.require_staff(array['matchmaker']::public.staff_role[]);
  select * into v from public.conversations where id = p_conversation for update;
  if v.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v.stage = p_stage then return; end if;

  if p_stage = 'closed' then
    perform private.close_connection(v.profile_a, v.profile_b, 'closed_by_staff');
  else
    update public.conversations
       set stage = p_stage, closed_at = null,
           a_confirmed_at = case when p_stage in ('rishta_confirmed', 'engaged', 'married') then coalesce(a_confirmed_at, now()) else a_confirmed_at end,
           b_confirmed_at = case when p_stage in ('rishta_confirmed', 'engaged', 'married') then coalesce(b_confirmed_at, now()) else b_confirmed_at end
     where id = p_conversation;
    perform set_config('app.trusted', 'on', true);
    if p_stage in ('rishta_confirmed', 'engaged', 'married') and coalesce(p_mark_matched, true) then
      update public.profiles set status = 'matched' where id in (v.profile_a, v.profile_b) and status in ('active', 'paused');
    elsif p_stage in ('chatting', 'meeting_planned') then
      update public.profiles set status = 'active' where id in (v.profile_a, v.profile_b) and status = 'matched';
    end if;
    perform set_config('app.trusted', 'off', true);
    perform private.post_system_message(p_conversation, 'stage_' || p_stage::text, jsonb_build_object('by_staff', true));
  end if;
  perform private.notify_profile(v.profile_a, 'rishta_stage_changed', jsonb_build_object('conversation_id', p_conversation, 'stage', p_stage));
  perform private.notify_profile(v.profile_b, 'rishta_stage_changed', jsonb_build_object('conversation_id', p_conversation, 'stage', p_stage));
  perform private.log_audit('rishta_stage_changed', 'conversation', p_conversation::text,
    jsonb_build_object('from', v.stage, 'to', p_stage, 'note', nullif(trim(coalesce(p_note, '')), ''),
                       'profiles', jsonb_build_array(v.profile_a, v.profile_b)));
end $$;
revoke all on function public.admin_set_rishta_stage(uuid, public.connection_stage, text, boolean) from public, anon;
grant execute on function public.admin_set_rishta_stage(uuid, public.connection_stage, text, boolean) to authenticated;

-- Staff introduce two families: opens a chat between them (both must be live, a girl and a boy, not blocked).
create or replace function public.admin_introduce(p_a uuid, p_b uuid, p_note text default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.profiles; b public.profiles; v_conv uuid;
begin
  perform private.require_staff(array['matchmaker']::public.staff_role[]);
  select * into a from public.profiles where id = p_a;
  select * into b from public.profiles where id = p_b;
  if a.id is null or b.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if a.gender = b.gender then raise exception 'invalid_input' using errcode = '22023', hint = 'Choose a girl and a boy.'; end if;
  if a.status <> 'active' or b.status <> 'active' then
    raise exception 'invalid_state' using errcode = 'P0001', hint = 'Both profiles must be live.';
  end if;
  if private.is_blocked_between(p_a, p_b) then
    raise exception 'invalid_state' using errcode = 'P0001', hint = 'One family has blocked the other.';
  end if;
  insert into public.conversations (profile_a, profile_b)
  values (least(p_a, p_b), greatest(p_a, p_b))
  on conflict (profile_a, profile_b) do update
     set closed_at = null, stage = 'chatting', a_confirmed_at = null, b_confirmed_at = null
  returning id into v_conv;
  update public.interests set status = 'accepted', responded_at = now()
   where status = 'pending' and ((sender_profile_id = p_a and receiver_profile_id = p_b) or (sender_profile_id = p_b and receiver_profile_id = p_a));
  update public.bureau_suggestions set status = 'interested', responded_at = coalesce(responded_at, now())
   where status in ('sent', 'viewed') and ((profile_id = p_a and suggested_profile_id = p_b) or (profile_id = p_b and suggested_profile_id = p_a));
  perform private.post_system_message(v_conv, 'staff_introduced', jsonb_build_object('note', nullif(trim(coalesce(p_note, '')), '')));
  perform private.notify_profile(p_a, 'staff_introduced', jsonb_build_object('conversation_id', v_conv));
  perform private.notify_profile(p_b, 'staff_introduced', jsonb_build_object('conversation_id', v_conv));
  perform private.log_audit('rishta_introduced', 'conversation', v_conv::text,
    jsonb_build_object('note', nullif(trim(coalesce(p_note, '')), ''), 'profiles', jsonb_build_array(p_a, p_b)));
  return v_conv;
end $$;
revoke all on function public.admin_introduce(uuid, uuid, text) from public, anon;
grant execute on function public.admin_introduce(uuid, uuid, text) to authenticated;

-- One rishta in detail: both profiles, stage history, meetings, reminders, last messages are NOT shown
-- (private chat), only counts and dates.
create or replace function public.admin_rishta_detail(p_conversation uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.conversations;
begin
  perform private.require_staff(array['matchmaker']::public.staff_role[]);
  select * into v from public.conversations where id = p_conversation;
  if v.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'id', v.id, 'stage', v.stage, 'a', private.profile_label(v.profile_a), 'b', private.profile_label(v.profile_b),
    'created_at', v.created_at, 'closed_at', v.closed_at, 'last_message_at', v.last_message_at,
    'a_confirmed_at', v.a_confirmed_at, 'b_confirmed_at', v.b_confirmed_at,
    'messages', (select count(*) from public.messages m where m.conversation_id = v.id and m.kind = 'text'),
    'meetings', coalesce((select jsonb_agg(jsonb_build_object('id', mt.id, 'type', mt.meeting_type, 'when', mt.scheduled_for,
                  'status', mt.status, 'location', mt.location, 'video_link', mt.video_link, 'notes', mt.notes,
                  'outcome', mt.outcome_note, 'arranged_by', private.staff_name(mt.arranged_by)) order by mt.scheduled_for desc)
                from public.meetings mt where mt.conversation_id = v.id), '[]'),
    'reminders', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'due_at', r.due_at, 'done_at', r.done_at,
                  'assigned_to', private.staff_name(r.assigned_to)) order by r.due_at)
                from public.staff_reminders r where r.conversation_id = v.id), '[]'),
    'history', coalesce((select jsonb_agg(jsonb_build_object('action', l.action, 'at', l.created_at, 'by', private.staff_name(l.actor_id),
                  'details', l.details) order by l.created_at desc)
                from public.audit_log l where l.entity_type = 'conversation' and l.entity_id = v.id::text), '[]'));
end $$;
revoke all on function public.admin_rishta_detail(uuid) from public, anon;
grant execute on function public.admin_rishta_detail(uuid) to authenticated;

-- ------------------------------------------------------------------ meetings ----
create or replace function public.admin_meetings(p_from date default null, p_to date default null, p_status text default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_from timestamptz := coalesce(p_from, (now() at time zone 'Asia/Karachi')::date - 7)::timestamp at time zone 'Asia/Karachi';
  v_to timestamptz := (coalesce(p_to, (now() at time zone 'Asia/Karachi')::date + 60) + 1)::timestamp at time zone 'Asia/Karachi';
begin
  perform private.require_staff(array['matchmaker']::public.staff_role[]);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', mt.id, 'conversation_id', mt.conversation_id, 'type', mt.meeting_type, 'when', mt.scheduled_for,
      'status', mt.status, 'location', mt.location, 'video_link', mt.video_link, 'notes', mt.notes, 'outcome', mt.outcome_note,
      'a', private.profile_label(cv.profile_a), 'b', private.profile_label(cv.profile_b), 'stage', cv.stage,
      'proposed_by', case when mt.arranged_by is not null then 'Zaujyn · ' || coalesce(private.staff_name(mt.arranged_by), 'staff')
                          else (select p.first_name from public.profiles p where p.id = mt.proposed_by_profile_id) end,
      'created_at', mt.created_at) order by mt.scheduled_for)
    from public.meetings mt join public.conversations cv on cv.id = mt.conversation_id
   where mt.scheduled_for >= v_from and mt.scheduled_for < v_to
     and (nullif(p_status, '') is null or mt.status::text = p_status)), '[]');
end $$;
revoke all on function public.admin_meetings(date, date, text) from public, anon;
grant execute on function public.admin_meetings(date, date, text) to authenticated;

create or replace function public.admin_arrange_meeting(p_conversation uuid, p_type public.meeting_type, p_when timestamptz,
                                                        p_location text default null, p_video_link text default null,
                                                        p_notes text default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.conversations; v_id uuid;
begin
  perform private.require_staff(array['matchmaker']::public.staff_role[]);
  select * into v from public.conversations where id = p_conversation for update;
  if v.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v.closed_at is not null then raise exception 'invalid_state' using errcode = 'P0001', hint = 'This rishta is closed.'; end if;
  if p_when <= now() then raise exception 'invalid_input' using errcode = '22023', hint = 'Meeting time must be in the future.'; end if;
  insert into public.meetings (conversation_id, proposed_by_profile_id, meeting_type, scheduled_for, location, video_link, notes,
                               status, responded_at, arranged_by)
  values (p_conversation, v.profile_a, p_type, p_when, nullif(trim(coalesce(p_location, '')), ''),
          nullif(trim(coalesce(p_video_link, '')), ''), nullif(trim(coalesce(p_notes, '')), ''), 'scheduled', now(), auth.uid())
  returning id into v_id;
  update public.conversations set stage = 'meeting_planned' where id = p_conversation and stage = 'chatting';
  perform private.post_system_message(p_conversation, 'meeting_scheduled',
    jsonb_build_object('meeting_id', v_id, 'meeting_type', p_type, 'scheduled_for', p_when, 'by_staff', true));
  perform private.notify_profile(v.profile_a, 'meeting_scheduled', jsonb_build_object('meeting_id', v_id, 'conversation_id', p_conversation));
  perform private.notify_profile(v.profile_b, 'meeting_scheduled', jsonb_build_object('meeting_id', v_id, 'conversation_id', p_conversation));
  perform private.log_audit('meeting_arranged', 'conversation', p_conversation::text,
    jsonb_build_object('meeting_id', v_id, 'type', p_type, 'when', p_when, 'profiles', jsonb_build_array(v.profile_a, v.profile_b)));
  return v_id;
end $$;
revoke all on function public.admin_arrange_meeting(uuid, public.meeting_type, timestamptz, text, text, text) from public, anon;
grant execute on function public.admin_arrange_meeting(uuid, public.meeting_type, timestamptz, text, text, text) to authenticated;

-- Change a meeting: new time / place, mark it done (with what happened), or cancel it.
create or replace function public.admin_update_meeting(p_meeting uuid, p_status public.meeting_status default null,
                                                       p_when timestamptz default null, p_outcome text default null,
                                                       p_location text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.meetings; v public.conversations; v_changes jsonb := '{}';
begin
  perform private.require_staff(array['matchmaker']::public.staff_role[]);
  select * into m from public.meetings where id = p_meeting for update;
  if m.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into v from public.conversations where id = m.conversation_id;
  if p_status is not null and p_status not in ('scheduled', 'cancelled', 'completed') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_when is not null and p_when <> m.scheduled_for then
    if p_when <= now() then raise exception 'invalid_input' using errcode = '22023', hint = 'Meeting time must be in the future.'; end if;
    v_changes := v_changes || jsonb_build_object('when', jsonb_build_array(m.scheduled_for, p_when));
  end if;
  if p_status is not null and p_status <> m.status then v_changes := v_changes || jsonb_build_object('status', jsonb_build_array(m.status, p_status)); end if;
  if p_location is not null and p_location is distinct from m.location then v_changes := v_changes || jsonb_build_object('location', jsonb_build_array(m.location, p_location)); end if;
  if p_outcome is not null and p_outcome is distinct from m.outcome_note then v_changes := v_changes || jsonb_build_object('outcome', jsonb_build_array(m.outcome_note, p_outcome)); end if;
  if v_changes = '{}' then return; end if;
  update public.meetings
     set status = coalesce(p_status, status), scheduled_for = coalesce(p_when, scheduled_for),
         location = coalesce(nullif(trim(p_location), ''), location), outcome_note = coalesce(nullif(trim(p_outcome), ''), outcome_note),
         responded_at = coalesce(responded_at, now()), updated_at = now()
   where id = p_meeting;
  if p_status is not null and p_status <> m.status then
    perform private.post_system_message(m.conversation_id, 'meeting_' || p_status::text, jsonb_build_object('meeting_id', p_meeting, 'by_staff', true));
  end if;
  if (p_status is not null and p_status <> m.status and p_status in ('cancelled', 'scheduled')) or v_changes ? 'when' or v_changes ? 'location' then
    perform private.notify_profile(v.profile_a, 'meeting_changed', jsonb_build_object('meeting_id', p_meeting, 'conversation_id', v.id));
    perform private.notify_profile(v.profile_b, 'meeting_changed', jsonb_build_object('meeting_id', p_meeting, 'conversation_id', v.id));
  end if;
  perform private.log_audit('meeting_updated', 'conversation', v.id::text, jsonb_build_object('meeting_id', p_meeting, 'changes', v_changes));
end $$;
revoke all on function public.admin_update_meeting(uuid, public.meeting_status, timestamptz, text, text) from public, anon;
grant execute on function public.admin_update_meeting(uuid, public.meeting_status, timestamptz, text, text) to authenticated;

-- ------------------------------------------------------------------ messages to members ----
-- One member, ticked members (up to 200), or a group chosen with the members-list filters (owner only, up to 5,000).
-- The message appears in the app for everyone who can log in to the profile (owner and family). Bureau clients
-- without a login are counted but not reached; the bureau is told instead.
create or replace function public.admin_send_message(p_title text, p_body text, p_profiles uuid[] default null,
                                                     p_filters jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ids uuid[]; v_page jsonb; v_offset int := 0; v_total int; v_id uuid; v_msg uuid; v_reached int := 0; v_audience text;
begin
  perform private.require_staff(array['matchmaker']::public.staff_role[]);
  if char_length(trim(coalesce(p_title, ''))) < 2 or char_length(trim(coalesce(p_body, ''))) < 2 then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Write a title and a message.';
  end if;
  if private.contains_contact_info(p_body) and not private.is_super_admin() then
    raise exception 'contact_info_not_allowed' using errcode = 'P0001';
  end if;
  if p_filters is not null then
    if not private.is_super_admin() then raise exception 'not_authorized' using errcode = '42501'; end if;
    v_audience := 'group'; v_ids := '{}';
    loop
      v_page := public.admin_search_members(p_filters, 'newest', 200, v_offset, false);
      v_total := (v_page ->> 'total')::int;
      v_ids := v_ids || coalesce((select array_agg((e ->> 'id')::uuid) from jsonb_array_elements(v_page -> 'items') e), '{}');
      v_offset := v_offset + 200;
      exit when v_offset >= v_total or v_offset >= 5000;
    end loop;
  else
    v_ids := (select array_agg(distinct x) from unnest(coalesce(p_profiles, '{}')) x);
    if v_ids is null or cardinality(v_ids) = 0 then raise exception 'invalid_input' using errcode = '22023', hint = 'Choose who gets the message.'; end if;
    if cardinality(v_ids) > 200 then raise exception 'invalid_input' using errcode = '22023', hint = 'At most 200 at a time.'; end if;
    v_audience := case when cardinality(v_ids) = 1 then 'one' else 'ticked' end;
  end if;
  if cardinality(v_ids) = 0 then raise exception 'invalid_input' using errcode = '22023', hint = 'No members match.'; end if;

  insert into public.staff_messages (title, body, audience, filters, profiles, sent_by)
  values (trim(p_title), trim(p_body), v_audience, p_filters, cardinality(v_ids), auth.uid()) returning id into v_msg;
  foreach v_id in array v_ids loop
    if not exists (select 1 from public.profiles where id = v_id and status <> 'deleted') then continue; end if;
    perform private.notify_profile(v_id, 'staff_message', jsonb_build_object('message_id', v_msg, 'title', trim(p_title), 'body', trim(p_body)));
    if exists (select 1 from public.profiles where id = v_id and owner_user_id is not null) then v_reached := v_reached + 1; end if;
  end loop;
  update public.staff_messages set reached = v_reached where id = v_msg;
  perform private.log_audit('staff_message_sent', 'staff_message', v_msg::text,
    jsonb_build_object('title', trim(p_title), 'audience', v_audience, 'profiles', cardinality(v_ids), 'reached', v_reached,
                       'profile_id', case when cardinality(v_ids) = 1 then v_ids[1] end));
  return jsonb_build_object('message_id', v_msg, 'profiles', cardinality(v_ids), 'reached', v_reached);
end $$;
revoke all on function public.admin_send_message(text, text, uuid[], jsonb) from public, anon;
grant execute on function public.admin_send_message(text, text, uuid[], jsonb) to authenticated;

create or replace function public.admin_message_history(p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_staff(array['matchmaker']::public.staff_role[]);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', m.id, 'title', m.title, 'body', m.body, 'audience', m.audience, 'filters', m.filters, 'profiles', m.profiles,
      'reached', m.reached, 'by', private.staff_name(m.sent_by), 'at', m.created_at,
      'read', (select count(*) from public.notifications n where n.type = 'staff_message'
                 and n.data ->> 'message_id' = m.id::text and n.user_id is not null and n.read_at is not null),
      'to', case when m.audience = 'one' then (select private.profile_label(n.profile_id) from public.notifications n
                   where n.type = 'staff_message' and n.data ->> 'message_id' = m.id::text limit 1) end)
      order by m.created_at desc)
    from (select * from public.staff_messages order by created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) m), '[]');
end $$;
revoke all on function public.admin_message_history(int) from public, anon;
grant execute on function public.admin_message_history(int) to authenticated;

-- ------------------------------------------------------------------ reminders ----
create or replace function public.admin_staff_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_staff(null);
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', s.display_name, 'role', s.role) order by s.display_name)
                     from public.staff_members s where s.is_active), '[]');
end $$;
revoke all on function public.admin_staff_list() from public, anon;
grant execute on function public.admin_staff_list() to authenticated;

create or replace function private.reminder_row(r public.staff_reminders) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', r.id, 'title', r.title, 'note', r.note, 'due_at', r.due_at, 'done_at', r.done_at,
    'done_by', private.staff_name(r.done_by), 'assigned_to', r.assigned_to, 'assigned_name', private.staff_name(r.assigned_to),
    'created_by', private.staff_name(r.created_by), 'created_at', r.created_at,
    'overdue', r.done_at is null and r.due_at < now(),
    'profile', case when r.profile_id is not null then private.profile_label(r.profile_id) end,
    'conversation', case when r.conversation_id is not null then (select jsonb_build_object('id', cv.id, 'stage', cv.stage,
                      'a', private.profile_label(cv.profile_a), 'b', private.profile_label(cv.profile_b))
                      from public.conversations cv where cv.id = r.conversation_id) end,
    'bureau', case when r.bureau_id is not null then (select jsonb_build_object('id', b.id, 'name', b.name) from public.bureaus b where b.id = r.bureau_id) end)
$$;
revoke all on function private.reminder_row(public.staff_reminders) from public, anon, authenticated;

create or replace function public.admin_add_reminder(p_title text, p_due timestamptz, p_note text default null,
                                                     p_profile uuid default null, p_conversation uuid default null,
                                                     p_bureau uuid default null, p_assign_to uuid default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_to uuid := coalesce(p_assign_to, auth.uid());
begin
  perform private.require_staff(null);
  if char_length(trim(coalesce(p_title, ''))) < 2 or p_due is null then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Write what to do and when.';
  end if;
  if not exists (select 1 from public.staff_members where user_id = v_to and is_active) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Choose a staff member.';
  end if;
  if p_bureau is not null and not private.is_super_admin() then raise exception 'not_authorized' using errcode = '42501'; end if;
  insert into public.staff_reminders (title, note, due_at, profile_id, conversation_id, bureau_id, assigned_to, created_by)
  values (trim(p_title), nullif(trim(coalesce(p_note, '')), ''), p_due, p_profile, p_conversation, p_bureau, v_to, auth.uid())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.admin_add_reminder(text, timestamptz, text, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.admin_add_reminder(text, timestamptz, text, uuid, uuid, uuid, uuid) to authenticated;

-- p_scope: mine (given to me or made by me) | all (super admin). p_status: open | done | all.
create or replace function public.admin_reminders(p_scope text default 'mine', p_status text default 'open',
                                                  p_profile uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_all boolean;
begin
  perform private.require_staff(null);
  v_all := p_scope = 'all' and private.is_super_admin();
  return coalesce((select jsonb_agg(private.reminder_row(r) order by
                       case when r.done_at is null then 0 else 1 end, case when r.done_at is null then r.due_at end, r.done_at desc)
    from (select * from public.staff_reminders r
           where (v_all or r.assigned_to = auth.uid() or r.created_by = auth.uid())
             and (p_profile is null or r.profile_id = p_profile)
             and (coalesce(p_status, 'open') = 'all' or (p_status = 'open' and r.done_at is null)
                  or (p_status = 'done' and r.done_at is not null and r.done_at >= now() - interval '60 days'))
           order by r.due_at limit 500) r), '[]');
end $$;
revoke all on function public.admin_reminders(text, text, uuid) from public, anon;
grant execute on function public.admin_reminders(text, text, uuid) to authenticated;

create or replace function private.reminder_editable(p_id uuid) returns public.staff_reminders
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.staff_reminders;
begin
  select * into r from public.staff_reminders where id = p_id for update;
  if r.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not (private.is_super_admin() or r.assigned_to = auth.uid() or r.created_by = auth.uid()) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return r;
end $$;
revoke all on function private.reminder_editable(uuid) from public, anon, authenticated;

create or replace function public.admin_update_reminder(p_id uuid, p_done boolean default null, p_due timestamptz default null,
                                                        p_title text default null, p_note text default null,
                                                        p_assign_to uuid default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.staff_reminders;
begin
  perform private.require_staff(null);
  r := private.reminder_editable(p_id);
  if p_assign_to is not null and not exists (select 1 from public.staff_members where user_id = p_assign_to and is_active) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Choose a staff member.';
  end if;
  if p_title is not null and char_length(trim(p_title)) < 2 then raise exception 'invalid_input' using errcode = '22023'; end if;
  update public.staff_reminders
     set done_at = case when p_done is null then done_at when p_done then coalesce(done_at, now()) else null end,
         done_by = case when p_done is null then done_by when p_done then coalesce(done_by, auth.uid()) else null end,
         due_at = coalesce(p_due, due_at), title = coalesce(nullif(trim(p_title), ''), title),
         note = case when p_note is null then note else nullif(trim(p_note), '') end,
         assigned_to = coalesce(p_assign_to, assigned_to)
   where id = p_id;
end $$;
revoke all on function public.admin_update_reminder(uuid, boolean, timestamptz, text, text, uuid) from public, anon;
grant execute on function public.admin_update_reminder(uuid, boolean, timestamptz, text, text, uuid) to authenticated;

create or replace function public.admin_delete_reminder(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.require_staff(null);
  perform private.reminder_editable(p_id);
  delete from public.staff_reminders where id = p_id;
end $$;
revoke all on function public.admin_delete_reminder(uuid) from public, anon;
grant execute on function public.admin_delete_reminder(uuid) to authenticated;
