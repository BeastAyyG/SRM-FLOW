-- 0009 — Storage: keep uploads open, take the free rewrite path away
--
-- supabase_schema.sql:111-113 granted "Anyone can update report images" with
-- `using (bucket_id = 'report-images')`. Update on storage.objects lets a caller replace
-- the object at an existing path, so any holder of the anon key could overwrite any
-- complaint photo with their own file. Anonymous uploading must stay — reporting without
-- an account is the product — but replacement and deletion become officer-only.

begin;

drop policy if exists "Public read access for report images" on storage.objects;
create policy "Public read access for report images"
  on storage.objects for select
  using ( bucket_id = 'report-images' );

drop policy if exists "Anyone can upload report images" on storage.objects;
create policy "Anyone can upload report images"
  on storage.objects for insert
  to anon, authenticated
  with check ( bucket_id = 'report-images' );

drop policy if exists "Anyone can update report images" on storage.objects;
drop policy if exists "Officers can replace report images" on storage.objects;
create policy "Officers can replace report images"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'report-images'
    and exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('official', 'admin'))
  )
  with check (
    bucket_id = 'report-images'
    and exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('official', 'admin'))
  );

drop policy if exists "Officers can delete report images" on storage.objects;
create policy "Officers can delete report images"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'report-images'
    and exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('official', 'admin'))
  );

commit;

-- Consequence worth flagging before anyone is surprised by it:
-- scripts/migrate-images.ts and scripts/cleanup-large-images.ts sign in with the anon key
-- and relied on the update/delete rights removed above. They now need an officer session or
-- a service-role credential, which this repo does not have configured anywhere.
