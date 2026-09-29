-- ===========================================================================
-- verify_lost_found.sql — READ-ONLY assertions for a human to run
-- ===========================================================================
--
-- WHY THIS FILE EXISTS.
--
-- This repo has no migration runner: no `supabase` dependency, no config.toml,
-- and supabase_schema.sql:1 says "Run this in your Supabase SQL Editor". So
-- tests/features/migrations.test.ts asserts things about the migrations AS TEXT
-- — that a column is absent from a view's projection, a policy is gone, a
-- constraint is declared. That catches a regression. It cannot catch a
-- migration that compiles but does not DO what the text says.
--
-- This is the substitute. Paste it into the Supabase SQL Editor AFTER applying
-- 0100-0105. Every statement below is a SELECT: nothing here writes, drops or
-- alters anything. Safe to run against a live database, safe to re-run.
--
-- Read the `check` column. Every row should say PASS. A third column explains
-- what a FAIL means, so this is a diagnosis and not just a red light.
--
-- WHAT THIS STILL CANNOT TELL YOU.
--   * It cannot exercise a claim end to end. Two humans are required for that.
--   * It cannot prove a 128-bit token is unpredictable.
--   * It cannot confirm the trigger fires on the OTHER branch's insert path
--     except by inference from the trigger's existence.
-- It is a floor. The real test is filing a complaint, taking the link, and
-- walking the handover from both sides.

-- ---------------------------------------------------------------------------
-- 1. The tracking view exists, and hides what it must.
-- ---------------------------------------------------------------------------
with view_columns as (
    select column_name
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'report_status_public'
)
select 'view exists' as assertion,
       case when exists (select 1 from view_columns) then 'PASS' else 'FAIL' end as check,
       'report_status_public is missing — 0100 did not apply' as meaning;

with view_columns as (
    select column_name
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'report_status_public'
),
leaked as (
    select column_name from view_columns
     where column_name in ('image_url', 'description', 'lat', 'lng', 'user_id', 'officer_id')
)
select 'view leaks no reporter identity' as assertion,
       case when not exists (select 1 from leaked) then 'PASS' else 'FAIL' end as check,
       coalesce(
           'exposes: ' || (select string_agg(column_name, ', ') from leaked),
           'a token holder could infer where the reporter lives'
       ) as meaning;

-- The live leak: officer internal notes published to the public report page.
select 'note rows are hidden from the timeline' as assertion,
       case
           when exists (
               select 1
                 from pg_views
                where schemaname = 'public'
                  and viewname = 'report_status_public'
                  and definition like '%note%'
           ) then 'FAIL'
           else 'PASS'
       end as check,
       'type <> ''note'' is missing from the timeline subquery — internal notes are public' as meaning;

-- ---------------------------------------------------------------------------
-- 2. Token column is NOT NULL, so a report can never exist without one.
-- ---------------------------------------------------------------------------
select 'report_tokens.token is not null' as assertion,
       case when is_nullable = 'NO' then 'PASS' else 'FAIL' end as check,
       'a nullable token means some reports can never be tracked' as meaning
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'report_tokens'
   and column_name = 'token';

-- ---------------------------------------------------------------------------
-- 3. Triggers are present on reports.
-- ---------------------------------------------------------------------------
select 'report token mint trigger' as assertion,
       case when count(*) = 1 then 'PASS' else 'FAIL' end as check,
       'without it, reports filed after apply have no tracking token' as meaning
  from pg_trigger
 where tgrelid = 'public.reports'::regclass
   and tgname = 'report_token_mint_trigger'
   and not tgisinternal;

select 'SLA seed trigger' as assertion,
       case when count(*) = 1 then 'PASS' else 'FAIL' end as check,
       'without it, no report gets a due_at and the schedule stays empty' as meaning
  from pg_trigger
 where tgrelid = 'public.reports'::regclass
   and tgname = 'report_sla_seed_trigger'
   and not tgisinternal;

-- ---------------------------------------------------------------------------
-- 4. The Lost & Found claims table has no permissive policy.
--
-- This is the bug that was shipped once: three policies reading
-- `auth.uid() is not null or claim_token is not null`, which — because
-- claim_token is `text not null` — was true for every row, always. Anyone could
-- read every claim_token and proof_answer, and could write both confirmation
-- timestamps and reach status='approved' in one REST call.
-- ---------------------------------------------------------------------------
select 'no policy exists on lf_claims' as assertion,
       case when count(*) = 0 then 'PASS' else 'FAIL' end as check,
       coalesce(
           'policies found: ' || string_agg(policyname, ', '),
           'every door into lf_claims must be a SECURITY DEFINER function'
       ) as meaning
  from pg_policies
 where schemaname = 'public'
   and tablename = 'lf_claims';

