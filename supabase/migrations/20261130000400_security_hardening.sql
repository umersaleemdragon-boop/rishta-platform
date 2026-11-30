-- ============================================================================
-- 1010 SECURITY HARDENING (from the Nov 2026 review)
-- 1. Photo swap: a member could delete the stored file of an APPROVED photo
--    and upload a different image under the same name, so an unchecked image
--    would be shown. Members may now only upload to a brand-new file name and
--    only delete files that no photo record uses (delete the record first).
-- 2. A photo record can no longer be moved to another profile by a member.
-- ============================================================================
create function private.photo_path_in_use(p_name text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profile_photos where storage_path = p_name)
$$;
revoke execute on function private.photo_path_in_use(text) from public;
grant execute on function private.photo_path_in_use(text) to authenticated;

drop policy "photos: owner upload" on storage.objects;
create policy "photos: owner upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-photos'
              and private.can_manage_profile(private.try_uuid((storage.foldername(name))[1]))
              and not private.photo_path_in_use(name));

drop policy "photos: owner delete" on storage.objects;
create policy "photos: owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'profile-photos'
         and ((private.can_manage_profile(private.try_uuid((storage.foldername(name))[1]))
               and not private.photo_path_in_use(name))
              or private.has_staff_role(array['verifier']::public.staff_role[])));

create or replace function private.profile_photos_guard() returns trigger
language plpgsql as $$
begin
  if auth.uid() is null or private.has_staff_role(array['verifier']::public.staff_role[]) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'pending'; new.reviewed_by := null; new.reviewed_at := null;
    -- the file must sit in this profile's own folder
    if (storage.foldername(new.storage_path))[1] is distinct from new.profile_id::text then
      raise exception 'not_authorized' using errcode = '42501';
    end if;
  elsif new.status is distinct from old.status or new.storage_path is distinct from old.storage_path
     or new.profile_id is distinct from old.profile_id
     or new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at then
    raise exception 'field_locked' using errcode = '42501';
  end if;
  return new;
end $$;
