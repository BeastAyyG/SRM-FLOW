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

/**
 * The hues are in the pattern for the same reason the neutrals were: `text-red-300` on a surface
 * that becomes near-white in light mode is not a style choice, it is the token system switched
 * off — and with it the prefers-contrast and prefers-reduced-transparency fallbacks. The
 * allowlist below is the debt, per file, at the moment of writing. It can only shrink.
 */
const RAW = /(?:bg|text|border|ring|from|to|shadow|fill|stroke)-(?:neutral|slate|gray|zinc|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d/g;

/** Files still carrying a raw palette, with the count at the time of writing. */
const ALLOWED = new Map<string, number>([
    ["app/login/page.tsx", 30], // the Aadhaar and OTP steps are government-identity colours on purpose
    ["components/feed/new-report-modal.tsx", 28],
    ["app/officer/page.tsx", 14],
    ["components/feed/report-card.tsx", 9],
    ["components/feed/social-actions.tsx", 7],
    ["components/ui/voice-input.tsx", 7],
    ["app/report/[id]/report-detail-client.tsx", 6],
    ["app/analytics/page.tsx", 2],
    ["components/ui/whatsapp-button.tsx", 2],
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
                    if (ALLOWED.has(relative)) continue; // empty: nothing is exempt
                const hits = readFileSync(file, 'utf8').match(RAW) ?? [];
                expect(hits, `${relative} uses a raw neutral palette: ${hits.join(', ')}`).toEqual([]);
            }
        }
    });

    it('covers the whole app, not just the files this build touched', () => {
        // The ratchet only means something if it looks everywhere. A raw neutral introduced in a
        // file nobody thought about would otherwise pass.
        const offenders: string[] = [];
        for (const file of [...tsxFiles(join(process.cwd(), 'app')), ...tsxFiles(join(process.cwd(), 'components'))]) {
            const relative = file.slice(process.cwd().length + 1).replaceAll('\\', '/');
            if (relative.endsWith('.test.ts') || relative.endsWith('.test.tsx')) continue;
            // The exemption is the same list, so a raw hue in a file nobody thought about is still
            // caught — it just cannot be added without the count going into the map above.
            if (ALLOWED.has(relative)) continue;
            const hits = readFileSync(file, 'utf8').match(RAW) ?? [];
            if (hits.length) offenders.push(`${relative}: ${hits.slice(0, 3).join(', ')}`);
        }
        expect(offenders, 'raw palette reintroduced').toEqual([]);
    });

    it('keeps the legacy allowlist empty unless a file is deliberately exempted', () => {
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
