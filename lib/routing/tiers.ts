import {
    isEligibleOfficerRole,
    isKnownCategory,
    isKnownVenue,
    normalizeCategory,
    normalizeVenue,
    type RouteDecision,
    type RoutePreview,
    type RouteTarget,
    type RouteTier,
    type RoutingRule,
    type RuleTrace,
    type UnroutedBecause,
} from "./types";

/**
 * Tier selection — the pure reading of `route_report()` in
 * `supabase/migrations/0111_route_report.sql`.
 *
 * ## Why this file exists next to the SQL rather than instead of it
 *
 * The database is the only thing that can *apply* a route: it is the only place
 * that knows `users.role` for certain and the only writer of
 * `report_assignments`. But an admin about to change the map needs to know what
 * the change does BEFORE saving it, and the officer queue needs to explain itself
 * without a round trip. Both of those read this file.
 *
 * Which means this is a second implementation of one decision, and a duplicate
 * that can drift is worse than no duplicate at all. Two things hold it together:
 *
 *   1. `0111` marks each tier with a `-- tier: <name>` comment, and
 *      `tests/routing/tiers.test.ts` asserts that the set of markers in that SQL
 *      is exactly the set of tiers this file searches. Rename a tier in one place
 *      and a test fails rather than the two quietly disagreeing forever.
 *   2. Every row of the shared fixture in `tests/routing/fixtures/rules.ts` is
 *      resolved by BOTH this function and by the SQL's own predicate text, so a
 *      change to either side has to be made in both or the comparison fails.
 *
 * ## The order, and why it is this order
 *
 * venue-rule -> category-rule -> backup -> unrouted. Specificity first: the
 * officer who looks after the Hostel Girls' mess is wrong for the Library. Then
 * the category's fallback, which is what lets a category be covered before all
 * its venues are enumerated. Then the matched rule's backup, which is an
 * *outcome* of a tier rather than a tier itself — the rule still fired, its
 * primary simply could not take the case, and `reason` records that so the audit
 * trail says who really got it and why. Then unrouted, which is a real state with
 * a visible pile behind it and not a silent failure.
 *
 * ## What is deliberately NOT here
 *
 * No IO, and no `lib/supabase*` import. A rule the caller can see is a rule this
 * function can use; deciding *who may see which rule* is RLS's job (`0113`) and
 * the action layer's job (`app/actions/routing.ts`), not the resolver's.
 *
 * No "route to whoever is free". Load-awareness would make the outcome
 * unexplainable to the two people it moves work between, and the preview would
 * stop being a promise.
 */

/**
 * The resolver's candidate order: most recently updated first, rows with no
 * `updated_at` last, then id ascending so the choice is total and reproducible.
 *
 * Mirrors `order by rr.updated_at desc nulls last, rr.id` in `0111`. A `unique
 * nulls not distinct (category, venue)` means two rules can never occupy the same
 * slot, so this only ever decides between rules in DIFFERENT slots that both
 * apply — which cannot happen for the two tiers as written. It is here because
 * `list_routing_rules()` uses the same order for display, and a preview that
 * picks a winner in a different order from the one the table shows is a preview
 * the admin cannot check by eye.
 */
