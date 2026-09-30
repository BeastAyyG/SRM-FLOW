import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { statusClasses } from '@/lib/display';

/**
 * A status chip is 10px uppercase text on a 15% tint of its own hue. That combination is the one
 * place this app's colour system most easily produces unreadable text, because tinting a surface
 * with a hue barely changes its luminance — `--info` on `--info-bg` measures 4.05:1, and a browser
 * probe found it on the officer queue. The `-text` role tokens are the fix; this pins the helper
 * that composes the chip classes so a future caller cannot quietly reach for the raw hue again.
 */
describe('status chips', () => {
    it.each([
        ['RESOLVED', '--success-text', '--success-bg'],
        ['IN_PROGRESS', '--info-text', '--info-bg'],
        ['OPEN', '--warning-text', '--warning-bg'],
    ])('%s pairs %s with its tint', (status, textToken, bgToken) => {
        const classes = statusClasses(status);
        expect(classes).toContain(`text-[var(${textToken})]`);
        expect(classes).toContain(`bg-[var(${bgToken})]`);
    });

    it('never prints a bare hue on its own tint', () => {
        for (const status of ['RESOLVED', 'IN_PROGRESS', 'OPEN']) {
            const classes = statusClasses(status);
            for (const hue of ['--info', '--warning', '--success', '--cta-light', '--brand-light']) {
                expect(classes, `${status} prints ${hue} directly`).not.toContain(`text-[var(${hue})]`);
            }
        }
    });

    it('defines every -text role token in both themes', () => {
        const css = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8');
        for (const token of ['--critical-text', '--warning-text', '--success-text', '--info-text']) {
            // A token only used by the dark theme would still pass every other check here while
            // being unreadable in light mode, which is the regression that actually happened.
            const occurrences = css.match(new RegExp(`${token}:`, 'g')) ?? [];
            expect(occurrences.length, `${token} should appear in both :root and .light`).toBeGreaterThanOrEqual(2);
        }
    });
});
