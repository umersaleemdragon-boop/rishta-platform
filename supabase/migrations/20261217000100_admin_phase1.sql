-- Staff panel phase 1: a full member page (photos of every status, verifications, payments, plans,
-- interests, chats, meetings, number views, reports, guardians and a history of every change),
-- staff controls (edit any field with a reason, block / unblock login, move to another bureau,
-- delete forever), photo controls (display picture, remove, send back to checking), "Done" lists
-- with Undo for profile approvals, photos, CNIC / interview checks and WhatsApp phone checks, and a
-- photo library.

-- ---------------------------------------------------------------- history ----
-- Every change to a profile from now on is written to audit_log (old and new value per field).
-- Noise columns that change on their own are skipped.

create or replace function private.jsonb_changes(p_old jsonb, p_new jsonb, p_skip text[])
returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select coalesce(jsonb_object_agg(n.key, jsonb_build_array(p_old -> n.key, n.value)), '{}'::jsonb)
    from jsonb_each(p_new) n
   where not (n.key = any (p_skip))
     and (p_old -> n.key) is distinct from n.value;
$$;
revoke all on function private.jsonb_changes(jsonb, jsonb, text[]) from public, anon, authenticated;

create or replace function private.profile_history() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_changes jsonb;
  v_reason text := nullif(current_setting('app.edit_reason', true), '');
begin
  if tg_op = 'INSERT' then
    perform private.log_audit('profile_created', 'profile', new.id::text,
      jsonb_build_object('source', new.source, 'managed_by', new.managed_by, 'bureau_id', new.bureau_id,
                         'by_staff', private.is_staff()));
    return new;
  end if;
  v_changes := private.jsonb_changes(to_jsonb(old), to_jsonb(new),
    array['updated_at', 'last_active_at', 'completeness', 'photos_public_changed_by', 'photos_public_changed_at',
          'listing_consent_by', 'listing_consent_at', 'approved_by']);
  -- staff review buttons (approve, suspend, verify, move bureau ...) log their own entry
  if private.is_staff() and v_reason is null then
    v_changes := v_changes - 'status' - 'verification_level' - 'approved_at' - 'review_note' - 'bureau_id';
  end if;
  if v_changes <> '{}'::jsonb then
    perform private.log_audit('profile_edited', 'profile', new.id::text,
      jsonb_build_object('changes', v_changes, 'by_staff', private.is_staff(), 'reason', v_reason));
  end if;
  return new;
end $$;
revoke all on function private.profile_history() from public, anon, authenticated;

drop trigger if exists profiles_history on public.profiles;
create trigger profiles_history after insert or update on public.profiles
  for each row execute function private.profile_history();

create or replace function private.profile_private_history() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_changes jsonb;
begin
  v_changes := private.jsonb_changes(to_jsonb(old), to_jsonb(new), array['updated_at', 'cnic_hash']);
  if new.cnic_hash is distinct from old.cnic_hash then
    v_changes := v_changes || jsonb_build_object('cnic',
      jsonb_build_array(case when old.cnic_hash is null then null else 'linked' end,
                        case when new.cnic_hash is null then null else 'linked' end));
  end if;
  if v_changes <> '{}'::jsonb then
    perform private.log_audit('private_edited', 'profile', new.profile_id::text,
      jsonb_build_object('changes', v_changes, 'by_staff', private.is_staff(),
                         'reason', nullif(current_setting('app.edit_reason', true), '')));
  end if;
  return new;
end $$;
revoke all on function private.profile_private_history() from public, anon, authenticated;

drop trigger if exists profile_private_history on public.profile_private;
create trigger profile_private_history after update on public.profile_private
  for each row execute function private.profile_private_history();

create or replace function private.member_item_history() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_table_name = 'profile_photos' then
    if tg_op = 'INSERT' then
      perform private.log_audit('photo_uploaded', 'photo', new.id::text,
        jsonb_build_object('profile_id', new.profile_id, 'path', new.storage_path, 'by_staff', private.is_staff()));
      return new;
    else
      perform private.log_audit('photo_deleted', 'photo', old.id::text,
        jsonb_build_object('profile_id', old.profile_id, 'path', old.storage_path, 'status', old.status,
                           'by_staff', private.is_staff()));
      return old;
    end if;
  elsif tg_table_name = 'verification_requests' then
    if new.status = 'pending' then
      perform private.log_audit('verification_submitted', 'verification_request', new.id::text,
        jsonb_build_object('profile_id', new.profile_id, 'level', new.level, 'mode', new.interview_mode));
    end if;
  elsif tg_table_name = 'payments' then
    perform private.log_audit('payment_submitted', 'payment', new.id::text,
      jsonb_build_object('profile_id', new.profile_id, 'plan', new.plan_id, 'amount', new.amount_pkr, 'method', new.method));
  elsif tg_table_name = 'phone_verifications' then
    perform private.log_audit('phone_check_requested', 'profile', new.profile_id::text,
      jsonb_build_object('request', new.id));
  end if;
  return new;
