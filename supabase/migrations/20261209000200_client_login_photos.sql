-- A bureau client who fills in their own profile (through the bureau's link) can edit the
-- profile, so they may also add / remove its photos and see their own thumbnails.
-- Before, the photo record was allowed but the file upload was not.

drop policy if exists "photos: owner upload" on storage.objects;
create policy "photos: owner upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-photos'
              and private.can_edit_profile(private.try_uuid((storage.foldername(name))[1]))
              and not private.photo_path_in_use(name));

drop policy if exists "photos: owner delete" on storage.objects;
create policy "photos: owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'profile-photos'
         and ((private.can_edit_profile(private.try_uuid((storage.foldername(name))[1]))
               and not private.photo_path_in_use(name))
              or private.has_staff_role(array['verifier']::public.staff_role[])));

CREATE OR REPLACE FUNCTION public.get_photo_paths(p_owner uuid, p_viewer uuid DEFAULT NULL::uuid)
 RETURNS TABLE(photo_id uuid, storage_path text, is_primary boolean, sort_order smallint, status review_status)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  if p_viewer is null then
    if not (private.can_read_as(p_owner) or private.can_edit_profile(p_owner) or private.is_staff()) then
      raise exception 'not_authorized' using errcode = '42501';
    end if;
    return query select id, storage_path, is_primary, sort_order, status
                   from public.profile_photos where profile_id = p_owner and status <> 'rejected'
                  order by is_display desc, is_primary desc, sort_order;
    return;
  end if;
  if not private.can_read_as(p_viewer) then raise exception 'not_authorized' using errcode = '42501'; end if;
  -- free members never see pictures (display or real)
  if not private.is_paid_or_bureau(p_viewer) then
    raise exception 'upgrade_required' using errcode = 'P0001', hint = 'standard';
  end if;
  if private.has_photo_access(p_owner, p_viewer) then
    return query select id, storage_path, is_primary, sort_order, status
                   from public.profile_photos where profile_id = p_owner and status = 'approved'
                  order by is_display desc, is_primary desc, sort_order;
    return;
  end if;
  -- paid members see only the display picture without asking
  if private.is_blocked_between(p_owner, p_viewer) or not exists (
       select 1 from public.profiles where id = p_owner and status = 'active' and listing_consent) then
    raise exception 'photo_access_required' using errcode = '42501';
  end if;
  return query select id, storage_path, is_primary, sort_order, status
                 from public.profile_photos where profile_id = p_owner and status = 'approved' and is_display;
end $function$;
