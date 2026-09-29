import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { getRole, requireUser } from "@/lib/supabase/session";
import { listOfficers, listRules, getUnroutedReports } from "@/app/actions/routing";
import { DEMO_MODE } from "@/lib/demo/flags";
import RoutingConsole from "@/components/routing/routing-console";

export const dynamic = "force-dynamic";

export const metadata = { title: "Routing map" };

/**
 * The routing map, maintained.
 *
 * WHO MAY BE HERE is checked here as well as in every action, and the two checks
 * do different jobs: this one decides what the page is worth rendering at all,
 * the actions decide what a request may do. A server action is dispatched by its
 * id rather than by a path, so `middleware.ts` never runs for one and the /officer
 * gate above is not what protects a write — `routing_is_admin()` inside Postgres
 * is. If this file's check were removed the console would render for a citizen and
 * every button in it would refuse, which is a confusing UI but not a breach, and
 * that asymmetry is the reason it is written this way round.
 *
 * DEMO MODE is turned away rather than faked. A routing map that appears to move
 * complaints between officers who do not exist is the one demonstration in this
 * product that cannot be a demonstration: the consequence being previewed is a
 * real person's workload. So demo mode redirects to the queue, which does have
 * honest seeded data, instead of showing this.
 *
 * The reads are awaited here rather than in the client so a failure arrives as a
 * sentence about the migrations, and an admin who has applied 0110-0113 partially
 * learns that on load rather than on the first write.
 */

export default async function RoutingPage() {
    if (DEMO_MODE) redirect("/officer/queue");

    const userResult = await requireUser();

    if (!userResult.ok) {
        return (
            <GlassCard hover={false} className="mx-auto max-w-md space-y-3 text-center">
                <ShieldAlert
                    className="mx-auto h-6 w-6 text-[var(--warning)]"
                    aria-hidden="true"
                />
                <h1 className="text-lg font-semibold text-[var(--text-primary)]">
                    Sign in to edit the routing map
                </h1>
                <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                    The map decides which officer receives which complaint. Changing it needs a
                    session, and the database checks the role again on every write.
                </p>
                <Link href="/login" className="btn-secondary inline-block text-xs">
                    Sign in
                </Link>
            </GlassCard>
        );
    }

    const role = await getRole(userResult.data.id);

    if (role !== "admin") {
        return (
            <GlassCard hover={false} className="mx-auto max-w-md space-y-3 text-center">
                <ShieldAlert
                    className="mx-auto h-6 w-6 text-[var(--warning)]"
                    aria-hidden="true"
                />
                <h1 className="text-lg font-semibold text-[var(--text-primary)]">
                    Only an admin maintains the map
                </h1>
                <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                    {role === "official"
                        ? "Officers work the queue this map produces. Reading it is available to you at /officer/queue — changing who receives what is not, because a routing change moves other people's work."
                        : "This account is not an officer or an admin, so there is nothing here for it to change."}
                </p>
                <div className="flex justify-center gap-2">
                    <Link href="/officer/queue" className="btn-secondary text-xs">
                        Go to the queue
                    </Link>
                    <Link href="/" className="btn-secondary text-xs">
                        Citizen view
                    </Link>
                </div>
            </GlassCard>
        );
    }

    const [rulesResult, officersResult, unroutedResult] = await Promise.all([
        listRules(),
        listOfficers(),
        getUnroutedReports(),
    ]);

    // A console that rendered an empty map when the read failed would look exactly
    // like a campus with no rules, and the first thing an admin does about that is
    // write some. Say which of the two it is.
    const blocked = [rulesResult, officersResult, unroutedResult].find((result) => !result.ok);

    if (blocked && !blocked.ok) {
        return (
            <div className="space-y-4">
                <BackLink />
                <GlassCard hover={false} className="border-[var(--warning)] bg-[var(--warning-bg)]">
                    <h1 className="text-sm font-semibold text-[var(--text-primary)]">
                        The map could not be loaded
                    </h1>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                        {blocked.error}
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
                        Nothing has been changed, and nothing here is a picture of an empty map —
                        the rules are still whatever they were.
                    </p>
                </GlassCard>
            </div>
        );
    }

    return (
        <div className="space-y-5">
            <BackLink />

            <div>
                <h1 className="text-2xl font-bold leading-tight tracking-tight text-[var(--text-primary)]">
                    Routing map
                </h1>
                <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[var(--text-muted)]">
                    Each complaint goes to the officer responsible for its category at its venue.
                    A rule with no venue covers the whole category, and it is what catches the
                    complaints whose reporter gave no place. Work the map from the top down: fix
                    what is unrouted, then narrow the venues.
                </p>
            </div>

            <RoutingConsole
                rules={rulesResult.ok ? rulesResult.data : []}
                officers={officersResult.ok ? officersResult.data : []}
                unrouted={unroutedResult.ok ? unroutedResult.data : []}
                loadError={
                    unroutedResult.ok
                        ? undefined
                        : "The unrouted pile could not be read, so the count below is not evidence that nothing is waiting."
                }
            />
        </div>
    );
}

function BackLink() {
    // Wayfinding, in all three of its parts: where this is, where it leads, and
    // how to get out. The queue is where the map's consequences are actually
    // visible, so it is the way out that matters most.
    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <Link
                href="/"
                className="inline-flex items-center gap-2 text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:text-[var(--text-primary)] hover:underline"
            >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Citizen view
            </Link>
            <Link
                href="/officer/queue"
                className="text-[var(--text-muted)] underline-offset-4 transition-colors duration-200 hover:text-[var(--text-primary)] hover:underline"
            >
                Complaint queue
            </Link>
            <span className="ml-auto font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--text-subtle)]">
                Admin / routing
            </span>
        </div>
    );
}