end $$;
revoke all on function private.member_item_history() from public, anon, authenticated;

drop trigger if exists profile_photos_history on public.profile_photos;
create trigger profile_photos_history after insert or delete on public.profile_photos
  for each row execute function private.member_item_history();
drop trigger if exists verification_requests_history on public.verification_requests;
create trigger verification_requests_history after insert on public.verification_requests
  for each row execute function private.member_item_history();
drop trigger if exists payments_history on public.payments;
create trigger payments_history after insert on public.payments
  for each row execute function private.member_item_history();
drop trigger if exists phone_verifications_history on public.phone_verifications;
create trigger phone_verifications_history after insert on public.phone_verifications
  for each row execute function private.member_item_history();

create index if not exists audit_log_entity_idx on public.audit_log (entity_type, entity_id, created_at desc);
create index if not exists audit_log_profile_detail_idx on public.audit_log ((details ->> 'profile_id'), created_at desc)
  where details ? 'profile_id';

-- ------------------------------------------------------ verification level ----
-- Works the badge out again from what is still approved (used by Undo). Only ever lowers it.
create or replace function private.recompute_verification_level(p_profile uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_level public.verification_level;
begin
  select case
    when exists (select 1 from public.verification_requests where profile_id = p_profile and level = 'bureau' and status = 'approved')
      then 'bureau'
    when exists (select 1 from public.verification_requests where profile_id = p_profile and level = 'cnic' and status = 'approved')
      then 'cnic'
    when exists (select 1 from public.phone_verifications v join public.profile_private pp on pp.profile_id = v.profile_id
                  where v.profile_id = p_profile and v.status = 'verified'
                    and v.phone_digits = private.phone_digits(pp.contact_phone))
      or exists (select 1 from public.profiles p join public.app_users u on u.id = p.owner_user_id
                  where p.id = p_profile and p.approved_at is not null and u.phone_verified_at is not null)
      then 'phone'
    else 'none' end::public.verification_level
  into v_level;
  perform set_config('app.trusted', 'on', true);
  update public.profiles set verification_level = least(verification_level, v_level) where id = p_profile;
  perform set_config('app.trusted', 'off', true);
end $$;
revoke all on function private.recompute_verification_level(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------ helpers ----
create or replace function private.staff_name(p_user uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select display_name from public.staff_members where user_id = p_user),
                  (select full_name from public.app_users where id = p_user),
                  (select email from public.app_users where id = p_user));
$$;
revoke all on function private.staff_name(uuid) from public, anon, authenticated;

create or replace function private.profile_label(p_profile uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', p.id, 'code', p.public_code, 'name', p.first_name, 'gender', p.gender,
                            'city', p.city, 'status', p.status)
    from public.profiles p where p.id = p_profile;
$$;
revoke all on function private.profile_label(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------- member page ----
create or replace function public.admin_member_overview(p_profile uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  p public.profiles;
  v_super boolean := private.is_super_admin();
  -- login email / phone and private details: owner only (other staff use "Reveal", which is logged)
  v_contact boolean := private.is_super_admin();
  v_money boolean := private.has_staff_role(array['accountant']::public.staff_role[]);
  v_docs boolean := private.has_staff_role(array['verifier']::public.staff_role[]);
  v_user public.app_users;
  v_auth record;
  v_ids text[];
begin
  if not private.is_staff() then raise exception 'not_authorized' using errcode = '42501'; end if;
  select * into p from public.profiles where id = p_profile;
  if p.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into v_user from public.app_users where id = p.owner_user_id;
  select last_sign_in_at, banned_until into v_auth from auth.users where id = p.owner_user_id;

  -- every id whose history belongs to this profile
  v_ids := array[p_profile::text]
    || coalesce((select array_agg(id::text) from public.profile_photos where profile_id = p_profile), '{}')
    || coalesce((select array_agg(id::text) from public.verification_requests where profile_id = p_profile), '{}')
    || coalesce((select array_agg(id::text) from public.payments where profile_id = p_profile), '{}');

  return jsonb_build_object(
    'can', jsonb_build_object('super', v_super, 'contact', v_contact, 'money', v_money, 'docs', v_docs,
                              'edit', private.has_staff_role(array['verifier', 'matchmaker']::public.staff_role[]),
                              'own_bureau', p_profile in (select public.staff_own_profile_ids())),
    'account', jsonb_build_object(
      'user_id', p.owner_user_id,
      'name', v_user.full_name,
      'email', case when v_contact then v_user.email end,
      'phone', case when v_contact then v_user.phone end,
      'phone_verified_at', v_user.phone_verified_at,
      'joined_at', v_user.created_at,
      'last_sign_in_at', v_auth.last_sign_in_at,
      'blocked', coalesce(v_user.is_banned, false) or coalesce(v_auth.banned_until > now(), false),
      'is_staff', exists (select 1 from public.staff_members where user_id = p.owner_user_id and is_active),
      'other_profiles', coalesce((select jsonb_agg(private.profile_label(o.id) order by o.created_at)
                                    from public.profiles o where o.owner_user_id = p.owner_user_id and o.id <> p_profile), '[]')),
    'origin', jsonb_build_object(
      'source', p.source, 'managed_by', p.managed_by, 'manager_relation', p.manager_relation,
      'created_at', p.created_at, 'approved_at', p.approved_at, 'approved_by', private.staff_name(p.approved_by),
      'bureau', (select jsonb_build_object('id', b.id, 'name', b.name, 'city', b.city, 'is_platform', b.is_platform)
                   from public.bureaus b where b.id = p.bureau_id),
      'listing_consent', p.listing_consent, 'photos_public', p.photos_public,
      'created_by', (select private.staff_name(a.actor_id) from public.audit_log a
                      where a.entity_type = 'profile' and a.entity_id = p_profile::text and a.action = 'profile_created' limit 1)),
    'guardians', coalesce((select jsonb_agg(jsonb_build_object('user_id', g.user_id, 'relation', g.relation,
                                    'name', u.full_name, 'email', case when v_contact then u.email end, 'since', g.created_at)
                                    order by g.created_at)
                             from public.profile_guardians g left join public.app_users u on u.id = g.user_id
                            where g.profile_id = p_profile), '[]'),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', ph.id, 'path', ph.storage_path, 'status', ph.status,
                                  'is_display', ph.is_display, 'created_at', ph.created_at, 'reviewed_at', ph.reviewed_at,
                                  'reviewed_by', private.staff_name(ph.reviewed_by)) order by ph.sort_order, ph.created_at)
                          from public.profile_photos ph where ph.profile_id = p_profile), '[]'),
    'verifications', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'level', v.level, 'status', v.status,
                                  'created_at', v.created_at, 'reviewed_at', v.reviewed_at, 'reviewed_by', private.staff_name(v.reviewed_by),
                                  'note', v.reviewer_note, 'mode', v.interview_mode, 'request_note', v.request_note,
                                  'contact_phone', case when v_docs then v.contact_phone end,
                                  'submitted_by', private.staff_name(v.submitted_by),
                                  'cnic_front_path', case when v_docs then v.cnic_front_path end,
                                  'cnic_back_path', case when v_docs then v.cnic_back_path end,
                                  'selfie_path', case when v_docs then v.selfie_path end) order by v.created_at desc)
                                from public.verification_requests v where v.profile_id = p_profile), '[]'),
    'phone_checks', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'status', v.status, 'created_at', v.created_at,
                                 'decided_at', v.decided_at, 'decided_by', private.staff_name(v.decided_by), 'note', v.note,
                                 'phone', case when v_docs then v.phone_digits end) order by v.created_at desc)
                               from public.phone_verifications v where v.profile_id = p_profile), '[]'),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'plan', x.plan_id, 'amount', x.amount_pkr,
                             'method', x.method, 'ref', x.transaction_ref, 'status', x.status, 'created_at', x.created_at,
                             'paid_on', x.paid_on, 'reviewed_at', x.reviewed_at, 'reviewed_by', private.staff_name(x.reviewed_by),
                             'rejection_reason', x.rejection_reason,
                             'receipt_path', case when v_money then x.receipt_path end) order by x.created_at desc)
                           from public.payments x where x.profile_id = p_profile), '[]'),
    'subscriptions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'plan', s.plan_id, 'starts_at', s.starts_at,
                                  'ends_at', s.ends_at, 'cancelled_at', s.cancelled_at, 'note', s.note,
                                  'granted_by', private.staff_name(s.granted_by), 'paid', s.payment_id is not null)
                                  order by s.starts_at desc)
                                from public.subscriptions s where s.profile_id = p_profile), '[]'),
    'interests', jsonb_build_object(
      'sent', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'other', private.profile_label(i.receiver_profile_id),
                           'status', i.status, 'created_at', i.created_at, 'responded_at', i.responded_at) order by i.created_at desc)
                         from (select * from public.interests where sender_profile_id = p_profile order by created_at desc limit 100) i), '[]'),
      'received', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'other', private.profile_label(i.sender_profile_id),
                               'status', i.status, 'created_at', i.created_at, 'responded_at', i.responded_at) order by i.created_at desc)
                             from (select * from public.interests where receiver_profile_id = p_profile order by created_at desc limit 100) i), '[]'),
      'sent_total', (select count(*) from public.interests where sender_profile_id = p_profile),
      'received_total', (select count(*) from public.interests where receiver_profile_id = p_profile)),
    'chats', coalesce((select jsonb_agg(jsonb_build_object('id', c.id,
                          'other', private.profile_label(case when c.profile_a = p_profile then c.profile_b else c.profile_a end),
                          'stage', c.stage, 'created_at', c.created_at, 'last_message_at', c.last_message_at, 'closed_at', c.closed_at,
                          'messages', (select count(*) from public.messages m where m.conversation_id = c.id))
                          order by coalesce(c.last_message_at, c.created_at) desc)
                        from public.conversations c where p_profile in (c.profile_a, c.profile_b)), '[]'),
    'meetings', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'type', m.meeting_type, 'status', m.status,
                             'scheduled_for', m.scheduled_for, 'outcome', m.outcome_note, 'created_at', m.created_at,
                             'other', private.profile_label(case when c.profile_a = p_profile then c.profile_b else c.profile_a end))
                             order by coalesce(m.scheduled_for, m.created_at) desc)
                           from public.meetings m join public.conversations c on c.id = m.conversation_id
                          where p_profile in (c.profile_a, c.profile_b)), '[]'),
    'number_views', jsonb_build_object(
      'viewed', coalesce((select jsonb_agg(jsonb_build_object('other', private.profile_label(n.owner_profile_id), 'at', n.created_at)
                             order by n.created_at desc)
                           from (select * from public.number_views where viewer_profile_id = p_profile order by created_at desc limit 100) n), '[]'),
      'viewed_by', coalesce((select jsonb_agg(jsonb_build_object('other', private.profile_label(n.viewer_profile_id), 'at', n.created_at)
                                order by n.created_at desc)
                              from (select * from public.number_views where owner_profile_id = p_profile order by created_at desc limit 100) n), '[]'),
      'viewed_total', (select count(*) from public.number_views where viewer_profile_id = p_profile),
      'viewed_by_total', (select count(*) from public.number_views where owner_profile_id = p_profile)),
    'reports', jsonb_build_object(
      'about', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'other', private.profile_label(r.reporter_profile_id),
                            'reason', r.reason, 'details', r.details, 'status', r.status, 'created_at', r.created_at,
                            'handled_by', private.staff_name(r.handled_by), 'resolution', r.resolution_note) order by r.created_at desc)
                          from public.reports r where r.reported_profile_id = p_profile), '[]'),
      'by', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'other', private.profile_label(r.reported_profile_id),
                         'reason', r.reason, 'details', r.details, 'status', r.status, 'created_at', r.created_at,
                         'handled_by', private.staff_name(r.handled_by), 'resolution', r.resolution_note) order by r.created_at desc)
                       from public.reports r where r.reporter_profile_id = p_profile), '[]')),
    'history', coalesce((select jsonb_agg(h.j order by h.created_at desc) from (
        select a.created_at, jsonb_build_object('id', a.id, 'at', a.created_at, 'action', a.action, 'entity', a.entity_type,
                 'by', private.staff_name(a.actor_id),
                 'by_owner', a.actor_id = p.owner_user_id,
                 'details', case when a.action = 'private_edited' and not v_contact then jsonb_build_object('hidden', true)
                                 else a.details end) j
          from public.audit_log a
         where (a.entity_id = any (v_ids) and a.entity_type in ('profile', 'photo', 'verification_request', 'payment'))
            or a.details ->> 'profile_id' = p_profile::text
            or (a.entity_type = 'user' and a.entity_id = p.owner_user_id::text)
         order by a.created_at desc limit 300) h), '[]')
  );
