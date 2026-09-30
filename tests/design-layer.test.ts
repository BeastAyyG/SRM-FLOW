import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

/**
 * The interaction layer, pinned.
 *
 * These rules live once, in app/globals.css, and every screen inherits them — which is exactly
 * why they need a test. A component cannot regress what it never declared; a single edit to a
 * token can quietly make the whole app feel dead again, and no unit test of any component would
 * notice. Each assertion below states the behaviour it protects, not the line of CSS.
 */

const css = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8');
const layout = readFileSync(join(process.cwd(), 'app', 'layout.tsx'), 'utf8');

function filesUnder(dir: string): string[] {
    const abs = join(process.cwd(), dir);
    return readdirSync(abs, { withFileTypes: true }).flatMap((entry) => {
        const path = join(abs, entry.name);
        if (entry.isDirectory()) return filesUnder(path.slice(process.cwd().length + 1));
        return path.endsWith('.tsx') ? [path] : [];
    });
}

describe('motion tokens', () => {
    it('eases out, so a change is fastest at the moment it starts', () => {
        expect(css).toMatch(/--ease-fluid:\s*cubic-bezier\(0\.25,\s*0\.1,\s*0\.25,\s*1\)/);
        // cubic-bezier(0.4, 0, 1, 1) is an ease-in: it leaves a control sitting still and then
        // accelerates away, which is the shape that makes a responsive UI feel laggy.
        expect(css).not.toMatch(/--transition-\w+:\s*\d+ms\s+cubic-bezier\(0\.4,\s*0,\s*1,\s*1\)/);
    });

    it('keeps press response inside a tenth of a second', () => {
        const fast = css.match(/--transition-fast:\s*(\d+)ms/)?.[1];
        expect(Number(fast)).toBeLessThanOrEqual(120);
    });

    it('animates only compositor-friendly properties on press', () => {
        const press = css.match(/button:not\(:disabled\)[^{]*\{([^}]*)\}/)?.[1] ?? '';
        expect(press).toContain('transform');
        for (const forbidden of ['width', 'height', 'margin', 'padding', 'top', 'left']) {
            expect(press, `transitioning ${forbidden} forces layout every frame`).not.toContain(forbidden);
        }
    });
});

describe('press feedback', () => {
    it('answers a touch-down with a scale, not only a colour', () => {
        const active = css.match(/:active[^{]*\{[^}]*transform:\s*scale\(/);
        expect(active, 'no :active transform found').toBeTruthy();
    });

    it('does not let a disabled control pretend to respond', () => {
        expect(css).toContain('button:not(:disabled):not([aria-disabled="true"]):active');
    });
});

describe('reduced motion', () => {
    it('removes travel but keeps comprehension cues', () => {
        const block = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
        expect(block).toContain('transition-property');
        expect(block).toMatch(/opacity/);
        expect(block).toMatch(/transform:\s*none/);
    });

    it('does not silence the interface by stopping every clock', () => {
        const block = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
        // Blanket `transition-duration: 0.01ms` on `*` also kills the opacity change that tells
        // a reader something happened. Animations may stop; transitions must not.
        expect(block).not.toMatch(/transition-duration:\s*0\.01ms/);
        expect(block).toMatch(/animation-duration:\s*0\.01ms/);
    });
});

describe('materials and brand', () => {
    it('derives the interactive glow from the brand token', () => {
        expect(css).not.toContain('rgba(0, 71, 171');
        expect(css).toMatch(/\.glass-card-interactive:hover\s*\{[^}]*var\(--brand-glow\)/);
    });

    it('answers a reduced-transparency request on every glass class', () => {
        const block = css.match(/@media \(prefers-reduced-transparency: reduce\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
        for (const cls of ['.glass-card', '.glass-card-static', '.glass-card-interactive']) {
            expect(block).toContain(cls);
        }
        expect(block).toMatch(/backdrop-filter:\s*none/);
    });

    it('keeps a keyboard focus ring on every element', () => {
        expect(css).toMatch(/\*:focus-visible\s*\{[^}]*outline:/);
    });
});

describe('wayfinding', () => {
    it('offers a skip link so a keyboard user is not trapped in the header', () => {
        expect(layout).toContain('Skip to content');
        expect(layout).toMatch(/href="#main"/);
        expect(layout).toMatch(/<main\s+id="main"/);
    });
});

describe('chrome material', () => {
    it('gives the persistent app bar a real translucent material', () => {
        // A Tailwind opacity modifier on an arbitrary custom-property colour
        // (`bg-[var(--bg-deep)]/90`) compiles to nothing at all, so the bar reads as translucent
        // in the source and opaque in the browser. The class form is asserted instead.
        const rule = css.match(/\.chrome-translucent\s*\{[^}]*\}/)?.[0] ?? '';
        expect(rule).toContain('color-mix');
        expect(rule).toMatch(/backdrop-filter: blur\(\d+px\)/);
    });

    it('fades the floating chrome instead of ruling the page in two', () => {
        // Apple's materials rule: where floating UI overlaps content, meet it with a soft edge,
        // not a hard 1px divider. A mask is the CSS way to do that, and it takes the blur with it.
        const rule = css.match(/\.chrome-translucent\s*\{[^}]*\}/)?.[0] ?? '';
        expect(rule).toMatch(/mask-image: linear-gradient/);
        expect(rule).toMatch(/border-bottom: none/);
    });

    it('does not let the officer console invent its own palette', () => {
        const officer = readFileSync(join(process.cwd(), 'app', 'officer', 'layout.tsx'), 'utf8');
        expect(officer).not.toMatch(/bg-slate-|text-slate-|border-slate-|bg-red-700/);
        expect(officer).toContain('var(--bg-pure)');
    });

    it('names every officer section distinctly in the phone bar', () => {
        const nav = readFileSync(join(process.cwd(), 'components', 'officer', 'officer-nav.tsx'), 'utf8');
        const shorts = [...nav.matchAll(/short: "([^"]+)"/g)].map((m) => m[1]);
        expect(shorts.length).toBeGreaterThan(3);
        expect(new Set(shorts).size, 'two officer sections share a mobile label').toBe(shorts.length);
        expect(shorts).toContain('Disputes');
    });
})

describe('animation hygiene', () => {
    it('never animates layout properties with a blanket transition', () => {
        // `transition-all` also transitions width, padding and border-width, so every hover on a
        // chip re-lays-out the row it sits in. §11: transform and opacity are the cheap channels.
        const offenders = filesUnder('app')
            .concat(filesUnder('components'))
            .filter((f) => readFileSync(f, 'utf8').includes('transition-all'));
        expect(offenders.map((f) => f.slice(process.cwd().length + 1)).join(', '),
            'transition-all reintroduced').toBe('');
    });

    it('routes every blur through a class the preference fallbacks can reach', () => {
        // `backdrop-blur-*` written in markup cannot be answered by the
        // prefers-reduced-transparency block, which selects on class names.
        const offenders = filesUnder('app')
            .concat(filesUnder('components'))
            .filter((f) => /backdrop-blur/.test(readFileSync(f, 'utf8')));
        expect(offenders.map((f) => f.slice(process.cwd().length + 1)).join(', '),
            'inline backdrop-blur reintroduced').toBe('');
    });
});
