/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { usePanelTrack } from './use-panel-track';

/**
 * The swipe, driven by synthetic pointers.
 *
 * The math is pinned in swipe.test.ts; what is pinned here is the wiring around it, which no
 * arithmetic can prove: that the element React hands the pointer to is the element that moves,
 * that it moves by exactly the finger's delta, that it comes to rest one panel over rather than
 * two (which is what a `-translate-x-full` on a 200%-wide track actually did), and that a press
 * arriving mid-settle takes over from the value on screen instead of from the target.
 *
 * jsdom performs no layout, so `clientWidth` is shimmed from a data attribute. The shim is honest
 * about what it stands in for: one number the hook reads, in the same units a browser would give.
 */

const PANEL = 400;

beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() {
            return Number((this as HTMLElement).dataset?.width ?? 0);
        },
    });
});

afterEach(() => cleanup());

/**
 * jsdom ships MouseEvent but not PointerEvent, so the events are built from a stand-in that carries
 * exactly the three fields the hook reads off a pointer and nothing more. If the environment ever
 * grows a real PointerEvent, that one is used instead.
 */
class TestPointerEvent extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
        this.pointerType = init.pointerType ?? '';
        this.isPrimary = init.isPrimary ?? false;
    }
}

const POINTER = ((globalThis as { PointerEvent?: unknown }).PointerEvent ?? TestPointerEvent) as typeof PointerEvent;

function pointer(type: string, x: number, t: number, target: HTMLElement, y = 300): void {
    const event = new POINTER(type, {
        pointerId: 1, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true,
        clientX: x, clientY: y,
    });
    // The dispatch loop runs faster than a clock, and the release velocity is read from the
    // timestamps. Without a stamp the samples all land on the same tick and the flick is silent.
    Object.defineProperty(event, 'timeStamp', { value: t });
    act(() => { target.dispatchEvent(event); });
}

function Probe({ onCommit }: { onCommit: (index: number) => void }) {
    const [index, setIndex] = useState(0);
    const { viewportRef, trackRef, handlers } = usePanelTrack(index, 2, (i) => {
        setIndex(i);
        onCommit(i);
    });
    return (
        <div ref={viewportRef} data-width={PANEL} style={{ touchAction: 'pan-y', overflow: 'hidden' }} {...handlers}>
            <div ref={trackRef} style={{ width: '200%' }}>
                <div>feed</div>
                <div data-swipe-ignore>map</div>
            </div>
        </div>
    );
}

