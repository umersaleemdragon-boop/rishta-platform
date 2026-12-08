-- Security advisor: pin search_path on the remaining functions that did not set it.
alter function private.profile_photos_guard() set search_path = public, pg_temp;
alter function private.can_view_own_profile(uuid) set search_path = public, pg_temp;
alter function private.norm_invite_code(text) set search_path = public, pg_temp;