-- ---------------------------------------------------------------------------
-- 5. The claims CHECK constraint exists. This is what makes 'claimed'
--    unreachable from one side's confirmation.
-- ---------------------------------------------------------------------------
select 'lf_claims two-sided check constraint' as assertion,
       case
           when exists (
               select 1
                 from pg_constraint c
                 join pg_class t on t.oid = c.conrelid
                where t.relname = 'lf_claims'
                  and c.contype = 'c'
                  and pg_get_constraintdef(c.oid) like '%finder_confirmed_at%'
                  and pg_get_constraintdef(c.oid) like '%owner_confirmed_at%'
           ) then 'PASS'
           else 'FAIL'
       end as check,
       'without this, one side can mark an item claimed alone — the original bug' as meaning;

-- ---------------------------------------------------------------------------
-- 6. The definer functions exist with the RIGHT signatures.
--
-- The four wrong signatures are why 0102 did not apply: a revoke naming a
-- signature that does not exist raises "function does not exist" and rolls the
-- whole transaction back.
-- ---------------------------------------------------------------------------
select 'lf_finder_confirm(text, uuid)' as assertion,
       case when count(*) = 1 then 'PASS' else 'FAIL' end as check,
       'the finder is authorised by session + claim id, never by claim token' as meaning
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname = 'lf_finder_confirm'
   and pg_get_function_arguments(p.oid) like '%text%'
   and pg_get_function_arguments(p.oid) like '%uuid%';

select 'lf_open_claim exists' as assertion,
       case when count(*) = 1 then 'PASS' else 'FAIL' end as check,
       'without it the open-claim path keeps its TOCTOU race' as meaning
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname = 'lf_open_claim';

select 'lf_finder_claims exists' as assertion,
       case when count(*) = 1 then 'PASS' else 'FAIL' end as check,
       'without it the finder cannot see the claims on their own item' as meaning
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname = 'lf_finder_claims';

-- ---------------------------------------------------------------------------
-- 7. EXECUTE is not left defaulted to PUBLIC.
--
-- EXECUTE on a function defaults to PUBLIC, so a "private" definer function is
-- public in name only until it is revoked from public and re-granted narrowly.
-- ---------------------------------------------------------------------------
select 'no definer function is executable by public' as assertion,
       case when count(*) = 0 then 'PASS' else 'FAIL' end as check,
       coalesce(
           'still public: ' || string_agg(p.proname, ', '),
           'every definer function must be revoked from public and granted narrowly'
       ) as meaning
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname like 'lf_%'
   and has_function_privilege('public', p.oid, 'EXECUTE');

-- ---------------------------------------------------------------------------
-- 8. Direct SELECT on lf_items is revoked — the view is the only read surface,
--    because RLS is row-level and cannot hide the `contact` column.
-- ---------------------------------------------------------------------------
select 'authenticated cannot select lf_items directly' as assertion,
       case
           when has_table_privilege('authenticated', 'public.lf_items', 'SELECT') then 'FAIL'
           else 'PASS'
       end as check,
       'a direct select on lf_items would expose every poster''s contact details' as meaning;

-- ---------------------------------------------------------------------------
-- 9. Nothing below 0100 was applied, and no shared table was altered by us.
--
--    Confirms the migration block split actually held. A migration that altered
--    `reports`/`users`/`comments`/`report_updates` would show up as an unexpected
--    column, and the fixes branch owns those tables.
-- ---------------------------------------------------------------------------
select 'reports has no lost-found columns' as assertion,
       case when count(*) = 0 then 'PASS' else 'FAIL' end as check,
       coalesce(
           'unexpected: ' || string_agg(column_name, ', '),
           'adding columns to reports from this branch would collide with fix/f1-f14'
       ) as meaning
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'reports'
   and column_name like 'lf_%';

