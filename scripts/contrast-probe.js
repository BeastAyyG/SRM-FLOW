/**
 * Page-side contrast probe. Paste into a browser console, or feed to a CDP/Playwright
 * `page.evaluate`, to measure the running app instead of trusting the palette.
 *
 * Why this exists: `tsc`, eslint and ~1000 unit tests were all green while the officer console
 * shipped 24 small labels at 3.08:1 and the timetable's kind chips at 2.84:1. Contrast is a
 * property of what renders, so it has to be measured on what renders. tests/contrast.test.ts
 * checks the token pairings statically; this checks the page actually composed from them.
 *
 * Rules applied are WCAG 2.1 AA: 4.5:1 below 24px (or 18.66px bold), 3:1 at or above.
 * Decorative nodes (`aria-hidden`) and non-text are skipped, because a bullet glyph carries no
 * information to fail.
 *
 * Usage: evaluate as an expression returning JSON, per page, in both themes — toggle by adding
 * the `light` class to <html> and removing `dark`.
 */
function contrastProbe() {
    const toRGB = (value) => {
        const m = (value || '').match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
        return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
    };
    const luminance = ({ r, g, b }) => {
        const f = (v) => {
            v /= 255;
            return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a, b) => {
        const l1 = luminance(a);
        const l2 = luminance(b);
        const hi = Math.max(l1, l2);
        const lo = Math.min(l1, l2);
        return (hi + 0.05) / (lo + 0.05);
    };
    // Text sits on whatever painted surface is nearest; a translucent chip counts as its tint.
    const backgroundOf = (el) => {
        let node = el;
        while (node && node !== document.documentElement) {
            const c = toRGB(getComputedStyle(node).backgroundColor);
            if (c && c.a > 0.5) return c;
            node = node.parentElement;
        }
        return { r: 24, g: 24, b: 27, a: 1 };
    };

    const failures = [];
    let checked = 0;
    for (const el of document.querySelectorAll('body *')) {
        const text = (el.textContent || '').trim();
        if (!text || el.children.length > 0) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.opacity === '0') continue;
        if (el.getAttribute('aria-hidden') === 'true') continue;
        const fg = toRGB(cs.color);
        if (!fg) continue;
        checked += 1;
        const cr = ratio(fg, backgroundOf(el));
        const size = parseFloat(cs.fontSize);
        const bold = parseInt(cs.fontWeight || '400', 10) >= 700;
        const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
        if (cr < need) {
            failures.push({
                text: text.slice(0, 40),
                px: Math.round(size),
                measured: +cr.toFixed(2),
                needs: need,
                color: cs.color,
            });
        }
    }
    return {
        page: location.pathname,
        theme: document.documentElement.classList.contains('light') ? 'light' : 'dark',
        textNodes: checked,
        failures: failures.length,
        worst: failures.sort((a, b) => a.measured - b.measured).slice(0, 10),
    };
}
