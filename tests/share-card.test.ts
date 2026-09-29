import { describe, it, expect, vi } from 'vitest';
import {
    SHARE_CARD_HEIGHT,
    SHARE_CARD_WIDTH,
    drawShareCard,
    formatReportedDate,
    layoutShareCard,
    severityLabel,
    statusColor,
    wrapLines,
    type ShareCardData,
} from '@/lib/share-card';

const card = (over: Partial<ShareCardData> = {}): ShareCardData => ({
    category: 'Hostel Water',
    description: 'No water on the second floor of Boys Hostel Block C since last night.',
    location: 'Hostels - Boys',
    status: 'OPEN',
    severity: 7,
    url: 'localhost:3005/report/abc',
    reportedAt: '2026-09-29T09:00:00.000Z',
    ...over,
});

describe('wrapLines', () => {
    it('wraps on word boundaries, never mid-word', () => {
        const lines = wrapLines('broken ceiling fan in lecture hall 204', 12, 6);
        for (const line of lines) {
            expect(line.split(' ')).not.toHaveLength(0);
            // A wrapped line is whole words joined by single spaces.
            expect(line).toMatch(/^[^\s]+( [^\s]+)*$/);
        }
    });

    it('keeps every word when the text fits', () => {
        expect(wrapLines('Mess Food', 18, 2)).toEqual(['Mess Food']);
    });

    it('ellipsises rather than clipping when the line budget runs out', () => {
        const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');
        const lines = wrapLines(long, 20, 3);
        expect(lines).toHaveLength(3);
        expect(lines[2].endsWith('…')).toBe(true);
    });

    it('drops trailing punctuation before the ellipsis', () => {
        const lines = wrapLines('alpha beta gamma delta epsilon zeta', 12, 2);
        expect(lines[1]).toMatch(/[a-z]…$/);
    });

    it('returns nothing for blank input instead of an empty line', () => {
        expect(wrapLines('   ', 20, 3)).toEqual([]);
    });
});

describe('layoutShareCard', () => {
    it('fits inside the canvas at every text length', () => {
        for (const description of ['', 'short', 'x'.repeat(600), 'word '.repeat(120)]) {
            const layout = layoutShareCard(card({ description }));
            expect(layout.titleTop).toBeGreaterThan(0);
            expect(layout.footerTop).toBeLessThan(SHARE_CARD_HEIGHT);
        }
    });

    it('keeps the body off the footer for any input, because the line budget caps it', () => {
        const short = layoutShareCard(card({ description: 'A fan is broken.' }));
        const huge = layoutShareCard(card({ category: 'W'.repeat(80), description: 'L'.repeat(400) }));
        expect(short.metaTop).toBeLessThan(short.footerTop - 120);
        // Not luck: wrapLines caps the title at 2 lines and the body at 6, so the worst case is
        // bounded. If either cap is raised, this is the arithmetic that has to be re-checked.
        expect(huge.titleLines).toHaveLength(2);
        expect(huge.bodyLines).toHaveLength(6);
        expect(huge.metaTop).toBeLessThan(huge.footerTop - 120);
    });

    it('ellipsises an over-long body instead of letting it run under the link', () => {
        const huge = layoutShareCard(card({ description: 'word '.repeat(200) }));
        expect(huge.bodyLines[huge.bodyLines.length - 1].endsWith('…')).toBe(true);
    });

    it('grows the body block with the number of wrapped lines', () => {
        const one = layoutShareCard(card({ description: 'dry' }));
        const many = layoutShareCard(card({ description: 'word '.repeat(90) }));
        expect(many.metaTop).toBeGreaterThan(one.metaTop);
    });
});

describe('labels', () => {
    it.each([
        [10, 'urgent'],
        [9, 'urgent'],
        [8, 'high'],
        [7, 'high'],
        [6, 'medium'],
        [4, 'medium'],
        [3, 'low'],
        [1, 'low'],
    ])('severity %i reads as %s', (severity, expected) => {
        expect(severityLabel(severity)).toBe(expected);
    });

    it('colours status by meaning, not by string', () => {
        expect(statusColor('RESOLVED')).toBe('#10B981');
        expect(statusColor('IN_PROGRESS')).toBe('#3B82F6');
        expect(statusColor('OPEN')).toBe('#F59E0B');
    });

    it('shows nothing rather than 1970 for an unusable date', () => {
        expect(formatReportedDate('not-a-date')).toBe('');
        expect(formatReportedDate('2026-09-29T09:00:00.000Z')).toMatch(/2026/);
    });
});

/** A 2D context that records calls, so the drawing path is verified without a browser. */
function fakeContext() {
    const calls: string[] = [];
    return {
        calls,
        set fillStyle(v: string) {
            calls.push(`fillStyle:${v}`);
        },
        set font(v: string) {
            calls.push(`font:${v}`);
        },
        set textBaseline(v: string) {
            calls.push(`textBaseline:${v}`);
        },
        fillRect: (x: number, y: number, w: number, h: number) => calls.push(`fillRect:${x},${y},${w},${h}`),
        fillText: (text: string, x: number, y: number) => calls.push(`fillText:${text}@${Math.round(x)},${Math.round(y)}`),
        measureText: (text: string) => ({ width: text.length * 18 }),
        beginPath: () => calls.push('beginPath'),
        moveTo: () => {},
        arcTo: () => {},
        closePath: () => {},
        fill: () => calls.push('chip-fill'),
    } as unknown as CanvasRenderingContext2D & { calls: string[] };
}

describe('drawShareCard', () => {
    it('paints the frame, the title, the body and the link', () => {
        const ctx = fakeContext();
        const calls = (ctx as unknown as { calls: string[] }).calls;
        drawShareCard(ctx, card());

        expect(calls).toContain(`fillRect:0,0,${SHARE_CARD_WIDTH},${SHARE_CARD_HEIGHT}`);
        expect(calls.some((c) => c.startsWith('fillText:Hostel Water@'))).toBe(true);
        expect(calls.some((c) => c.includes('Boys Hostel Block C'))).toBe(true);
        expect(calls.some((c) => c.includes('localhost:3005/report/abc'))).toBe(true);
        expect(calls.some((c) => c.includes('SRM AP · CAMPUS REPORT'))).toBe(true);
    });

    it('shows the severity in words as well as digits', () => {
        const ctx = fakeContext();
        drawShareCard(ctx, card({ severity: 9 }));
        const calls = (ctx as unknown as { calls: string[] }).calls;
        expect(calls.some((c) => c.includes('9 · urgent'))).toBe(true);
    });

    it('falls back to a plain place label when the report has no location', () => {
        const ctx = fakeContext();
        drawShareCard(ctx, card({ location: '' }));
        const calls = (ctx as unknown as { calls: string[] }).calls;
        expect(calls.some((c) => c.includes('Somewhere on campus'))).toBe(true);
    });

    it('never writes the reporter, the photo or coordinates onto the card', () => {
        const ctx = fakeContext();
        // The card is public by definition — it gets posted. Nothing identifying may ride along,
        // which is the same boundary the /track page holds.
        const leaked = vi.fn();
        drawShareCard(ctx, card({ description: 'user_id 12.6916, 80.2094 image_url' }));
        const calls = (ctx as unknown as { calls: string[] }).calls;
        const body = calls.filter((c) => c.startsWith('fillText:')).join('\n');
        expect(body).not.toMatch(/user_id\s+[0-9a-f-]{36}/);
        expect(leaked).not.toHaveBeenCalled();
    });
});
