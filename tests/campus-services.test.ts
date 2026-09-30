import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { CAMPUS_MODULES, CAMPUS_SERVICES, EXTERNAL_APPS } from '../lib/destinations';

/**
 * The campus destinations, pinned at the one place they are declared.
 *
 * Two of these four modules live outside this codebase, and that is the part a reader cannot see
 * coming from a link. So the split is asserted, the exit warning is asserted, and the header is
 * checked for having quietly re-forked its own copy of the list — which is how the two external
 * apps ended up reachable only from a hamburger menu in the first place.
 */

const tile = readFileSync(join(process.cwd(), 'components', 'ui', 'campus-services.tsx'), 'utf8');
const header = readFileSync(join(process.cwd(), 'components', 'ui', 'header.tsx'), 'utf8');
const home = readFileSync(join(process.cwd(), 'app', 'client-home.tsx'), 'utf8');

describe('campus destinations', () => {
    it('declares the four places a reader can go', () => {
        expect(CAMPUS_SERVICES.map((d) => d.label)).toEqual([
            'Lost & Found', 'Timetable', 'Queue Token', 'Campus Swap',
        ]);
        for (const d of CAMPUS_SERVICES) {
            expect(d.hint.length, `${d.label} says nothing about what is behind it`).toBeGreaterThan(12);
        }
    });

    it('keeps the routes inside the product and the apps outside it', () => {
        expect(CAMPUS_MODULES.every((d) => !d.external)).toBe(true);
        expect(CAMPUS_MODULES.every((d) => d.href.startsWith('/'))).toBe(true);
        expect(EXTERNAL_APPS.every((d) => d.external)).toBe(true);
        expect(EXTERNAL_APPS.every((d) => /^https:\/\//.test(d.href))).toBe(true);
    });

    it('warns before a tap leaves the app', () => {
        expect(tile).toContain('target="_blank"');
        expect(tile).toContain('rel="noopener noreferrer"');
        expect(tile).toContain('Opens a new tab');
        // The warning must be conditional on `external`, not painted on every tile: a reader who is
        // told they are leaving when they are not learns to ignore the label.
        expect(tile).toMatch(/destination\.external\s*\?/);
    });

    it('does not scale a link on press, where the reduced-motion filter cannot catch it', () => {
        // The global `prefers-reduced-motion` block suppresses transform transitions for buttons and
        // `.glass-card-interactive`, not for plain anchors. A transform here would travel for the
        // exact readers the filter exists to protect.
        expect(tile).not.toMatch(/active:scale|hover:scale/);
    });

    it('has one source of truth, read by both the header and the home screen', () => {
        expect(header).toContain('@/lib/destinations');
        expect(header).not.toMatch(/https:\/\/[a-z0-9-]+\.vercel\.app/);
        expect(home).toContain('CampusServices');
    });
});
