-- ============================================================================
-- 1006 MOBILE NUMBER CHECK OVER WHATSAPP (free, no SMS provider)
-- The member asks for a 6-digit code, taps a button that opens WhatsApp with a
-- ready-made message to the bureau's number, and sends it. Bureau staff see the
-- message arrive from the member's own WhatsApp number, compare the code and
-- the number with the request here, and mark it verified. A verified number
-- lifts the profile to the 'phone' verification level. Changing the profile's
-- mobile number afterwards removes that level again.
-- ============================================================================

-- Canonical digits-only form: '0300-1234567', '+92 300 1234567', '00923001234567'
-- -> '923001234567'.
create function private.phone_digits(p text) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case
           when d ~ '^00' then substr(d, 3)
           when d ~ '^03[0-9]{9}$' then '92' || substr(d, 2)
           when d ~ '^3[0-9]{9}$' then '92' || d
           else nullif(d, '')
         end
    from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) s
$$;

create table public.phone_verifications (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid not null references public.profiles (id) on delete cascade,
  requested_by  uuid default auth.uid() references public.app_users (id) on delete set null,
  phone_digits  text not null check (phone_digits ~ '^[1-9][0-9]{7,14}$'),
  code          text not null check (code ~ '^[0-9]{6}$'),
  status        text not null default 'pending' check (status in ('pending', 'verified', 'rejected', 'cancelled')),
  note          text check (char_length(note) <= 300),
  created_at    timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    uuid references public.app_users (id) on delete set null
);
create unique index phone_verifications_one_pending on public.phone_verifications (profile_id) where status = 'pending';
create unique index phone_verifications_pending_code on public.phone_verifications (code) where status = 'pending';
create index phone_verifications_queue_idx on public.phone_verifications (created_at) where status = 'pending';
create index phone_verifications_profile_idx on public.phone_verifications (profile_id, created_at desc);

alter table public.phone_verifications enable row level security;
-- Members (and their guardians) see their own requests; staff see all.
-- All writes go through the functions below.
create policy phone_verifications_read on public.phone_verifications for select to authenticated
  using (private.can_view_own_profile(profile_id));
revoke all on public.phone_verifications from anon, authenticated;
grant select on public.phone_verifications to authenticated;

-- ---------------------------------------------------------------- member ----
-- Returns { status: 'verified' } or { status: 'pending', code, whatsapp, phone, public_code }.
create function public.start_phone_verification(p_profile uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_phone text; v_wa text; v_public_code text; v_row public.phone_verifications; v_code text;
begin
  perform private.require_manage(p_profile);

  select private.phone_digits(pp.contact_phone), p.public_code into v_phone, v_public_code
    from public.profiles p left join public.profile_private pp on pp.profile_id = p.id
   where p.id = p_profile;
  if v_phone is null or v_phone !~ '^[1-9][0-9]{7,14}$' then
    raise exception 'no_contact_phone' using errcode = 'P0001';
  end if;

  if (select phone_digits from public.phone_verifications
       where profile_id = p_profile and status = 'verified'
       order by decided_at desc limit 1) = v_phone then
    return jsonb_build_object('status', 'verified', 'phone', v_phone);
  end if;

  v_wa := private.phone_digits((select value ->> 'whatsapp' from public.app_settings where key = 'bureau_contact'));
  if v_wa is null or v_wa !~ '^[1-9][0-9]{7,14}$' then
    raise exception 'bureau_whatsapp_missing' using errcode = 'P0001';
  end if;

  select * into v_row from public.phone_verifications
   where profile_id = p_profile and status = 'pending' for update;
  if found and v_row.phone_digits = v_phone and v_row.created_at > now() - interval '7 days' then
    return jsonb_build_object('status', 'pending', 'code', v_row.code, 'whatsapp', v_wa,
                              'phone', v_phone, 'public_code', v_public_code);
  end if;
  if found then
    update public.phone_verifications set status = 'cancelled', decided_at = now() where id = v_row.id;
  end if;

  if (select count(*) from public.phone_verifications
       where profile_id = p_profile and created_at > now() - interval '1 day') >= 5 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;

  loop
    v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    exit when not exists (select 1 from public.phone_verifications where code = v_code and status = 'pending');
  end loop;

  insert into public.phone_verifications (profile_id, requested_by, phone_digits, code)
  values (p_profile, auth.uid(), v_phone, v_code);

  return jsonb_build_object('status', 'pending', 'code', v_code, 'whatsapp', v_wa,
                            'phone', v_phone, 'public_code', v_public_code);
end $$;

-- ----------------------------------------------------------------- staff ----
create function public.admin_decide_phone_verification(p_request uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.phone_verifications;
begin
  perform private.require_staff(array['verifier']::public.staff_role[]);
  select * into v from public.phone_verifications where id = p_request for update;
  if v.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  if p_approve then
    -- the number must still be the one on the profile
    if (select private.phone_digits(contact_phone) from public.profile_private where profile_id = v.profile_id)
       is distinct from v.phone_digits then
      raise exception 'invalid_state' using errcode = 'P0001', hint = 'The member changed their number.';
    end if;
    update public.phone_verifications
       set status = 'verified', decided_at = now(), decided_by = auth.uid(), note = p_note
     where id = p_request;
    update public.profiles set verification_level = greatest(verification_level, 'phone'::public.verification_level)
     where id = v.profile_id;
    perform private.notify_profile(v.profile_id, 'phone_verified');
  else
    update public.phone_verifications
       set status = 'rejected', decided_at = now(), decided_by = auth.uid(), note = p_note
     where id = p_request;
    perform private.notify_profile(v.profile_id, 'phone_verification_rejected', jsonb_build_object('note', p_note));
  end if;
  perform private.log_audit(case when p_approve then 'phone_verified' else 'phone_verification_rejected' end,
                            'profile', v.profile_id::text, jsonb_build_object('request', p_request, 'note', p_note));
end $$;

-- -------------------------------------------------- number changed later ----
create function private.phone_change_resets_check() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_new text := private.phone_digits(new.contact_phone);
begin
  if v_new is distinct from private.phone_digits(old.contact_phone) then
    update public.phone_verifications set status = 'cancelled', decided_at = now()
     where profile_id = new.profile_id and status = 'pending';
    if (select verification_level from public.profiles where id = new.profile_id) = 'phone'
       and not exists (select 1 from public.phone_verifications
                        where profile_id = new.profile_id and status = 'verified' and phone_digits = v_new) then
      perform set_config('app.trusted', 'on', true);
      update public.profiles set verification_level = 'none' where id = new.profile_id;
      perform set_config('app.trusted', 'off', true);
    end if;
  end if;
  return new;
end $$;

create trigger profile_private_phone_changed after update of contact_phone on public.profile_private
  for each row execute function private.phone_change_resets_check();

revoke execute on function public.start_phone_verification(uuid) from public, anon;
revoke execute on function public.admin_decide_phone_verification(uuid, boolean, text) from public, anon;
grant execute on function public.start_phone_verification(uuid) to authenticated;
grant execute on function public.admin_decide_phone_verification(uuid, boolean, text) to authenticated;
revoke execute on function private.phone_digits(text) from public;
revoke execute on function private.phone_change_resets_check() from public;
