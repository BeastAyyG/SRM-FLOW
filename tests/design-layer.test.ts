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

/**
 * The markup, without the prose about it. These rules are searched for as text, and this file
 * explains the violations it just banned — so a comment-only match would fail the build for
 * writing the thing down.
 */
function codeOf(file: string): string {
    return readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '');
}

const relative = (f: string): string => f.slice(process.cwd().length + 1).replaceAll('\\', '/');
const sourcesUnder = (...dirs: string[]): string[] => dirs.flatMap((d) => filesUnder(d));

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

describe('type', () => {
    it('asks for faces the app actually ships', () => {
        // A stack that names an unloaded font resolves to the OS default anyway — so the token
        // was describing one face while the reader was shown another. System faces arrive with
        // optical sizing and the platform's own tracking table, and cost no request on the path
        // to the first response.
        expect(css).toMatch(/--font-sans:\s*system-ui/);
        expect(css).toMatch(/--font-mono:\s*ui-monospace/);
        expect(layout).not.toMatch(/next\/font/);
        expect(css).toMatch(/font-optical-sizing:\s*auto/);
    });

    it('tracks by size rather than with one value for every size', () => {
        const body = css.match(/body\s*\{[^}]*\}/)?.[0] ?? '';
        expect(body, 'body carries a blanket negative track').toMatch(/letter-spacing:\s*0;/);
        expect(css).toMatch(/h1\s*\{\s*letter-spacing:\s*-0\.025em;\s*line-height:\s*1\.1;\s*\}/);
        expect(css).toMatch(/h3,\s*h4,\s*h5,\s*h6\s*\{\s*letter-spacing:\s*-0\.01em;\s*\}/);
    });

    it('lets the reader zoom the page', () => {
        // Pinch-zoom is how a low-vision reader uses a dense console; a layout that breaks at 2x
        // is the thing to fix, not the control to take away.
        expect(layout).not.toMatch(/maximumScale:/);
        expect(layout).not.toMatch(/userScalable:\s*false/);
    });
});

describe('the emergency surface', () => {
    it('speaks the token palette, because its ground changes with the theme', () => {
        // `.surface-translucent` is 82% of --bg-surface: #27272A at night, #FFFFFF by day. The
        // banner carried text-white for its title and text-red-100 for its body, so the one
        // message in the app that must never be missed went unread for a reader who picked the
        // light theme. A surface that moves has to be painted with tokens that move with it.
        const banner = readFileSync(join(process.cwd(), 'components', 'emergency-alert-banner.tsx'), 'utf8');
        expect(banner).toContain('surface-translucent');
        expect(banner).not.toMatch(/\b(?:text|bg|border|ring|shadow|fill)-(?:white|black)(?:\/\d+)?\b/);
        expect(banner).not.toMatch(/(?:bg|text|border|ring|from|to|shadow)-(?:neutral|slate|gray|zinc|red|orange|amber|yellow|green|emerald|teal|cyan|sky|blue|indigo|purple|rose)-\d/);
        expect(banner).toMatch(/text-\[var\(--text-primary\)\]/);
        expect(banner).toMatch(/text-\[var\(--text-secondary\)\]/);
    });
});

describe('feedback that does not take the page over', () => {
    it('never reports an action result through a native modal', () => {
        // alert() stops the page, is not the app's material, and describes the outcome from
        // outside the control that caused it. Every result lives inline, next to its cause.
        const offenders = sourcesUnder('app', 'components')
            .filter((f) => /\balert\s*\(/.test(codeOf(f)));
        expect(offenders.map(relative).join(', '), 'native alert() reintroduced').toBe('');
    });
});

describe('the modal scrim', () => {
    it('dims in both themes, because a white veil is not a dim', () => {
        // The scrim was built from the page background, which in the light theme is #FFFFFF —
        // so opening a sheet lit the page up instead of pushing it back. A dim is a dim in every
        // theme, and iOS says so too.
        const rule = css.match(/\.scrim-translucent\s*\{[^}]*\}/)?.[0] ?? '';
        expect(rule).toContain('var(--scrim)');

        const blocks = [
            css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '',
            css.match(/\.light\s*\{([\s\S]*?)\n\}/)?.[1] ?? '',
        ];
        for (const block of blocks) {
            const scrim = /--scrim:\s*rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)/
                .exec(block.replace(/\s+/g, ' '));
            if (!scrim) throw new Error('--scrim is not a dark translucent colour in this theme');
            const [r, g, b, a] = [Number(scrim[1]), Number(scrim[2]), Number(scrim[3]), Number(scrim[4])];
            expect(Math.max(r, g, b), 'a scrim must be near-black, not paper').toBeLessThan(48);
            expect(a, 'a scrim must be strong enough to separate a sheet').toBeGreaterThanOrEqual(0.35);
        }
    });

    it('keeps the dim when blur is taken away', () => {
        // Both preference fallbacks strip backdrop-filter. If they also recoloured the scrim to a
        // surface token, the modal would lose its ground exactly for the readers asking for less.
        for (const query of ['prefers-reduced-transparency: reduce', 'prefers-contrast: more']) {
            const block = css.match(new RegExp(`@media \\(${query}\\)\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
            expect(block, `${query} never answers the scrim`).toContain('.scrim-translucent');
            expect(block.match(/\.scrim-translucent\s*\{([\s\S]*?)\}/)?.[1] ?? '')
                .not.toMatch(/background:\s*var\(--bg-(pure|deep|surface)\)/);
        }
    });
});

describe('gesture surfaces track the finger', () => {
    it('does not animate a swipe only when the gesture ends', () => {
        // §3 and §11: a CSS transition on a draggable element cannot be grabbed mid-flight. The
        // track writes its own transform per frame, so the markup must not also promise one.
        const offenders = sourcesUnder('app', 'components')
            .filter((f) => /onTouch(Start|Move|End)=/.test(codeOf(f)));
        expect(offenders.map(relative).join(', '),
            'touch handlers again — use pointer events and track 1:1').toBe('');
    });
});

describe('animation hygiene', () => {
    it('never animates layout properties with a blanket transition', () => {
        // `transition-all` also transitions width, padding and border-width, so every hover on a
        // chip re-lays-out the row it sits in. §11: transform and opacity are the cheap channels.
        const offenders = sourcesUnder('app', 'components')
            .filter((f) => codeOf(f).includes('transition-all'));
        expect(offenders.map(relative).join(', '), 'transition-all reintroduced').toBe('');
    });

    it('routes every blur through a class the preference fallbacks can reach', () => {
        // `backdrop-blur-*` written in markup cannot be answered by the
        // prefers-reduced-transparency block, which selects on class names.
        const offenders = sourcesUnder('app', 'components')
            .filter((f) => /backdrop-blur/.test(codeOf(f)));
        expect(offenders.map(relative).join(', '), 'inline backdrop-blur reintroduced').toBe('');
    });
});
