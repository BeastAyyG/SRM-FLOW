-- 0010 — Public report timeline view
--
-- Two problems, one cause. app/actions/get-updates.ts:29-36 joins
-- `users:officer_id (name, avatar_url)` to label each update, but the users read policy is
-- `using (auth.uid() = id)`, so for any visitor who is not that officer the join resolves to
-- null and every entry is attributed to the literal string 'Officer'.
--
-- Serving the timeline from a view fixes the attribution. Note that a view runs as its
-- owner and therefore reads PAST row level security: the `type <> 'note'` filter below is
-- not redundant with the policy added in 0008 — it is the only thing stopping internal
-- officer notes from being published again through this path.

begin;

create or replace view public.report_updates_public as
select
  u.id,
  u.report_id,
  u.officer_id,
  u.type,
  u.description,
  u.image_url,
  u.created_at,
  coalesce(p.name, 'Officer') as officer_name,
  p.avatar_url as officer_avatar
from report_updates u
left join users p on p.id = u.officer_id
where u.type <> 'note';

revoke all on public.report_updates_public from public;
grant select on public.report_updates_public to anon, authenticated;

commit;
