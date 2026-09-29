-- ============================================================================
-- 0110 — Complaint routing: the routing map and its audit trail
-- ----------------------------------------------------------------------------
-- Product decision (2026-09): a complaint is routed automatically to the
-- officer responsible for its category AND its venue. Officers work their own
-- queue; an admin maintains the map. This file creates the two new tables and
-- the one column on `reports` that routing needs. It changes no policy and no
-- function — those live in 0111 / 0112 / 0113.
--
-- Idempotent by construction: safe to re-run in the Supabase SQL editor.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- routing_rule — the map an admin maintains.
--
-- `venue is null` means "any venue for this category": that is the fallback
-- tier, so a category can be covered before its venues are enumerated.
-- `unique nulls not distinct (category, venue)` makes each tier addressable
-- exactly once (one rule per category/venue pair, and one category fallback).
-- ----------------------------------------------------------------------------
create table if not exists routing_rule (
  id                  uuid primary key default gen_random_uuid(),
  category            text not null,
  venue               text,
  officer_id          uuid not null references users (id) on delete restrict,
  backup_officer_id   uuid references users (id) on delete set null,
  active              boolean not null default true,
  note                text,
  updated_at          timestamptz default timezone('utc'::text, now()),
  updated_by          uuid references users (id) on delete set null,
  unique nulls not distinct (category, venue)
);

-- `on delete restrict` on officer_id is deliberate: a rule that still points at
-- somebody must be re-pointed, not silently orphaned. Deleting an officer who
-- owns a rule fails here rather than leaving a rule that routes to nobody.

comment on table routing_rule is
  'Routing map: (category, venue) -> responsible officer. venue IS NULL = category fallback tier.';
comment on column routing_rule.venue is
  'Human-readable venue. NULL = any venue for this category (fallback tier).';
comment on column routing_rule.backup_officer_id is
  'Used only when officer_id has no eligible users row (missing, or role not official/admin).';

create index if not exists idx_routing_rule_category
  on routing_rule (category);
create index if not exists idx_routing_rule_active
  on routing_rule (active);

-- ----------------------------------------------------------------------------
-- report_route — the audit trail. Every routed (or unroutable) report records
-- WHY it went where it went. One row per report; `attempted_at` is bumped on
-- every evaluation even when the assignment did not move, so "the map now says
-- X but the case stayed with Y" is visible (see route_report's conflict path).
-- ----------------------------------------------------------------------------
create table if not exists report_route (
  report_id        uuid primary key references reports (id) on delete cascade,
  category         text,
  venue            text,
  matched_rule_id  uuid references routing_rule (id) on delete set null,
  officer_id       uuid references users (id) on delete set null,
  reason           text not null check (reason in
    ('venue-rule', 'category-rule', 'backup', 'unrouted', 'manual')),
  routed_at        timestamptz default timezone('utc'::text, now()),
  attempted_at     timestamptz
);

-- 'manual' is the one value added to the agreed reason enum: an admin
-- reassignment is not any of the four automatic tiers, and recording it as
-- 'backup'/'category-rule' would make the audit trail lie. See HANDOFF.

comment on table report_route is
  'Audit trail for complaint routing: the rule that fired, the officer it chose, and why.';
comment on column report_route.reason is
  'venue-rule | category-rule = tier that fired; backup = tier fired but primary was ineligible; unrouted = no eligible officer; manual = admin override.';
comment on column report_route.matched_rule_id is
  'The rule that won the LAST evaluation. On the conflict path it is refreshed while officer_id is not, and that divergence is the recorded conflict.';

create index if not exists idx_report_route_officer
  on report_route (officer_id);
create index if not exists idx_report_route_reason
  on report_route (reason);

-- ----------------------------------------------------------------------------
-- reports.venue — the seam that fixes a discarded piece of user data.
--
-- The citizen submit modal asks the reporter for a human-readable location and
-- then throws it away: only lat/lng reach `reports` (see
-- components/feed/new-report-modal.tsx and app/actions/submit-report.ts, which
-- never send the typed location). Venue-based routing is impossible without a
-- venue, so the column lands here first.
--
-- STATUS: nullable and unpopulated. A later commit (owner's lane, not this one)
-- wires the modal to send it. Everything in this module must keep working while
-- venue IS NULL — that is exactly what the category fallback tier is for, and
-- route_report treats a NULL venue as "only category rules can match".
-- ----------------------------------------------------------------------------
alter table reports add column if not exists venue text;

comment on column reports.venue is
  'Human-readable venue of the complaint. Currently NULL for every row: the submit modal collects this text and discards it, keeping only coordinates. This column is the seam; a later commit populates it. Routing falls back to the category tier while it is NULL.';

-- ----------------------------------------------------------------------------
-- A routing change silently moves real work between real people, so the person
-- who changed it is recorded. `report_updates` is the officer's own audit
-- surface; this one belongs to the admin.
-- ----------------------------------------------------------------------------
create table if not exists routing_change_log (
  id           uuid primary key default gen_random_uuid(),
  rule_id      uuid references routing_rule (id) on delete cascade,
  report_id    uuid references reports (id) on delete cascade,
  action       text not null check (action in
    ('rule-created', 'rule-updated', 'rule-disabled', 'rule-enabled', 'rule-deleted', 'report-reassigned', 'report-rerouted')),
  detail       jsonb not null default '{}'::jsonb,
  actor_id     uuid references users (id) on delete set null,
  created_at   timestamptz default timezone('utc'::text, now())
);

comment on table routing_change_log is
  'Who moved whose work, and when. Written only by the admin definer functions in 0112.';

create index if not exists idx_routing_change_log_created
  on routing_change_log (created_at desc);

commit;
