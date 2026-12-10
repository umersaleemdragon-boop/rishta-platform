-- Database speed-ups suggested by Supabase's performance advisor. No behaviour change.
--  1. Indexes for foreign keys (joins and cascading deletes no longer scan whole tables).
--  2. Row rules call auth.uid() once per query instead of once per row.
--  3. Staff "manage" rules no longer also run on every read (one read rule per table).

-- 1 -------------------------------------------------------------------------
create index if not exists bureau_applications_decided_by_fk_idx on public.bureau_applications (decided_by);
create index if not exists bureau_applications_submitted_by_fk_idx on public.bureau_applications (submitted_by);
create index if not exists bureau_invites_created_by_fk_idx on public.bureau_invites (created_by);
create index if not exists bureau_invites_profile_id_fk_idx on public.bureau_invites (profile_id);
create index if not exists bureau_invites_used_by_fk_idx on public.bureau_invites (used_by);
create index if not exists bureau_suggestions_suggested_by_fk_idx on public.bureau_suggestions (suggested_by);
create index if not exists bureau_suggestions_suggested_profile_id_fk_idx on public.bureau_suggestions (suggested_profile_id);
create index if not exists bureaus_created_by_fk_idx on public.bureaus (created_by);
create index if not exists contact_shares_conversation_id_fk_idx on public.contact_shares (conversation_id);
create index if not exists contact_shares_viewer_profile_id_fk_idx on public.contact_shares (viewer_profile_id);
create index if not exists conversations_interest_id_fk_idx on public.conversations (interest_id);
create index if not exists guardian_invites_created_by_fk_idx on public.guardian_invites (created_by);
create index if not exists guardian_invites_redeemed_by_fk_idx on public.guardian_invites (redeemed_by);
create index if not exists meetings_proposed_by_profile_id_fk_idx on public.meetings (proposed_by_profile_id);
create index if not exists messages_sender_profile_id_fk_idx on public.messages (sender_profile_id);
create index if not exists notifications_profile_id_fk_idx on public.notifications (profile_id);
create index if not exists number_views_viewed_by_fk_idx on public.number_views (viewed_by);
create index if not exists payments_plan_id_fk_idx on public.payments (plan_id);
create index if not exists payments_reviewed_by_fk_idx on public.payments (reviewed_by);
create index if not exists payments_submitted_by_fk_idx on public.payments (submitted_by);
create index if not exists phone_verifications_decided_by_fk_idx on public.phone_verifications (decided_by);
create index if not exists phone_verifications_requested_by_fk_idx on public.phone_verifications (requested_by);
create index if not exists photo_access_conversation_id_fk_idx on public.photo_access (conversation_id);
create index if not exists profile_notes_author_id_fk_idx on public.profile_notes (author_id);
create index if not exists profile_photos_reviewed_by_fk_idx on public.profile_photos (reviewed_by);
create index if not exists profiles_approved_by_fk_idx on public.profiles (approved_by);
create index if not exists profiles_listing_consent_by_fk_idx on public.profiles (listing_consent_by);
create index if not exists reports_conversation_id_fk_idx on public.reports (conversation_id);
create index if not exists reports_handled_by_fk_idx on public.reports (handled_by);
create index if not exists reports_reported_profile_id_fk_idx on public.reports (reported_profile_id);
create index if not exists reports_reporter_profile_id_fk_idx on public.reports (reporter_profile_id);
create index if not exists subscriptions_granted_by_fk_idx on public.subscriptions (granted_by);
create index if not exists subscriptions_plan_id_fk_idx on public.subscriptions (plan_id);
create index if not exists verification_requests_reviewed_by_fk_idx on public.verification_requests (reviewed_by);
create index if not exists verification_requests_submitted_by_fk_idx on public.verification_requests (submitted_by);

-- 2 -------------------------------------------------------------------------
alter policy app_users_read on public.app_users using (((id = ( SELECT auth.uid() AS uid)) OR private.is_staff()));
alter policy app_users_update_self on public.app_users using ((id = ( SELECT auth.uid() AS uid))) with check ((id = ( SELECT auth.uid() AS uid)));
alter policy staff_read on public.staff_members using (((user_id = ( SELECT auth.uid() AS uid)) OR private.is_staff()));
alter policy profiles_read on public.profiles using (((owner_user_id = ( SELECT auth.uid() AS uid)) OR private.can_view_own_profile(id)));
alter policy profiles_insert on public.profiles with check (((owner_user_id = ( SELECT auth.uid() AS uid)) OR private.has_staff_role(ARRAY['verifier'::staff_role, 'matchmaker'::staff_role])));
alter policy guardians_read on public.profile_guardians using (((user_id = ( SELECT auth.uid() AS uid)) OR private.is_profile_member(profile_id) OR private.is_staff()));
alter policy guardians_delete on public.profile_guardians using (((user_id = ( SELECT auth.uid() AS uid)) OR private.can_manage_profile(profile_id) OR private.has_staff_role(ARRAY['matchmaker'::staff_role])));
alter policy notes_staff on public.profile_notes using (private.is_staff()) with check ((private.is_staff() AND (author_id = ( SELECT auth.uid() AS uid))));
alter policy notifications_read on public.notifications using (((user_id = ( SELECT auth.uid() AS uid)) OR ((user_id IS NULL) AND private.is_staff())));
alter policy notifications_mark_read on public.notifications using (((user_id = ( SELECT auth.uid() AS uid)) OR ((user_id IS NULL) AND private.is_staff()))) with check (((user_id = ( SELECT auth.uid() AS uid)) OR ((user_id IS NULL) AND private.is_staff())));
alter policy bureau_members_read on public.bureau_members using ((private.is_staff() OR (user_id = ( SELECT auth.uid() AS uid)) OR (bureau_id = private.my_bureau_id())));

-- 3 -------------------------------------------------------------------------
do $$
declare t record;
begin
  for t in select * from (values
      ('lookups', 'lookups_admin', $q$private.has_staff_role(array['super_admin']::public.staff_role[])$q$),
      ('payment_accounts', 'payment_accounts_admin', $q$private.has_staff_role(array['accountant']::public.staff_role[])$q$),
      ('staff_members', 'staff_admin', $q$private.has_staff_role(array['super_admin']::public.staff_role[])$q$)) v(tbl, pol, cond)
  loop
    execute format('drop policy if exists %I on public.%I', t.pol, t.tbl);
    execute format('create policy %I on public.%I for insert to authenticated with check (%s)', t.pol || '_insert', t.tbl, t.cond);
    execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)', t.pol || '_update', t.tbl, t.cond, t.cond);
    execute format('create policy %I on public.%I for delete to authenticated using (%s)', t.pol || '_delete', t.tbl, t.cond);
  end loop;
end $$;