end $$;
revoke all on function public.admin_member_overview(uuid) from public, anon;
grant execute on function public.admin_member_overview(uuid) to authenticated;

-- ------------------------------------------------------- staff controls ----
create or replace function public.admin_update_profile(p_profile uuid, p_fields jsonb, p_private jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_allowed text[] := array['first_name', 'gender', 'date_of_birth', 'marital_status', 'children_count', 'height_cm',
    'religion', 'sect', 'caste', 'mother_tongue', 'city', 'country', 'willing_to_relocate', 'education_level',
    'degree_title', 'institution', 'profession', 'monthly_income_pkr', 'religiosity', 'is_hafiz', 'smokes', 'about',
    'father_occupation', 'mother_occupation', 'brothers_count', 'sisters_count', 'married_siblings', 'family_type',
    'house_ownership', 'house_size', 'socioeconomic_class', 'family_about', 'contact_policy', 'manager_relation',
    'managed_by', 'is_featured', 'show_number_to_premium'];
  v_private_allowed text[] := array['last_name', 'contact_phone', 'whatsapp_number', 'email', 'address'];
  v_key text;
  v_sets text;
begin
  perform private.require_staff(array['verifier', 'matchmaker']::public.staff_role[]);
  perform private.assert_not_own_bureau(p_profile);
  if not exists (select 1 from public.profiles where id = p_profile) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Write why you are changing this.';
  end if;
  p_fields := coalesce(p_fields, '{}'::jsonb);
  p_private := coalesce(p_private, '{}'::jsonb);
  if jsonb_typeof(p_fields) <> 'object' or jsonb_typeof(p_private) <> 'object' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_fields) loop
    if not v_key = any (v_allowed) then
      raise exception 'invalid_input' using errcode = '22023', hint = format('%s cannot be changed here.', v_key);
    end if;
  end loop;
  for v_key in select jsonb_object_keys(p_private) loop
    if not v_key = any (v_private_allowed) then
      raise exception 'invalid_input' using errcode = '22023', hint = format('%s cannot be changed here.', v_key);
    end if;
  end loop;
  perform set_config('app.edit_reason', left(trim(p_reason), 500), true);
  if p_fields <> '{}'::jsonb then
    select string_agg(format('%1$I = (jsonb_populate_record(null::public.profiles, $1)).%1$I', k), ', ')
      into v_sets from jsonb_object_keys(p_fields) k;
    execute format('update public.profiles set %s where id = $2', v_sets) using p_fields, p_profile;
  end if;
  if p_private <> '{}'::jsonb then
    insert into public.profile_private (profile_id) values (p_profile) on conflict (profile_id) do nothing;
    select string_agg(format('%1$I = (jsonb_populate_record(null::public.profile_private, $1)).%1$I', k), ', ')
      into v_sets from jsonb_object_keys(p_private) k;
    execute format('update public.profile_private set %s where profile_id = $2', v_sets) using p_private, p_profile;
  end if;
  perform set_config('app.edit_reason', '', true);
