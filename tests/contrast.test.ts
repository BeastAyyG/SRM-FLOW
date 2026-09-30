import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Contrast, measured from the tokens rather than eyeballed.
 *
 * Screenshots are not available in this environment, so "does it read?" cannot be answered by
 * looking. This answers it arithmetically: hex values are parsed out of app/globals.css for both
 * themes and checked against WCAG 2.1 AA — 4.5:1 for body text, 3:1 for large text and non-text
 * boundaries.
 *
 * Scope note, because the first version of this file got it wrong: an earlier draft asserted
 * every accent token against every surface and reported 12 failures. Almost all of them were
 * pairings the app never renders — `--cta-light` and `--info` are chip text on a tinted
 * background, not body copy on white. Testing colours nobody combines turns a real signal into
 * noise, so the pairs below are the ones the design system sanctions, each named with where it
 * is used. Two of the twelve were genuine and are now fixed and pinned at the bottom of this
 * file: a 10px wordmark label at 3.08:1 and the XP readout's blue at 4.05:1, both found by
 * probing the running app in a browser.
 */

const css = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8');

function tokensFrom(block: string): Record<string, string> {
    const out: Record<string, string> = {};
    // Hex literals and rgba() tints are both tokens; the tints are the app's status backgrounds,
    // and a test that cannot see them cannot check the text that sits on them. No trailing `\b`:
    // a word boundary cannot follow the `)` of `rgba(...)`, which silently dropped every tint.
    const re = /(--[\w-]+):\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))/g;
    for (const match of block.matchAll(re)) {
        if (match[1] && match[2]) out[match[1]] = match[2].toLowerCase().replace(/\s+/g, "");
    }
    return out;
}