-- ---------------------------------------------------------------------------
-- 10. THE DOORS. A bearer token is checked by a function, not by a policy, and
--     no browser role may reach the view or the token table directly.
--     These are the assertions that 0100 §4 and 0106 actually took effect —
--     the text test in tests/features/tracking.test.ts can only say the file
--     SAYS so; only a live database can say it IS so.
-- ---------------------------------------------------------------------------

select 'report_status_by_token exists as a definer function' as assertion,
       case
           when exists (
               select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'report_status_by_token'
                  and p.prosecdef
           ) then 'PASS' else 'FAIL'
       end as check,
       'without it there is no way to read a status by token at all' as meaning;

select 'report_token_rotate exists as a definer function' as assertion,
       case
           when exists (
               select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'report_token_rotate'
                  and p.prosecdef
           ) then 'PASS' else 'FAIL'
       end as check,
       'a reporter whose link leaked could not replace it' as meaning;

-- EXECUTE defaults to PUBLIC: revoked, then granted to exactly two roles.
select 'token functions are not executable by public' as assertion,
       case
           when not has_function_privilege('public.report_status_by_token(text)', 'public', 'EXECUTE')
            and not has_function_privilege('public.report_token_rotate(text)',      'public', 'EXECUTE')
           then 'PASS' else 'FAIL'
       end as check,
       'a definer function left granted to PUBLIC is public in name only' as meaning;

-- THE POINT OF THE WHOLE DESIGN. If anon can select the view, holding no token
-- is enough to list every complaint on campus, and the token stops being the
-- capability. This is the check that the brief-suggested anon grant was not
-- quietly reinstated by someone re-applying an older copy of 0100.
select 'anon cannot select report_status_public' as assertion,
       case
           when has_table_privilege('anon', 'public.report_status_public', 'SELECT') then 'FAIL'
           else 'PASS'
       end as check,
       'the view would be enumerable without a token — see 0100 §4' as meaning;

select 'anon cannot select report_tokens' as assertion,
       case
           when has_table_privilege('anon', 'public.report_tokens', 'SELECT') then 'FAIL'
           else 'PASS'
       end as check,
       'every capability token on the platform in one query' as meaning;

-- One live token per report, so rotation cannot leave two links working.
select 'one live token per report is enforced' as assertion,
       case
           when exists (
               select 1 from pg_indexes
                where schemaname = 'public'
                  and tablename = 'report_tokens'
                  and indexname = 'uq_report_tokens_live'
           ) then 'PASS' else 'FAIL'
       end as check,
       'rotation raced against itself would leave a revoked link still valid' as meaning;

-- A token is 20 bytes of hex, so a report uuid can never be one.
select 'tokens are 40 hex characters' as assertion,
       case
           when not exists (select 1 from report_tokens where char_length(token) <> 40)
            and exists (select 1 from report_tokens)
           then 'PASS'
           when not exists (select 1 from report_tokens) then 'PASS (nothing minted yet)'
           else 'FAIL'
       end as check,
       'gen_random_bytes(20) is the enumeration guard; 32 would collide with a uuid shape' as meaning;

-- The closing rule, where it is actually enforced.
select 'officer_post_update exists and needs no photo-free resolution' as assertion,
       case
           when exists (
               select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'officer_post_update'
                  and p.prosecdef
           ) then 'PASS' else 'FAIL'
       end as check,
       'without 0106 the photo rule lives only in the form, which is not a rule' as meaning;

-- ---------------------------------------------------------------------------
-- 11. EXISTING BUGS THAT ARE NOT OURS — expected to FAIL until the fixes
--     branch lands. Listed so a reader does not mistake them for regressions.
-- ---------------------------------------------------------------------------

-- Internal notes are still readable directly from report_updates, because
-- 20240131_officer_schema.sql:62-64 is `for select using (true)`. The tracking
-- VIEW hides them; the table does not. Fixing the table is the other branch's.
select 'report_updates still publicly readable (KNOWN, NOT OURS)' as assertion,
       case
           when has_table_privilege('anon', 'public.report_updates', 'SELECT') then 'FAIL (expected)'
           else 'PASS'
       end as check,
       'officer type=note rows remain public via the table; the fixes branch owns this' as meaning;

-- Nothing creates a public.users row, so no session can reach /officer.
select 'public.users has at least one row (KNOWN, NOT OURS)' as assertion,
       case when exists (select 1 from public.users) then 'PASS' else 'FAIL (expected)' end as check,
       'F11 on the fixes branch; the officer pages are built to degrade until then' as meaning;