const transformOf = (el: HTMLElement): number => {
    const match = /translate3d\((-?[\d.]+)px/.exec(el.style.transform);
    return match ? Number(match[1]) : 0;
};

const settle = async (): Promise<void> => {
    await act(async () => { await new Promise((r) => setTimeout(r, 1400)); });
};

function mount(commits: number[]) {
    const view = render(<Probe onCommit={(i) => commits.push(i)} />);
    const viewport = view.container.firstElementChild as HTMLElement;
    const track = viewport.firstElementChild as HTMLElement;
    return { viewport, track };
}

describe('the mobile track', () => {
    it('moves with the finger, exactly, while it is down', () => {
        const commits: number[] = [];
        const { track } = mount(commits);

        const vp = track.parentElement as HTMLElement;
        pointer('pointerdown', 300, 1000, vp);
        const seen: number[] = [];
        const steps = [40, 80, 120, 160, 200];
        steps.forEach((px, i) => {
            pointer('pointermove', 300 - px, 1016 + i * 16, vp);
            seen.push(transformOf(track)); // read between moves: 1:1 is a per-frame claim
        });

        expect(seen).toEqual(steps.map((px) => -px));
    });

    it('lets a vertical move scroll the page instead of dragging the panel', () => {
        const commits: number[] = [];
        const { track } = mount(commits);
        const vp = track.parentElement as HTMLElement;

        pointer('pointerdown', 300, 1000, vp);
        pointer('pointermove', 304, 1016, vp, 300 + 60); // mostly downward
        expect(transformOf(track)).toBe(0);
        expect(commits).toEqual([]);
    });

    it('does not steal a press that starts on the map', () => {
        const commits: number[] = [];
        const { track } = mount(commits);
        const vp = track.parentElement as HTMLElement;
        const map = track.lastElementChild as HTMLElement;

        const down = new POINTER('pointerdown', {
            pointerId: 2, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true,
            clientX: 300, clientY: 300,
        });
        act(() => { map.dispatchEvent(down); });
        pointer('pointermove', 180, 1050, vp);
        expect(transformOf(track)).toBe(0);
    });

    it('comes to rest one panel over, not two', async () => {
        const commits: number[] = [];
        const { track } = mount(commits);
        const vp = track.parentElement as HTMLElement;

        pointer('pointerdown', 300, 1000, vp);
        for (let i = 1; i <= 5; i++) pointer('pointermove', 300 - i * 60, 1000 + i * 16, vp);
        pointer('pointerup', 0, 1080, vp);

        await settle();
        // The resting place is exactly -clientWidth. The CSS this replaced translated the track by
        // its own width — twice the viewport — which left the map off-screen on phones.
        expect(transformOf(track)).toBe(-PANEL);
        expect(commits).toEqual([1]);
    });

    it('throws the panel the rest of the way on a flick that never crosses the middle', async () => {
        const commits: number[] = [];
        const { track } = mount(commits);
        const vp = track.parentElement as HTMLElement;

        pointer('pointerdown', 300, 1000, vp);
        // 150px of travel (under half a 400px panel) in 32ms is a flick, not a drag.
        pointer('pointermove', 200, 1016, vp);
        pointer('pointermove', 150, 1032, vp);
        pointer('pointerup', 150, 1032, vp);

        await settle();
        expect(transformOf(track)).toBe(-PANEL);
        expect(commits).toEqual([1]);
    });

    it('takes over from the value on screen when a press lands mid-flight', async () => {
        const commits: number[] = [];
        const { track } = mount(commits);
        const vp = track.parentElement as HTMLElement;

        pointer('pointerdown', 300, 1000, vp);
        // A deliberate 250px drag, slow enough that the panel is still visibly travelling a
        // frame after release — which is the moment a grab has to handle.
        for (let i = 1; i <= 5; i++) pointer('pointermove', 300 - i * 50, 1000 + i * 60, vp);
        pointer('pointerup', 50, 1300, vp);

        await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
        const liveValue = transformOf(track);
        expect(liveValue).toBeLessThan(0); // still travelling
        expect(liveValue).toBeGreaterThan(-PANEL);

        pointer('pointerdown', 300, 2000, vp); // grab it while it moves
        expect(transformOf(track), 'a grab must not jump the panel').toBe(liveValue);

        pointer('pointermove', 340, 2016, vp);
        expect(transformOf(track)).toBeCloseTo(liveValue + 40, 1);
    });

    it('returns without inventing momentum when the gesture is cancelled', async () => {
        const commits: number[] = [];
        const { track } = mount(commits);
        const vp = track.parentElement as HTMLElement;

        pointer('pointerdown', 300, 1000, vp);
        for (let i = 1; i <= 5; i++) pointer('pointermove', 300 - i * 60, 1000 + i * 16, vp);
        pointer('pointercancel', 0, 1080, vp); // a call arriving takes the finger away

        await settle();
        expect(transformOf(track)).toBe(0);
        expect(commits).toEqual([]);
    });

    it('still puts the panel where it belongs when travel is asked off', () => {
        const reduced = window.matchMedia;
        window.matchMedia = ((query: string) => ({
            matches: query.includes('reduced-motion'),
            media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
            onchange: null, dispatchEvent: () => false,
        })) as unknown as typeof window.matchMedia;

        try {
            const commits: number[] = [];
            const { track } = mount(commits);
            const vp = track.parentElement as HTMLElement;

            pointer('pointerdown', 300, 1000, vp);
            for (let i = 1; i <= 5; i++) pointer('pointermove', 300 - i * 60, 1000 + i * 16, vp);
            pointer('pointerup', 0, 1080, vp);

            // No travel, but the state still has to land: position is the information, the trip
            // is the decoration.
            expect(transformOf(track)).toBe(-PANEL);
            expect(commits).toEqual([1]);
        } finally {
            window.matchMedia = reduced;
        }
    });
});
