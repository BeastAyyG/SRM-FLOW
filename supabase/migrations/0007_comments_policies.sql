-- 0007 — Comment authorship and moderation
--
-- supabase_schema.sql:91-93 is "Anyone can insert comments" with check (true), so a
-- comment could be attributed to any user id. app/actions/comments.ts does not touch the
-- table at all today (fix F1 points it at these rows), and the client's optimistic insert
-- in app/report/[id]/report-detail-client.tsx sends user_id: "anonymous", which is not a
-- uuid and would violate comments.user_id references users(id) the moment it is real.

begin;

drop policy if exists "Anyone can insert comments" on comments;
drop policy if exists "Comments are insertable" on comments;
create policy "Comments are insertable"
  on comments for insert
  to anon, authenticated
  with check (
    char_length(btrim(content)) > 0
    and (user_id is null or user_id = auth.uid())
  );

-- Author may remove their own comment; an officer may remove any. There was no delete
-- policy on any table in this schema, so removal was impossible rather than restricted.
drop policy if exists "Authors can delete own comments" on comments;
create policy "Authors can delete own comments"
  on comments for delete
  to authenticated
  using (
    user_id = auth.uid()
    or exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('official', 'admin'))
  );

commit;