function themeTokens() {
    const root = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const light = css.match(/\.light\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    return { dark: tokensFrom(root), light: { ...tokensFrom(root), ...tokensFrom(light) } };
}

function toRgb(color: string, base = '#000000'): [number, number, number] {
    const rgba = /^rgba?\((\d+),(\d+),(\d+)(?:,([\d.]+))?\)$/.exec(color);
    if (rgba) {
        const a = rgba[4] === undefined ? 1 : Number(rgba[4]);
        const [br, bg, bb] = toRgb(base);
        // A tint is painted over whatever surface sits beneath it, so the colour a reader
        // actually sees is the blend — not the raw tint, and not the tint at full opacity.
        return [
            Math.round(Number(rgba[1]) * a + br * (1 - a)),
            Math.round(Number(rgba[2]) * a + bg * (1 - a)),
            Math.round(Number(rgba[3]) * a + bb * (1 - a)),
        ];
    }
    let h = color.replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const int = parseInt(h.slice(0, 6), 16);
    return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

function luminance([r, g, b]: [number, number, number]): number {
    const [rl, gl, bl] = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
}

export function contrastRatio(fg: string, bg: string, base = '#18181b'): number {
    const l1 = luminance(toRgb(fg, base));
    const l2 = luminance(toRgb(bg, base));
    const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
    return (hi + 0.05) / (lo + 0.05);
}

type Pairing = {
    fg: string;
    bg: string;
    used: string;
    large?: boolean;
    /** Which surface a translucent bg token is composited over; defaults to --bg-surface. */
    bgTintOver?: string;
};

/**
 * Small text: 4.5:1. `large` marks the cases that are >=24px, >=18.66px bold, or non-text
 * boundaries (icons, borders, focus rings) where AA asks 3:1.
 */
const PAIRINGS: readonly Pairing[] = [
    // Body and heading copy on each elevation of the app's own surfaces.
    { fg: '--text-primary', bg: '--bg-pure', used: 'page background, officer console body' },
    { fg: '--text-primary', bg: '--bg-deep', used: 'header chrome, sticky bars' },
    { fg: '--text-primary', bg: '--glass-bg', used: 'glass cards and sheets' },
    { fg: '--text-secondary', bg: '--bg-surface', used: 'list rows, table cells' },
    { fg: '--text-secondary', bg: '--glass-bg', used: 'card body copy' },
    { fg: '--text-muted', bg: '--bg-deep', used: 'secondary labels in the chrome bar' },
    { fg: '--text-muted', bg: '--glass-bg', used: 'wordmark sub-label, 10px — raised to muted from subtle' },
    { fg: '--text-muted', bg: '--bg-surface', used: 'muted meta text' },
    // The console's 10-12px labels: table headers, status tabs, count lines. These are small text,
    // so 4.5:1 applies — a browser probe measured the previous value at 3.08:1 on a card.
    { fg: '--text-subtle', bg: '--glass-bg', used: 'console micro-labels on a glass card' },
    { fg: '--text-subtle', bg: '--bg-surface', used: 'table header on a surface row' },
    // The timetable's course cards raise this surface, and both muted steps failed on it: the
    // previous values measured 4.07:1 and 3.51:1 at 11-12px. --bg-hover is deliberately absent —
    // it is a transient row highlight whose text brightens to --text-primary.
    { fg: '--text-muted', bg: '--bg-elevated', used: 'card meta text on a raised surface' },
    { fg: '--text-subtle', bg: '--bg-elevated', used: '11px schedule chips on a raised surface' },

    // Chip text on its own tint. These are the role tokens the badge and status classes use;
    // the raw hue tokens (--info, --warning, --success, --error) fail on their own 15% tint at
    // 3.35-3.59:1 because tint and text share a luminance, which is why -text tokens exist.
    { fg: '--success-text', bg: '--success-bg', bgTintOver: '--bg-surface', used: 'resolved status chip' },
    { fg: '--warning-text', bg: '--warning-bg', bgTintOver: '--bg-surface', used: 'open status chip' },
    { fg: '--info-text', bg: '--info-bg', bgTintOver: '--bg-surface', used: 'in-progress chip' },
    { fg: '--critical-text', bg: '--error-bg', bgTintOver: '--bg-surface', used: 'critical badge' },

    // Large type and bold display sizes: 3:1 floor.
    { fg: '--brand-light', bg: '--bg-deep', used: 'SRM FLOW Official wordmark, 18px bold', large: true },
    // 14px semibold is NOT large text, so this one is held to 4.5:1 — and that is the pairing
    // the light theme used to fail at 2.52:1 with the dark-theme #F87171 carried over unchanged.
    { fg: '--brand-lighter', bg: '--bg-deep', used: 'officer nav hover, 14px semibold' },

    // Medal fills carry their own text token, because the metal flips direction between themes:
    // a light gold needs dark digits, a dark gold needs white. --warning turned #B45309 in light
    // mode and the old `text-black` on it fell below AA - the regression these tokens exist to
    // prevent, which is why the pairing is asserted rather than trusted.
    { fg: '--medal-gold-text', bg: '--medal-gold-bg', used: 'rank 1 medal on the leaderboard' },
    { fg: '--medal-silver-text', bg: '--medal-silver-bg', used: 'rank 2 medal' },
    { fg: '--medal-bronze-text', bg: '--medal-bronze-bg', used: 'rank 3 medal' },
    // The FIXED ribbon on a feed card: the token pair flips together in each theme.
    { fg: '--bg-pure', bg: '--success', used: 'FIXED ribbon on a resolved card' },

    // The primary action is white on the brand gradient; both ends of the gradient are checked.
    { fg: '#ffffff', bg: '--brand', used: '.btn-primary label', large: true },
    { fg: '#ffffff', bg: '--brand-dark', used: '.btn-primary label at the gradient end', large: true },

    // Non-text boundaries that carry meaning (badges, inputs, chips) — 3:1.
    { fg: '--text-subtle', bg: '--bg-deep', used: 'mono micro-labels in the chrome bar' },
    // A 1px hairline between two cards is decoration, not a component boundary, so AA's 3:1
    // non-text rule does not apply to it. What does carry meaning is the input outline a reader
    // needs to find the field — and under `prefers-contrast: more` the app recolours it to
    // --text-subtle, which is the pairing tested here.
    { fg: '--text-subtle', bg: '--bg-pure', used: 'input boundary under prefers-contrast: more' },
];

const themes = [['dark', themeTokens().dark], ['light', themeTokens().light]] as const;

describe.each(themes)('the %s theme', (_name, tokens) => {
    it('defines every token the pairings refer to', () => {
        for (const pair of PAIRINGS) {
            for (const token of [pair.fg, pair.bg]) {
                if (!token.startsWith('--')) continue;
                expect(tokens[token], `${token} is not defined in ${_name}`).toBeTruthy();
            }
        }
    });

    it.each(PAIRINGS.map((p) => [p]))('%s on %s (%s)', (pair) => {
        const p = pair as Pairing;
        const fg = p.fg.startsWith('--') ? tokens[p.fg] : p.fg;
        const bg = p.bg.startsWith('--') ? tokens[p.bg] : p.bg;
        expect(fg, `${p.fg} undefined`).toBeTruthy();
        expect(bg, `${p.bg} undefined`).toBeTruthy();
        // A translucent token (--success-bg is an rgba tint) is composited over the surface the
        // component sits on, because that blend is the colour a reader is shown.
        const blendBase = tokens[p.bgTintOver ?? '--bg-surface'] ?? '#27272a';
        const ratio = contrastRatio(fg, bg, blendBase);
        const need = p.large ? 3 : 4.5;
        expect(
            ratio,
            `${p.fg} ${fg} on ${p.bg} ${bg} measures ${ratio.toFixed(2)}:1, needs ${need}:1 — used for ${p.used}`
        ).toBeGreaterThanOrEqual(need);
    });
});

describe('the regressions a browser probe caught and a type check could not', () => {
    it('rejects the wordmark label pairing it used to ship', () => {
        // --text-subtle on the glass surface, at 10px uppercase: measured 3.08:1 in the app.
        expect(contrastRatio('#71717a', '#27272a')).toBeLessThan(4.5);
        expect(contrastRatio('#a1a1aa', '#27272a')).toBeGreaterThanOrEqual(4.5);
    });

    it('rejects the XP readout pairing it used to ship', () => {
        // #3B82F6 on #27272A measured 4.05:1 for a 12px mono number.
        expect(contrastRatio('#3b82f6', '#27272a')).toBeLessThan(4.5);
        expect(contrastRatio('#fafafa', '#27272a')).toBeGreaterThanOrEqual(4.5);
    });
});
