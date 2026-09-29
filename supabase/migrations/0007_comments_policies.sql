-- 0007 — Comment authorship and moderation
--
-- supabase_schema.sql:91-93 is "Anyone can insert comments" with check (true), so a
-- comment could be attributed to any user id. The client's optimistic insert in
-- app/report/[id]/report-detail-client.tsx sent user_id: "anonymous", which is not a uuid
-- and so violated comments.user_id references users(id) the moment the write became real.
--
-- Fix F1 makes app/actions/comments.ts require a session, so this policy is narrowed to
-- match: an insert must carry the inserting user's own id. Leaving the unattributed branch
-- open would have permitted comments the action never produces, and `to anon` would have
-- kept a write path open that no code uses.

begin;

drop policy if exists "Anyone can insert comments" on comments;
drop policy if exists "Comments are insertable" on comments;
create policy "Comments are insertable"
  on comments for insert
  to authenticated
  with check (
    char_length(btrim(content)) > 0
    and user_id = auth.uid()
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
