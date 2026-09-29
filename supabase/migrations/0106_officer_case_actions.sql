-- 0106_officer_case_actions.sql — the product rule, in the database
--
-- "Whoever does the closing does not get to assert that it is closed."
--
-- In this app the assertion is not a person's word, it is a photograph of the
-- finished work. That rule is currently broken in the live repo —
-- components/officer/work-console.tsx collects a resolution photo and discards
-- it, and app/actions/submit-report.ts-style anon-key writes let a status be set
-- by anyone — and a rule that lives only in a React form is a rule that lives
-- until someone posts a cURL request. So the check goes in here as well, as a
-- `security definer` function that the officer console calls.
--
-- Additive: no `alter table` on reports, report_updates, users or comments —
-- those belong to the fixes branch. It writes to existing columns only.
--
-- WHAT THIS DOES NOT DO: assign a case to anybody, or claim one. A complaint
-- routes to the officer responsible for its category or venue, and that routing
-- is a separate change; an RPC here that set `officer_id` would be inventing an
-- assignment policy that the routing work has not agreed to yet. Posting a
-- progress update or closing with a photo needs no assignment.

begin;

-- ---------------------------------------------------------------------------
-- 1. The officer write path: post a progress update, an internal note, or the
--    resolution that closes a case.
--
--    Authorisation is a real principal — `auth.uid()` looked up in `public.users`
--    by role — not a value in a query parameter. That distinction is the whole
--    lesson of the lf_claims policies in 0102 §7: RLS evaluates the row and
--    cannot see a request, so anything token-shaped has to be checked inside the
--    function that takes it. Here there is no token at all: an officer is a
--    session, and the session is what is tested.
--
--    KNOWN LIMITATION, stated rather than discovered: `public.users` is empty
--    today — nothing anywhere in the repo creates a row (the fixes branch owns
--    that as F11). So this function refuses every caller until that is fixed.
--    That is the correct failure: a write surface that authorises against an
--    empty directory must say no, and the console degrades to an explanatory
--    empty state instead of offering a button that cannot work.
-- ---------------------------------------------------------------------------
create or replace function public.officer_post_update(
    p_report_id uuid,
    p_type text,
    p_description text,
    p_image_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    v_officer uuid;
    v_update  uuid;
begin
    select u.id
      into v_officer
      from users u
     where u.id = auth.uid()
       and u.role in ('official', 'admin');

    if v_officer is null then
        -- One message for "not signed in", "not a user row", and "not an
        -- officer", so the surface cannot be probed for which roles exist.
        raise exception 'not_officer';
    end if;

    if p_report_id is null or not exists (select 1 from reports r where r.id = p_report_id) then
        raise exception 'no_such_report';
    end if;

    if p_type is null or p_type not in ('progress', 'resolution', 'note') then
        raise exception 'bad_type';
    end if;

    -- THE RULE. A case is not closed on an officer's word alone.
    if p_type = 'resolution' and (p_image_url is null or btrim(p_image_url) = '') then
        raise exception 'resolution_needs_photo';
    end if;

    if coalesce(btrim(p_description), '') = '' and p_image_url is null then
        raise exception 'empty_update';
    end if;

    insert into report_updates (report_id, officer_id, type, description, image_url)
    values (
        p_report_id,
        v_officer,
        p_type,
        btrim(coalesce(p_description, '')),
        nullif(btrim(coalesce(p_image_url, '')), '')
    )
    returning id into v_update;

    -- Only a resolution changes the report's state, and it is the row written
    -- above that makes that true. Progress notes and internal notes leave the
    -- status where it is: an officer describing work is not the same event as
    -- an officer finishing it.
    if p_type = 'resolution' then
        update reports
           set status = 'RESOLVED'
         where id = p_report_id;
    end if;

    return v_update;
end;
$$;

-- EXECUTE defaults to PUBLIC, so this is public in name only until revoked and
-- re-granted. `anon` gets nothing: an update is authored by a person with a role.
revoke all on function public.officer_post_update(uuid, text, text, text) from public;
grant execute on function public.officer_post_update(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The officer read path: one case with its FULL timeline, internal notes
--    included.
--
--    An officer is the audience notes are written for, so this returns them —
--    marked, never silently. The citizen-facing surface is a different projection
--    (report_status_public in 0100), and the two must not be conflated: same
--    rows, different scope.
-- ---------------------------------------------------------------------------
create or replace function public.officer_case_timeline(p_report_id uuid)
returns table (
    id uuid,
    officer_id uuid,
    officer_name text,
    type text,
    description text,
    image_url text,
    created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_officer uuid;
begin
    select u.id
      into v_officer
      from users u
     where u.id = auth.uid()
       and u.role in ('official', 'admin');

    if v_officer is null then
        raise exception 'not_officer';
    end if;

    return query
    select ur.id,
           ur.officer_id,
           au.name::text,
           ur.type,
           ur.description,
           ur.image_url,
           ur.created_at
      from report_updates ur
      left join public.users au on au.id = ur.officer_id
     where ur.report_id = p_report_id
     order by ur.created_at;
end;
$$;

revoke all on function public.officer_case_timeline(uuid) from public;
grant execute on function public.officer_case_timeline(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Where the proof photo lives.
--
--    `report-images` already exists and 0103 scoped its anonymous writes to the
--    `reports/` prefix, so a new prefix is the only way to write officer evidence
--    without touching either the fixes branch's policies or 0103's. Officer
--    uploads are auth-gated and prefix-gated, in the same shape as lf-items/.
--
--    READ stays public, and deliberately so: the photograph is the evidence the
--    citizen is owed, and it appears on their tracking page. An unlisted URL is
--    not a security control here — the report image path already is public by
--    design in this prototype — but it is worth saying plainly that an officer's
--    photo of a fixed gutter is not sensitive in the way a reporter's photo can
--    be.
-- ---------------------------------------------------------------------------

drop policy if exists "Officers can insert evidence" on storage.objects;
create policy "Officers can insert evidence"
  on storage.objects for insert
  with check (
    bucket_id = 'report-images'
    and (storage.foldername(name))[1] = 'officer-evidence'
    and exists (select 1 from users u where u.id = auth.uid() and u.role in ('official','admin'))
  );

drop policy if exists "Officers can update their evidence" on storage.objects;
create policy "Officers can update their evidence"
  on storage.objects for update
  using (
    bucket_id = 'report-images'
    and (storage.foldername(name))[1] = 'officer-evidence'
    and exists (select 1 from users u where u.id = auth.uid() and u.role in ('official','admin'))
  );

drop policy if exists "Officers can delete their evidence" on storage.objects;
create policy "Officers can delete their evidence"
  on storage.objects for delete
  using (
    bucket_id = 'report-images'
    and (storage.foldername(name))[1] = 'officer-evidence'
    and exists (select 1 from users u where u.id = auth.uid() and u.role in ('official','admin'))
  );

commit;