end $$;
revoke all on function public.admin_update_profile(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.admin_update_profile(uuid, jsonb, jsonb, text) to authenticated;

-- Blocks (or unblocks) a member's login. Signs them out of every device. Super admin only.
create or replace function public.admin_set_login_blocked(p_user uuid, p_blocked boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not private.is_super_admin() then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_user = (select auth.uid()) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'You cannot block yourself.';
  end if;
  if p_blocked and exists (select 1 from public.staff_members where user_id = p_user and is_active) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Remove this person from the staff team first.';
  end if;
  if not exists (select 1 from public.app_users where id = p_user) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.app_users set is_banned = p_blocked where id = p_user;
  update auth.users set banned_until = case when p_blocked then now() + interval '100 years' end where id = p_user;
  if p_blocked then
    delete from auth.refresh_tokens where user_id = p_user::text;
    delete from auth.sessions where user_id = p_user;
  end if;
  perform private.log_audit(case when p_blocked then 'login_blocked' else 'login_unblocked' end, 'user', p_user::text,
                            jsonb_build_object('reason', p_reason));
end $$;
revoke all on function public.admin_set_login_blocked(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_login_blocked(uuid, boolean, text) to authenticated;

create or replace function public.admin_move_profile_bureau(p_profile uuid, p_bureau uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.profiles;
begin
  if not private.is_super_admin() then raise exception 'not_authorized' using errcode = '42501'; end if;
  select * into p from public.profiles where id = p_profile for update;
  if p.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p.source <> 'bureau_offline' then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Only profiles made by a bureau belong to a bureau.';
  end if;
  if p_bureau is null or not exists (select 1 from public.bureaus where id = p_bureau) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p.bureau_id is not distinct from p_bureau then return; end if;
  update public.profiles set bureau_id = p_bureau where id = p_profile;
  perform private.log_audit('profile_moved', 'profile', p_profile::text,
    jsonb_build_object('from', (select name from public.bureaus where id = p.bureau_id),
                       'to', (select name from public.bureaus where id = p_bureau), 'reason', p_reason));
end $$;
revoke all on function public.admin_move_profile_bureau(uuid, uuid, text) from public, anon;
grant execute on function public.admin_move_profile_bureau(uuid, uuid, text) to authenticated;

-- Deletes a profile for good (it must already be in the deleted list and have no payments).
-- Returns the file paths so the app can remove the photos and CNIC pictures from storage.
-- A copy of the profile is kept in the activity log.
create or replace function public.admin_delete_profile_forever(p_profile uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p public.profiles;
  v_photos text[];
  v_docs text[];
begin
  if not private.is_super_admin() then raise exception 'not_authorized' using errcode = '42501'; end if;
  select * into p from public.profiles where id = p_profile for update;
  if p.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p.status <> 'deleted' then
    raise exception 'invalid_state' using errcode = 'P0001', hint = 'Delete the profile first; then it can be removed for good.';
  end if;
  if exists (select 1 from public.payments where profile_id = p_profile) then
    raise exception 'has_payments' using errcode = 'P0001',
      hint = 'This profile has payments, which must be kept for the accounts.';
  end if;
  select coalesce(array_agg(x), '{}') into v_photos from (
    select storage_path x from public.profile_photos where profile_id = p_profile
    union all
    select regexp_replace(storage_path, '\.[A-Za-z0-9]+$', '.t.jpg') from public.profile_photos where profile_id = p_profile) s;
  select coalesce(array_agg(x), '{}') into v_docs from (
    select unnest(array[cnic_front_path, cnic_back_path, selfie_path]) x from public.verification_requests where profile_id = p_profile) s
   where x is not null;
  perform private.log_audit('profile_deleted_forever', 'profile', p_profile::text,
    jsonb_build_object('reason', p_reason,
                       'profile', to_jsonb(p) - 'about' - 'family_about',
                       'private', (select to_jsonb(pp) - 'cnic_hash' from public.profile_private pp where pp.profile_id = p_profile)));
  update public.bureau_invites set profile_id = null where profile_id = p_profile;
  delete from public.profiles where id = p_profile;
  return jsonb_build_object('photos', to_jsonb(v_photos), 'docs', to_jsonb(v_docs));
end $$;
revoke all on function public.admin_delete_profile_forever(uuid, text) from public, anon;
grant execute on function public.admin_delete_profile_forever(uuid, text) to authenticated;

-- ---------------------------------------------------------------- photos ----
create or replace function public.admin_set_display_photo(p_photo uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_profile uuid;
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  select profile_id into v_profile from public.profile_photos where id = p_photo;
  if v_profile is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.assert_not_own_bureau(v_profile);
  update public.profile_photos set is_display = false where profile_id = v_profile and is_display and id <> p_photo;
  update public.profile_photos set is_display = true where id = p_photo;
  perform private.log_audit('photo_set_display', 'photo', p_photo::text, jsonb_build_object('profile_id', v_profile));
end $$;
revoke all on function public.admin_set_display_photo(uuid) from public, anon;
grant execute on function public.admin_set_display_photo(uuid) to authenticated;

-- Removes the photo record and returns its file paths (photo + small copy) for the app to delete.
create or replace function public.admin_delete_photo(p_photo uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.profile_photos;
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  select * into r from public.profile_photos where id = p_photo for update;
  if r.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.assert_not_own_bureau(r.profile_id);
  delete from public.profile_photos where id = p_photo;
  if r.is_display then
    update public.profile_photos set is_display = true
     where id = (select id from public.profile_photos where profile_id = r.profile_id
                  order by (status = 'approved') desc, sort_order, created_at limit 1);
  end if;
  if p_reason is not null then
    perform private.log_audit('photo_removed_by_staff', 'photo', p_photo::text,
      jsonb_build_object('profile_id', r.profile_id, 'reason', p_reason));
  end if;
  return jsonb_build_array(r.storage_path, regexp_replace(r.storage_path, '\.[A-Za-z0-9]+$', '.t.jpg'));
end $$;
revoke all on function public.admin_delete_photo(uuid, text) from public, anon;
grant execute on function public.admin_delete_photo(uuid, text) to authenticated;

-- ------------------------------------------------------------------ undo ----
create or replace function public.admin_reopen_photo(p_photo uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_profile uuid;
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  perform private.assert_not_own_bureau((select profile_id from public.profile_photos where id = p_photo));
  update public.profile_photos set status = 'pending', reviewed_by = null, reviewed_at = null
   where id = p_photo and status <> 'pending'
  returning profile_id into v_profile;
  if v_profile is null then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  perform private.log_audit('photo_reopened', 'photo', p_photo::text, jsonb_build_object('profile_id', v_profile));
end $$;
revoke all on function public.admin_reopen_photo(uuid) from public, anon;
grant execute on function public.admin_reopen_photo(uuid) to authenticated;

create or replace function public.admin_reopen_verification(p_request uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.verification_requests;
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  select * into r from public.verification_requests where id = p_request for update;
  if r.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.assert_not_own_bureau(r.profile_id);
  if r.status = 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if exists (select 1 from public.verification_requests
              where profile_id = r.profile_id and level = r.level and status = 'pending') then
    raise exception 'invalid_state' using errcode = 'P0001', hint = 'A newer request is already waiting.';
  end if;
  update public.verification_requests set status = 'pending', reviewed_by = null, reviewed_at = null, reviewer_note = null
   where id = p_request;
  if r.status = 'approved' and r.level = 'cnic'
     and not exists (select 1 from public.verification_requests
                      where profile_id = r.profile_id and level = 'cnic' and status = 'approved') then
    perform set_config('app.trusted', 'on', true);
    update public.profile_private set cnic_hash = null where profile_id = r.profile_id;
    perform set_config('app.trusted', 'off', true);
  end if;
  perform private.recompute_verification_level(r.profile_id);
  perform private.log_audit('verification_reopened', 'verification_request', p_request::text,
    jsonb_build_object('profile_id', r.profile_id, 'level', r.level, 'was', r.status));
end $$;
revoke all on function public.admin_reopen_verification(uuid) from public, anon;
grant execute on function public.admin_reopen_verification(uuid) to authenticated;

create or replace function public.admin_reopen_phone_verification(p_request uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.phone_verifications;
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  select * into v from public.phone_verifications where id = p_request for update;
  if v.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.assert_not_own_bureau(v.profile_id);
  if v.status not in ('verified', 'rejected') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if exists (select 1 from public.phone_verifications where profile_id = v.profile_id and status = 'pending') then
    raise exception 'invalid_state' using errcode = 'P0001', hint = 'A newer check is already waiting.';
  end if;
  if exists (select 1 from public.phone_verifications where code = v.code and status = 'pending') then
    raise exception 'invalid_state' using errcode = 'P0001', hint = 'This code is in use again. Ask the member to start a new check.';
  end if;
  update public.phone_verifications set status = 'pending', decided_at = null, decided_by = null, note = null
   where id = p_request;
  perform private.recompute_verification_level(v.profile_id);
  perform private.log_audit('phone_check_reopened', 'profile', v.profile_id::text,
    jsonb_build_object('request', p_request, 'was', v.status));
end $$;
revoke all on function public.admin_reopen_phone_verification(uuid) from public, anon;
grant execute on function public.admin_reopen_phone_verification(uuid) to authenticated;

-- What staff decided recently, for the "Done" tabs. Items from the viewer's own bureau are left out
-- (except for super admins, see staff_own_profile_ids).
create or replace function public.admin_recent_decisions(p_kind text, p_limit int default 60) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_lim int := least(greatest(coalesce(p_limit, 60), 1), 200);
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  if p_kind = 'profiles' then
    return coalesce((select jsonb_agg(x.j order by x.at desc) from (
      select a.created_at at, jsonb_build_object('id', a.id, 'profile', private.profile_label(p.id), 'action', a.action,
               'note', a.details ->> 'note', 'at', a.created_at, 'by', private.staff_name(a.actor_id),
               'status_now', p.status) j
        from public.audit_log a join public.profiles p on p.id::text = a.entity_id
       where a.entity_type = 'profile' and a.action in ('profile_approved', 'profile_returned')
         and p.id not in (select public.staff_own_profile_ids())
       order by a.created_at desc limit v_lim) x), '[]');
  elsif p_kind = 'photos' then
    return coalesce((select jsonb_agg(x.j order by x.at desc) from (
      select ph.reviewed_at at, jsonb_build_object('id', ph.id, 'path', ph.storage_path, 'status', ph.status,
               'is_display', ph.is_display, 'profile', private.profile_label(ph.profile_id), 'at', ph.reviewed_at,
               'by', private.staff_name(ph.reviewed_by)) j
        from public.profile_photos ph
       where ph.status <> 'pending' and ph.reviewed_at is not null
         and ph.profile_id not in (select public.staff_own_profile_ids())
       order by ph.reviewed_at desc limit v_lim) x), '[]');
  elsif p_kind = 'verifications' then
    return coalesce((select jsonb_agg(x.j order by x.at desc) from (
      select v.reviewed_at at, jsonb_build_object('id', v.id, 'level', v.level, 'status', v.status, 'note', v.reviewer_note,
               'mode', v.interview_mode, 'profile', private.profile_label(v.profile_id), 'at', v.reviewed_at,
               'by', private.staff_name(v.reviewed_by),
               'can_undo', not exists (select 1 from public.verification_requests o
                                        where o.profile_id = v.profile_id and o.level = v.level and o.status = 'pending')) j
        from public.verification_requests v
       where v.status <> 'pending' and v.reviewed_at is not null
         and v.profile_id not in (select public.staff_own_profile_ids())
       order by v.reviewed_at desc limit v_lim) x), '[]');
  elsif p_kind = 'phones' then
    return coalesce((select jsonb_agg(x.j order by x.at desc) from (
      select v.decided_at at, jsonb_build_object('id', v.id, 'status', v.status, 'note', v.note, 'phone', v.phone_digits,
               'profile', private.profile_label(v.profile_id), 'at', v.decided_at, 'by', private.staff_name(v.decided_by),
               'can_undo', not exists (select 1 from public.phone_verifications o
                                        where o.profile_id = v.profile_id and o.status = 'pending')) j
        from public.phone_verifications v
       where v.status in ('verified', 'rejected') and v.decided_by is not null
         and v.profile_id not in (select public.staff_own_profile_ids())
       order by v.decided_at desc limit v_lim) x), '[]');
  end if;
  raise exception 'invalid_input' using errcode = '22023';
end $$;
revoke all on function public.admin_recent_decisions(text, int) from public, anon;
grant execute on function public.admin_recent_decisions(text, int) to authenticated;

-- --------------------------------------------------------- photo library ----
create or replace function public.admin_photo_library(p_status text default 'approved', p_search text default null,
                                                      p_gender text default null, p_limit int default 60, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_q text := nullif(trim(coalesce(p_search, '')), '');
  v_lim int := least(greatest(coalesce(p_limit, 60), 1), 120);
begin
  perform private.require_staff(array['verifier', 'matchmaker']::public.staff_role[]);
  if p_status is not null and p_status not in ('approved', 'pending', 'rejected') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'total', (select count(*) from public.profile_photos ph join public.profiles p on p.id = ph.profile_id
               where (p_status is null or ph.status::text = p_status)
                 and (p_gender is null or p.gender::text = p_gender)
                 and (v_q is null or p.public_code ilike '%' || v_q || '%' or p.first_name ilike '%' || v_q || '%'
                      or p.city ilike '%' || v_q || '%')),
    'items', coalesce((select jsonb_agg(x.j order by x.at desc) from (
      select coalesce(ph.reviewed_at, ph.created_at) at,
             jsonb_build_object('id', ph.id, 'path', ph.storage_path, 'status', ph.status, 'is_display', ph.is_display,
               'created_at', ph.created_at, 'reviewed_at', ph.reviewed_at, 'reviewed_by', private.staff_name(ph.reviewed_by),
               'profile', private.profile_label(p.id),
               'bureau', (select name from public.bureaus b where b.id = p.bureau_id)) j
        from public.profile_photos ph join public.profiles p on p.id = ph.profile_id
       where (p_status is null or ph.status::text = p_status)
         and (p_gender is null or p.gender::text = p_gender)
         and (v_q is null or p.public_code ilike '%' || v_q || '%' or p.first_name ilike '%' || v_q || '%'
              or p.city ilike '%' || v_q || '%')
       order by coalesce(ph.reviewed_at, ph.created_at) desc
       limit v_lim offset greatest(coalesce(p_offset, 0), 0)) x), '[]'));
end $$;
revoke all on function public.admin_photo_library(text, text, text, int, int) from public, anon;
grant execute on function public.admin_photo_library(text, text, text, int, int) to authenticated;
