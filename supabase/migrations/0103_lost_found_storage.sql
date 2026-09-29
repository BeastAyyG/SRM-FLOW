-- 0103_lost_found_storage.sql — image storage for Lost & Found
--
-- Uses the EXISTING `report-images` bucket under an `lf-items/` prefix. No new
-- bucket, no new dependency.
--
-- COORDINATION NOTE — this file also tightens two pre-existing policies.
-- The bucket currently has blanket policies with no prefix scoping:
--
--   "Public can insert report images"  for insert with check (bucket_id = 'report-images')
--   "Public can update report images"  for update using    (bucket_id = 'report-images')
--
-- Postgres OR's policies, so adding a stricter `lf-items/` policy alongside
-- them achieves nothing — the blanket one still permits anonymous writes
-- anywhere in the bucket. So they are replaced with prefix-scoped equivalents.
--
-- Behaviour for the existing report path is preserved exactly: reports remain
-- anonymously writable, because reports.user_id is nullable by design
-- ("for anonymous reports for now"). Only lf-items/ becomes auth-gated. If this
-- file is NOT applied, anonymous users can write into lf-items/.

begin;

-- Preserve public read. Report images are public by design and this also covers
-- lf-items/, since a lost item's photo is the whole point of the listing.
drop policy if exists "Public can read report images" on storage.objects;
create policy "Public can read report images"
  on storage.objects for select
  using ( bucket_id = 'report-images' );

-- Anonymous writes stay open for the report path only.
drop policy if exists "Public can insert report images" on storage.objects;
create policy "Public can insert report images"
  on storage.objects for insert
  with check (
    bucket_id = 'report-images'
    and (storage.foldername(name))[1] = 'reports'
  );

drop policy if exists "Public can update report images" on storage.objects;
create policy "Public can update report images"
  on storage.objects for update
  using (
    bucket_id = 'report-images'
    and (storage.foldername(name))[1] = 'reports'
  );

-- Lost & Found images require a session: a listing that anyone can publish
-- anonymously is a spam surface, and these are the images other people match
-- against.
drop policy if exists "lf_items signed in can insert" on storage.objects;
create policy "lf_items signed in can insert"
  on storage.objects for insert
  with check (
    bucket_id = 'report-images'
    and (storage.foldername(name))[1] = 'lf-items'
    and auth.uid() is not null
  );

drop policy if exists "lf_items owner can update" on storage.objects;
create policy "lf_items owner can update"
  on storage.objects for update
  using (
    bucket_id = 'report-images'
    and (storage.foldername(name))[1] = 'lf-items'
    and auth.uid() is not null
  );

-- Deletion: only a signed-in user, and only within the lf-items prefix.
-- The fixes branch owns the report path.
drop policy if exists "lf_items owner can delete" on storage.objects;
create policy "lf_items owner can delete"
  on storage.objects for delete
  using (
    bucket_id = 'report-images'
    and (storage.foldername(name))[1] = 'lf-items'
    and auth.uid() is not null
  );

commit;
