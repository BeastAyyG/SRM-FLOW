-- 0008 — F12: stop publishing officer internal notes, and let an assignment complete
--
-- Two separate defects, both in 20240131_officer_schema.sql.
--
-- 1. Lines 62-64 read `create policy "Public can read report updates" on report_updates
--    for select using (true)`. app/actions/get-updates.ts:29-36 applies no `type` filter
--    and components/officer/work-console.tsx:70-79 offers an "INTERNAL NOTE" option that
--    writes type='note'. So every note an officer files is visible to every visitor on the
--    public report page today.
--
-- 2. report_assignments has SELECT and INSERT policies but no UPDATE policy, while
--    app/actions/officer.ts:90-94 issues an update to set status='COMPLETED' when a
--    resolution is posted. RLS rejects it, the return value is never checked, so a closed
--    complaint stays in the officer's ACTIVE list forever and nothing is logged.

begin;

-- Internal notes stay visible to officers and disappear for everyone else. The public
-- timeline still shows progress and resolution updates, which is the transparency the
-- original policy comment was reaching for.
drop policy if exists "Public can read report updates" on report_updates;
drop policy if exists "Public can read report progress" on report_updates;
create policy "Public can read report progress"
  on report_updates for select
  using (
    type is distinct from 'note'
    or exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('official', 'admin'))
  );

drop policy if exists "Officials can post updates" on report_updates;
create policy "Officials can post updates"
  on report_updates for insert
  to authenticated
  with check ( exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('official', 'admin')) );

drop policy if exists "Officers can complete own assignments" on report_assignments;
create policy "Officers can complete own assignments"
  on report_assignments for update
  to authenticated
  using ( auth.uid() = officer_id )
  with check ( auth.uid() = officer_id );

commit;