export function compareRuleCandidates(a: RoutingRule, b: RoutingRule): number {
    const at = a.updatedAt ?? null;
    const bt = b.updatedAt ?? null;

    // `desc nulls last`: a present timestamp outranks an absent one.
    if (at !== bt) {
        if (at === null) return 1;
        if (bt === null) return -1;
        return Date.parse(bt) - Date.parse(at);
    }

    // Total, so a tie never makes the outcome depend on input order. Postgres
    // orders `uuid` by byte value; the canonical text form sorts identically
    // because it is hex digits in the same sequence.
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Specificity, coarsest to finest. Used for the admin's ordering of the map and
 * for the preview's explanation, never for selection — selection is tier by tier.
 */
export function specificityOf(rule: RoutingRule): RouteTier {
    return rule.venue === null ? "category-rule" : "venue-rule";
}

/**
 * The tiers the resolver searches, in order. `0111` marks each one with a
 * `-- tier: <name>` comment and `tests/routing` asserts this list against the
 * markers as they appear in that file, so renaming or reordering a tier in one
 * place fails a test instead of silently splitting the two implementations.
 */
export const SEARCH_TIERS = ["venue-rule", "category-rule"] as const satisfies readonly RouteTier[];

/**
 * Every reason the automatic path can produce, in the order the resolver can reach
 * them. `manual` is absent on purpose: it is written only by
 * `admin_reassign_report()`, which is a person deciding, not the map resolving.
 */
export const ROUTE_TIERS = ["venue-rule", "category-rule", "backup", "unrouted"] as const;

/** A rule is a candidate for the venue tier only if BOTH venues are present and equal. */
function matchesVenueTier(rule: RoutingRule, target: RouteTarget): boolean {
    const venue = normalizeVenue(target.venue);
    // `rr.venue = v_report.venue` in SQL: `= NULL` is never true, so a rule or a
    // report with no venue cannot match here. That is the whole fallback design,
    // and it is why an unpopulated venue column degrades instead of failing.
    if (rule.venue === null || venue === null) return false;
    return rule.active && rule.category === normalizeCategory(target.category) && rule.venue === venue;
}

/** A rule is a candidate for the category tier only if it is the category's fallback. */
function matchesCategoryTier(rule: RoutingRule, target: RouteTarget): boolean {
    return (
        rule.active &&
        rule.venue === null &&
        rule.category === normalizeCategory(target.category)
    );
}

function pickFirst(
    rules: readonly RoutingRule[],
    predicate: (rule: RoutingRule) => boolean
): RoutingRule | null {
    let winner: RoutingRule | null = null;

    for (const rule of rules) {
        if (!predicate(rule)) continue;
        if (winner === null || compareRuleCandidates(rule, winner) < 0) winner = rule;
    }

    return winner;
}

/**
 * Who the matched rule hands the case to, or nobody.
 *
 * The FK to `users` is not the test — `0110` will happily store an id that points
 * at a citizen's row or at a row that has been deleted. The test is the role, and
 * an ineligible primary drops to the backup; an ineligible backup drops to
 * unrouted rather than to the primary, because the primary was just proven
 * unusable and re-offering it would be a bug dressed as a fallback.
 */
function decideFromRule(rule: RoutingRule, tier: RouteTier): RouteDecision {
    if (isEligibleOfficerRole(rule.officerRole)) {
        return {
            reason: tier,
            officerId: rule.officerId,
            officerName: rule.officerName ?? null,
            matchedRuleId: rule.id,
            tier,
            usedBackup: false,
        };
    }

    if (rule.backupOfficerId && isEligibleOfficerRole(rule.backupRole)) {
        return {
            // The tier still fired; the person it names simply cannot take the
            // case. `backup` rather than the tier name is what keeps the audit
            // trail from claiming the wrong officer was the intended one.
            reason: "backup",
            officerId: rule.backupOfficerId,
            officerName: rule.backupName ?? null,
            matchedRuleId: rule.id,
            tier,
            usedBackup: true,
        };
    }

    return unrouted(rule);
}

function unrouted(matchedOrNull: RoutingRule | null): RouteDecision {
    const because: UnroutedBecause = matchedOrNull ? "ineligible-officer" : "no-rule";

    return {
        reason: "unrouted",
        officerId: null,
        officerName: null,
        // Kept on purpose when a rule did fire: "a rule exists but its officer is
        // gone" is the most actionable kind of unrouted there is, and an admin
        // staring at a pile cannot tell the two apart without this pointer.
        matchedRuleId: matchedOrNull?.id ?? null,
        tier: matchedOrNull ? specificityOf(matchedOrNull) : null,
        usedBackup: false,
        unroutedBecause: because,
    };
}

/**
 * Resolve one target against one map. The single decision function everything
 * else in this module is built from.
 */
export function resolveRoute(
    rules: readonly RoutingRule[],
    target: RouteTarget
): RouteDecision {
    const venueRule = pickFirst(rules, (rule) => matchesVenueTier(rule, target));
    if (venueRule) return decideFromRule(venueRule, "venue-rule");

    const categoryRule = pickFirst(rules, (rule) => matchesCategoryTier(rule, target));
    if (categoryRule) return decideFromRule(categoryRule, "category-rule");

    return unrouted(null);
}

/** Every active-or-not rule for a category, most specific first, for the preview. */
function traceConsidered(
    rules: readonly RoutingRule[],
    target: RouteTarget
): RuleTrace[] {
    const category = normalizeCategory(target.category);

    return rules
        .filter((rule) => rule.category === category)
        .sort((a, b) => {
            // Venue rules before the fallback: the reader is asking "who covers
            // THIS place", and the answer they did not write is the interesting one.
            const aIsFallback = a.venue === null;
            const bIsFallback = b.venue === null;
            if (aIsFallback !== bIsFallback) return aIsFallback ? 1 : -1;
            return compareRuleCandidates(a, b);
        })
        .map((rule) => ({
            ruleId: rule.id,
            venue: rule.venue,
            officerId: rule.officerId,
            officerName: rule.officerName ?? null,
            active: rule.active,
            eligible: isEligibleOfficerRole(rule.officerRole),
            note: rule.note ?? null,
        }));
}

/**
 * The admin's simulator: the outcome of a map that has not been saved yet.
 *
 * A routing change moves real work between real people, so the consequence is
 * shown before it is committed. This takes the CANDIDATE rule set — which may
 * include a rule that does not exist yet, and may exclude one that does — so
 * "what happens if I point Wi-Fi at Renu instead of Arjun" is answerable without
 * writing anything. `previewRoute` is the same `resolveRoute` the trigger uses,
 * over the same list, which is what makes the preview worth trusting.
 */
export function previewRoute(
    rules: readonly RoutingRule[],
    target: RouteTarget
): RoutePreview {
    const decision = resolveRoute(rules, target);
    const category = normalizeCategory(target.category);
    const venue = normalizeVenue(target.venue);
    const resolvedTarget: RouteTarget = { category, venue };

    return {
        ...decision,
        target: resolvedTarget,
        considered: traceConsidered(rules, resolvedTarget),
        categoryIsKnown: isKnownCategory(category),
        venueIsKnown: isKnownVenue(venue),
        // A venue was offered and the tier that answered was not the venue tier:
        // the case is being routed by category alone, whether or not anybody meant
        // that to happen. The admin has to be able to see the difference between
        // "I mapped this place" and "the fallback caught it".
        fellBackToCategoryTier: venue !== null && decision.tier === "category-rule",
        warnings: previewWarnings(rules, resolvedTarget, decision),
    };
}

/**
 * What is about to go wrong, in the order an admin can act on it.
 *
 * Every string here names a fix, not a feeling. The three that matter are the
 * three ways a map silently fails: a case with no venue at all (which is every
 * case, until the submit path sends venue), a rule whose officer is gone, and a
 * category whose only rules have been disabled.
 */
function previewWarnings(
    rules: readonly RoutingRule[],
    target: RouteTarget,
    decision: RouteDecision
): string[] {
    const warnings: string[] = [];

    if (target.venue === null) {
        warnings.push(
            "No venue on this complaint, so only a category fallback can catch it. Venue-specific rules cannot fire."
        );
    } else if (!isKnownVenue(target.venue)) {
        warnings.push(
            `"${target.venue}" is not one of the campus places in lib/campus.ts, so no rule built from that list can match it.`
        );
    }

    if (!target.category.trim()) {
        warnings.push("No category chosen, so nothing in the map can be looked up.");
    } else if (!isKnownCategory(target.category)) {
        warnings.push(
            `"${target.category}" is not one of the campus categories in lib/campus.ts. Reports filed under it only route if a rule names it exactly.`
        );
    }

    if (decision.reason === "unrouted") {
        if (decision.matchedRuleId) {
            warnings.push(
                "A rule matched but neither its officer nor its backup may be handed a complaint. The fix is the person's role, not another rule."
            );
        } else {
            const dormant = rules.filter(
                (rule) => rule.category === target.category && !rule.active
            );
            if (dormant.length > 0) {
                warnings.push(
                    `${dormant.length} ${dormant.length === 1 ? "rule" : "rules"} exist${dormant.length === 1 ? "s" : ""} for this category but ${dormant.length === 1 ? "it is" : "they are"} disabled. A disabled rule never wins.`
                );
            } else {
                warnings.push(
                    "Nothing in the map covers this category. Every complaint filed under it is parked until a rule exists."
                );
            }
        }
    }

    if (decision.usedBackup) {
        warnings.push(
            "Routing to the backup officer: the primary is not a usable officer account."
        );
    }

    if (target.venue !== null && decision.tier === "category-rule") {
        warnings.push(
            "This venue has no rule of its own, so the category fallback is answering instead."
        );
    }

    return warnings;
}

/**
 * Would this decision move a case off the officer who currently holds it?
 *
 * `route_report()` asks the same question before it writes, and adds a second
 * condition the pure core cannot see: whether any `report_updates` row exists.
 * That is the "never steal a live case" guard, and it lives in SQL because only
 * the database knows both facts at once. This function is the half the UI can
 * answer on its own, which is why an admin disabling a rule can be warned about
 * the consequences before they save rather than after.
 */
export function wouldMoveIncumbent(decision: RouteDecision, incumbentId: string | null): boolean {
    if (!decision.officerId) return false;
    if (!incumbentId) return true;
    return decision.officerId !== incumbentId;
}

/**
 * Would this map leave the target in the pile nobody owns?
 *
 * Named as a question because that is the question the admin is actually asking
 * while they edit. Used to put a warning on a rule being disabled that would
 * uncover a category.
 */
export function wouldLeaveUnrouted(
    rules: readonly RoutingRule[],
    target: RouteTarget
): boolean {
    return resolveRoute(rules, target).reason === "unrouted";
}

/** Categories on this campus that no active rule covers at all. */
export function categoriesWithNoRule(
    rules: readonly RoutingRule[],
    categories: readonly string[]
): string[] {
    const covered = new Set(
        rules.filter((rule) => rule.active).map((rule) => rule.category)
    );
    return categories.filter((category) => !covered.has(category));
}

/**
 * Rules whose named people cannot take the job. A rule is not evidence that a
 * person is an officer; this is how the map admits it is wrong.
 */
export function rulesWithIneligibleOfficer(rules: readonly RoutingRule[]): RoutingRule[] {
    return rules.filter(
        (rule) =>
            !isEligibleOfficerRole(rule.officerRole) ||
            (rule.backupOfficerId ? !isEligibleOfficerRole(rule.backupRole) : false)
    );
}
