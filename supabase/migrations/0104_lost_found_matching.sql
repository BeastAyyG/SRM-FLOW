-- 0104_lost_found_matching.sql — candidate generation for lost <-> found pairing
--
-- Matching is SEMANTIC, not spatial. The source project (lostlink) pairs items
-- with Gemini: description similarity, then weighted metadata, then image
-- similarity. That drops the PostGIS / bounding-box work entirely — there is no
-- PostGIS in this project, and on a single campus with ~14 named locations a
-- geo box adds nothing over an item_type + location-text match.
--
-- The important property, inherited from lostlink and kept: the cheap
-- pre-filter runs BEFORE any AI call, and the tiers early-continue, so the
-- expensive vision tier only ever sees items that already passed a text
-- comparison. This view is that pre-filter, done in SQL for free.
--
-- The weighted scoring itself lives in lib/lost-found/match.ts as a pure
-- function, because it is unit-testable there without Supabase.

begin;

-- ---------------------------------------------------------------------------
-- Candidate pairs: opposite kind, same item_type, both still open, neither
-- flagged. Deliberately broad — it is a candidate list, not a result. A human
-- confirms; nothing here asserts a match.
-- ---------------------------------------------------------------------------
create or replace view public.lf_match_candidates
with (security_invoker = true)
as
select
    l.id            as lost_id,
    l.public_token  as lost_token,
    f.id            as found_id,
    f.public_token  as found_token,

    l.item_type,
    l.color         as lost_color,
    f.color         as found_color,
    l.brand         as lost_brand,
    f.brand         as found_brand,
    l.location      as lost_location,
    f.location      as found_location,

    -- Coarse signal, free, and enough to order candidates before spending
    -- anything on Gemini. Exact match on location text is the strongest cheap
    -- signal a campus has.
    case
        when lower(coalesce(l.location, '')) = lower(coalesce(f.location, ''))
            and coalesce(l.location, '') <> '' then 1.0
        when l.item_type = f.item_type then 0.5
        else 0.0
    end              as prefilter_score,

    abs(extract(epoch from (f.created_at - l.created_at)) / 3600.0) as hours_apart

from lf_items l
join lf_items f
  on f.kind = 'lost'
 and l.kind = 'found'
 and l.item_type = f.item_type
 and l.id <> f.id
 and l.flagged = false
 and f.flagged = false
 and l.status in ('open', 'claim_pending')
 and f.status in ('open', 'claim_pending')
 -- A window, so an old unclaimed listing does not match against everything.
 and l.created_at > now() - interval '60 days'
 and f.created_at > now() - interval '60 days'
 -- Don't propose an item back to the person who reported it.
 and f.owner_id is distinct from l.owner_id;

grant select on public.lf_match_candidates to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Item types. A fixed vocabulary beats free text, because the whole matching
-- cascade pre-filters on it before any AI call — so the first thing the model
-- ever sees is already a plausible candidate.
--
-- Kept in sync with lib/lost-found/types.ts.
-- ---------------------------------------------------------------------------
create table if not exists lf_item_types (
    slug text primary key,
    label text not null,
    position int not null default 0
);

insert into lf_item_types (slug, label, position) values
    ('electronics',  'Electronics',        1),
    ('keys',        'Keys',               2),
    ('wallet',      'Wallet / Purse',     3),
    ('clothing',    'Clothing',           4),
    ('bag',         'Bag / Backpack',     5),
    ('jewellery',   'Jewellery / Watch',  6),
    ('book',        'Book / Notebook',    7),
    ('id_card',     'ID / Cards',         8),
    ('pet',         'Pet',                9),
    ('other',       'Other',             10)
on conflict (slug) do update
    set label = excluded.label,
        position = excluded.position;

grant select on public.lf_item_types to anon, authenticated;

commit;
