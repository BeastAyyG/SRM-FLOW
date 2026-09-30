import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * One design language, enforced by ratchet.
 *
 * The app has a token palette in app/globals.css that adapts to light mode and to the
 * `prefers-reduced-transparency` / `prefers-contrast` requests. A hardcoded `bg-slate-800` or
 * `text-neutral-500` silently opts out of all three, which is how the officer console ended up a
 * second, non-adapting product built on top of the first.
 *
 * The allowlist is deliberate: pretending the last six legacy files are clean would be false, and
 * banning them outright would block unrelated work. So the list can only shrink — delete a file
 * from it as you migrate it, and adding one is a decision you have to make visible in a diff.
 */

const RAW = /(?:bg|text|border|ring|from|to|shadow)-(?:neutral|slate|gray|zinc)-\d/g;

/** Files still carrying a raw neutral palette, with the count at the time of writing. */
const ALLOWED = new Map<string, number>([
    ['app/profile/page.tsx', 1],
    ['components/feed/report-card.tsx', 3],
    ['components/map/index.tsx', 2],
    ['components/map/map-view.tsx', 2],
    ['components/ui/badge.tsx', 8],
]);

function tsxFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) return tsxFiles(path);
        return path.endsWith('.tsx') || path.endsWith('.ts') ? [path] : [];
    });
}

describe('one design language', () => {
    it('keeps the surfaces this build owns on the token palette', () => {
        const owned = [
            'app/officer',
            'app/lost-found',
            'app/report',
            'app/track',
            'app/timetable',
            'components/officer',
            'components/lost-found',
            'components/routing',
            'components/schedule',
            'components/track',
            'components/timetable',
            'components/feed',
            'components/ui/header.tsx',
        ];
        for (const root of owned) {
            const abs = join(process.cwd(), root);
            const files = statSync(abs).isDirectory() ? tsxFiles(abs) : [abs];
            for (const file of files) {
                const relative = file.slice(process.cwd().length + 1).replaceAll('\\', '/');
                // components/feed still carries report-card, which is on the allowlist below.
                if (ALLOWED.has(relative)) continue;
                const hits = readFileSync(file, 'utf8').match(RAW) ?? [];
                expect(hits, `${relative} uses a raw neutral palette: ${hits.join(', ')}`).toEqual([]);
            }
        }
    });

    it('shrinks or holds the legacy allowlist, never grows', () => {
        for (const [relative, recorded] of ALLOWED) {
            const path = join(process.cwd(), relative);
            if (!statSync(path, { throwIfNoEntry: false })) {
                throw new Error(`${relative} on the allowlist no longer exists — remove it`);
            }
            const count = (readFileSync(path, 'utf8').match(RAW) ?? []).length;
            expect(count, `${relative} gained raw palette uses`).toBeLessThanOrEqual(recorded);
        }
    });
});
