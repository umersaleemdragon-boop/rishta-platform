-- 1. Photo consent: a profile's display picture is shown on PUBLIC pages (the bureau share
--    link, seen without a login) only when photos_public is switched on. Off by default.
--    Inside the app the existing plan rules still apply (paid members see the display picture).
-- 2. Bureau share link: every bureau gets a secret, unguessable link
--    (zaujyn.com/b/<code>) that shows its live client profiles to anyone, without an account.
--    Only approved, live profiles whose client agreed to be listed are shown, with no last
--    name, phone number, address, exact date of birth or income. The bureau can switch the
--    link off or replace it with a new one (the old link then stops working).

alter table public.profiles add column if not exists photos_public boolean not null default false;
comment on column public.profiles.photos_public is
  'client agreed to show their display picture on public pages (bureau share link)';

alter table public.bureaus add column if not exists share_code text unique;
alter table public.bureaus add column if not exists share_enabled boolean not null default true;

create or replace function private.new_share_code() returns text
language sql volatile set search_path = public, pg_temp as $$
  select substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)
$$;
revoke all on function private.new_share_code() from public, anon, authenticated;

-- The caller's bureau share link (made the first time it is asked for).
create or replace function public.bureau_share_link() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_my uuid := private.require_bureau(); v public.bureaus;
begin
  update public.bureaus set share_code = private.new_share_code()
   where id = v_my and share_code is null;
  select * into v from public.bureaus where id = v_my;
  return jsonb_build_object('code', v.share_code, 'enabled', v.share_enabled, 'live', v.status = 'active',
    'profiles', (select count(*) from public.profiles p
                  where p.bureau_id = v_my and p.source = 'bureau_offline' and p.status = 'active' and p.listing_consent));
end $$;

-- Owner only: switch the link on/off, or replace it (old link stops working).
create or replace function public.bureau_share_update(p_enabled boolean default null, p_new_code boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_my uuid := private.require_bureau();
begin
  if not private.is_bureau_owner() then raise exception 'not_authorized' using errcode = '42501'; end if;
  update public.bureaus
     set share_enabled = coalesce(p_enabled, share_enabled),
         share_code = case when p_new_code or share_code is null then private.new_share_code() else share_code end
   where id = v_my;
  perform private.log_audit('bureau_share_update', 'bureau', v_my::text,
                            jsonb_build_object('enabled', p_enabled, 'new_code', p_new_code));
  return public.bureau_share_link();
end $$;

-- Public: what anyone with the link sees. No login needed.
create or replace function public.public_bureau_profiles(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.bureaus;
begin
  if p_code is null or p_code !~ '^[0-9a-f]{16}$' then
    return jsonb_build_object('valid', false);
  end if;
  select * into v from public.bureaus where share_code = p_code and share_enabled and status = 'active';
  if v.id is null then return jsonb_build_object('valid', false); end if;
  return jsonb_build_object(
    'valid', true,
    'bureau', jsonb_build_object('name', v.name, 'city', v.city, 'code', v.code,
                                 'phone', v.phone, 'whatsapp', coalesce(v.whatsapp, v.phone)),
    'profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'public_code', c.public_code, 'first_name', c.first_name, 'gender', c.gender,
               'age', private.age_years(c.date_of_birth), 'height_cm', c.height_cm,
               'marital_status', c.marital_status, 'children_count', c.children_count,
               'education_level', c.education_level, 'degree_title', c.degree_title, 'profession', c.profession,
               'city', c.city, 'country', c.country, 'sect', c.sect, 'caste', c.caste, 'mother_tongue', c.mother_tongue,
               'religiosity', c.religiosity, 'is_hafiz', c.is_hafiz, 'about', c.about,
               'father_occupation', c.father_occupation, 'mother_occupation', c.mother_occupation,
               'brothers_count', c.brothers_count, 'sisters_count', c.sisters_count,
               'family_type', c.family_type, 'house_ownership', c.house_ownership,
               'manager_relation', c.manager_relation, 'verification_level', c.verification_level,
               'has_photo', c.photos_public and exists (
                  select 1 from public.profile_photos ph
                   where ph.profile_id = c.id and ph.status = 'approved' and ph.is_display))
             order by c.created_at desc)
        from (select * from public.profiles c
               where c.bureau_id = v.id and c.source = 'bureau_offline'
                 and c.status = 'active' and c.listing_consent
               order by c.created_at desc limit 500) c), '[]'::jsonb));
end $$;

-- Storage paths of the display pictures the public page may show. Only the
-- public-photos Edge Function (service role) calls this, then signs short-lived links.
create or replace function public.public_bureau_photo_paths(p_code text)
returns table (profile_id uuid, storage_path text)
language sql stable security definer set search_path = public, pg_temp as $$
  select ph.profile_id, ph.storage_path
    from public.bureaus b
    join public.profiles c on c.bureau_id = b.id
    join public.profile_photos ph on ph.profile_id = c.id and ph.status = 'approved' and ph.is_display
   where p_code ~ '^[0-9a-f]{16}$' and b.share_code = p_code and b.share_enabled and b.status = 'active'
     and c.source = 'bureau_offline' and c.status = 'active' and c.listing_consent and c.photos_public
   limit 500
$$;

revoke all on function public.bureau_share_link() from public, anon;
revoke all on function public.bureau_share_update(boolean, boolean) from public, anon;
revoke all on function public.public_bureau_profiles(text) from public;
revoke all on function public.public_bureau_photo_paths(text) from public, anon, authenticated;
grant execute on function public.bureau_share_link() to authenticated, service_role;
grant execute on function public.bureau_share_update(boolean, boolean) to authenticated, service_role;
grant execute on function public.public_bureau_profiles(text) to anon, authenticated, service_role;
grant execute on function public.public_bureau_photo_paths(text) to service_role;
