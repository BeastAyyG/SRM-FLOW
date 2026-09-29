-- supabase/verify_fixes.sql — read-only state assertions
--
-- Run this after applying supabase/migrations/0001-0011, and again after any later schema
-- change. This repo has no migration runner, so this is the mechanism that turns "I think I
-- applied it" into an observable answer. It reads nothing but catalog and row counts.
--
-- Every row must report passed = true.

-- 1. The F5 hole: a table-wide UPDATE policy on reports.
select '1 no permissive UPDATE policy on reports' as check,
       count(*) = 0 as passed,
       coalesce(string_agg(policyname, ' | '), 'none') as detail
from pg_policies
where schemaname = 'public' and tablename = 'reports' and cmd = 'UPDATE'
  and coalesce(qual, '') ~* '^\s*true\s*$'

union all
-- 2. Officer writes are still possible, just scoped.
select '2 reports UPDATE policy is role-scoped',
       count(*) > 0 and bool_and(qual ~* 'role'),
       coalesce(string_agg(policyname, ' | '), 'none')
from pg_policies
where schemaname = 'public' and tablename = 'reports' and cmd = 'UPDATE'

union all
-- 3. F12: report_updates reads must exclude internal notes.
select '3 report_updates SELECT excludes notes',
       count(*) > 0 and bool_and(qual ~* 'note'),
       coalesce(string_agg(policyname, ' | '), 'none')
from pg_policies
where schemaname = 'public' and tablename = 'report_updates' and cmd = 'SELECT'

union all
-- 4. officer.ts:90-94 needs this to exist or completions stay silently blocked.
select '4 report_assignments has an UPDATE policy',
       count(*) > 0,
       coalesce(string_agg(policyname, ' | '), 'NONE - resolutions will not close assignments')
from pg_policies
where schemaname = 'public' and tablename = 'report_assignments' and cmd = 'UPDATE'

union all
-- 5. F11: the trigger that makes /officer reachable at all.
select '5 F11 trigger on auth.users exists',
       count(*) > 0,
       coalesce(string_agg(t.tgname, ' | '), 'NONE - new sign-ups still get no users row')
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal and n.nspname = 'auth' and c.relname = 'users'
  and t.tgname = 'on_auth_user_created'

union all
-- 6. The consequence of F11, measured on data rather than catalog.
select '6 every auth user has a public.users row',
       count(*) = 0,
       'orphans: ' || count(*)
from auth.users au
left join public.users u on u.id = au.id
where u.id is null

union all
-- 7. Column the code has always selected and no file defined.
select '7 users.avatar_url exists',
       count(*) = 1,
       coalesce(string_agg(column_name, ' | '), 'NONE - get-updates.ts:33 join cannot resolve')
from information_schema.columns
where table_schema = 'public' and table_name = 'users' and column_name = 'avatar_url'

union all
-- 8. The narrow public view added instead of widening the users read policy.
select '8 users_public view exposes only 3 columns',
       count(*) = 3,
       string_agg(c.column_name, ', ' order by c.ordinal_position)
from information_schema.columns c
where c.table_schema = 'public' and c.table_name = 'users_public'

union all
-- 9. F5's replacement for the public counter.
select '9 upvote_report function exists',
       count(*) = 1,
       coalesce(string_agg(p.proname, ' | '), 'NONE - F2 has no way to persist a vote')
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('upvote_report')

union all
-- 10. Self-escalation guard.
select '10 users role guard trigger exists',
       count(*) > 0,
       coalesce(string_agg(t.tgname, ' | '), 'NONE - a user can still set their own role')
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal and n.nspname = 'public' and c.relname = 'users'
  and t.tgname like '%role%'

union all
-- 11. Storage objects must no longer be freely replaceable.
select '11 no permissive UPDATE policy on storage.objects',
       count(*) = 0,
       coalesce(string_agg(policyname, ' | '), 'none')
from pg_policies
where schemaname = 'storage' and tablename = 'objects' and cmd = 'UPDATE'
  and coalesce(qual, '') ~* '^\s*true\s*$'

union all
-- 12. Anonymous reporting still works after 0006.
select '12 reports still insertable by anon',
       has_table_privilege('anon', 'public.reports', 'INSERT'),
       'anon INSERT privilege on public.reports'

union all
-- 13. F2: a vote is recorded per user, so it cannot be counted twice.
select '13 report_upvotes is keyed on (report_id, user_id)',
       count(*) = 2,
       coalesce(string_agg(a.attname, ', ' order by k.ordinality), 'NONE - upvotes are not deduped')
from pg_constraint c
join pg_class cl on cl.oid = c.conrelid
join unnest(c.conkey) with ordinality k(ordinality, attnum) on true
join pg_attribute a on a.attrelid = cl.oid and a.attnum = k.attnum
where c.contype = 'p' and cl.relname = 'report_upvotes'

union all
-- 14. F2: voting is no longer reachable without a session.
select '14 anon cannot call upvote_report',
       not has_function_privilege('anon', 'public.upvote_report(uuid)', 'EXECUTE'),
       'EXECUTE privilege held by anon'

union all
-- 15. F2: the only way into report_upvotes is the definer function.
select '15 report_upvotes has no client INSERT policy',
       count(*) = 0,
       coalesce(string_agg(policyname, ' | '), 'none')
from pg_policies
where schemaname = 'public' and tablename = 'report_upvotes' and cmd = 'INSERT'

order by 1;
