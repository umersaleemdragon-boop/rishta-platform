-- Bureau "add client" links can be shared with many clients.
-- Each person who opens the link signs up with their own login and gets their own
-- separate profile under the bureau. A link works until it expires or the bureau
-- cancels it (at most 500 profiles per link, to limit abuse of a leaked link).

alter table public.bureau_invites add column if not exists use_count int not null default 0;
update public.bureau_invites set use_count = 1 where used_at is not null and use_count = 0;
comment on column public.bureau_invites.used_at is 'last time a profile was made with this link';
comment on column public.bureau_invites.profile_id is 'last profile made with this link';

create or replace function public.bureau_invite_info(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.bureau_invites; v_b public.bureaus;
begin
  select * into v from public.bureau_invites where code = private.norm_invite_code(p_code);
  if v.id is null then return jsonb_build_object('valid', false, 'reason', 'not_found'); end if;
  select * into v_b from public.bureaus where id = v.bureau_id;
  return jsonb_build_object(
    'valid', v.revoked_at is null and v.expires_at > now() and v.use_count < 500 and v_b.status in ('active', 'pending'),
    'reason', case when v.revoked_at is not null then 'revoked'
                   when v.expires_at <= now() then 'expired'
                   when v.use_count >= 500 then 'used'
                   when v_b.status not in ('active', 'pending') then 'revoked' end,
    'bureau_name', v_b.name, 'bureau_city', v_b.city);
end $$;

create or replace function public.bureau_invite_create_profile(p_code text, p_first_name text, p_gender public.gender,
                                                    p_date_of_birth date, p_marital_status public.marital_status,
                                                    p_children_count smallint, p_height_cm smallint) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.bureau_invites; v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authorized' using errcode = '42501'; end if;
  if private.my_bureau_id() is not null then raise exception 'not_authorized' using errcode = '42501'; end if;
  select * into v from public.bureau_invites where code = private.norm_invite_code(p_code) for update;
  if v.id is null or v.revoked_at is not null or v.expires_at <= now() or v.use_count >= 500
     or not exists (select 1 from public.bureaus where id = v.bureau_id and status in ('active', 'pending')) then
    raise exception 'invite_invalid' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_first_name), '') = '' or p_gender is null or p_date_of_birth is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if (select count(*) from public.profiles where owner_user_id = auth.uid() and status <> 'deleted') >= 5 then
    raise exception 'profile_limit_reached' using errcode = '23514';
  end if;
  perform set_config('app.trusted', 'on', true);
  insert into public.profiles (source, bureau_id, owner_user_id, managed_by, status, first_name, gender, date_of_birth,
                               marital_status, children_count, height_cm,
                               listing_consent, listing_consent_by, listing_consent_at)
  values ('bureau_offline', v.bureau_id, auth.uid(), 'bureau', 'draft', trim(p_first_name), p_gender, p_date_of_birth,
          coalesce(p_marital_status, 'never_married'), coalesce(p_children_count, 0), p_height_cm,
          true, auth.uid(), now())
  returning id into v_id;
  perform set_config('app.trusted', 'off', true);
  update public.bureau_invites
     set used_at = now(), used_by = auth.uid(), profile_id = v_id, use_count = use_count + 1
   where id = v.id;
  perform private.notify_profile(v_id, 'bureau_client_joined', jsonb_build_object('invite_id', v.id, 'note', v.note));
  perform private.log_audit('bureau_invite_used', 'profile', v_id::text, jsonb_build_object('bureau_id', v.bureau_id));
  return v_id;
end $$;

-- A link that has already been used can still be cancelled (it may have been shared widely).
create or replace function public.bureau_revoke_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_my uuid := private.require_bureau();
begin
  update public.bureau_invites set revoked_at = now()
   where id = p_invite and bureau_id = v_my and revoked_at is null;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $$;
