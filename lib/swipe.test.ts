import { describe, it, expect } from 'vitest';
import {
    SWIPE,
    projectedTravel,
    projectedPosition,
    pushSample,
    releaseVelocity,
    rubberBanded,
    settleTarget,
    springPosition,
    springVelocity,
    trackedPosition,
    type Bounds,
} from './swipe';

/**
 * The numbers a swipe is made of, checked without a finger.
 *
 * Each assertion names the rule it protects rather than the arithmetic: a projection that snaps to
 * the nearest edge from the release point, a boundary that stops hard, or a settle that starts from
 * the target instead of where the panel visibly is are all silent betrayals of the gesture. Only
 * the first is obvious in a screenshot, and none of them are obvious in code review.
 */

const WIDTH = 400;
const BOUNDS: Bounds = { min: -WIDTH, max: 0 };
const SNAPS = [0, -WIDTH];

describe('momentum projection', () => {
    it('throws the panel to where the flick is going, not to where the finger let go', () => {
        // A short fast flick that stops a third of the way across still crosses. Snapping on
        // release position alone is the difference between a flick and a drag.
        const flick = settleTarget(-130, -900, SNAPS);
        expect(flick).toBe(-WIDTH);

        // The same distance covered slowly carries nothing, and the panel stays where it is.
        expect(settleTarget(-130, 0, SNAPS)).toBe(0);
    });

    it('past the halfway mark with no velocity commits', () => {
        expect(settleTarget(-250, 0, SNAPS)).toBe(-WIDTH);
        expect(settleTarget(-150, 0, SNAPS)).toBe(0);
    });

    it('uses Apple\'s decay form, not the textbook v²/2a', () => {
        // (v/1000) · d/(1-d) at d = 0.998 is v · 0.499 — 499 px per 1000 px/s.
        expect(projectedTravel(1000)).toBeCloseTo(499, 1);
        expect(projectedTravel(-800)).toBeCloseTo(-399.2, 1);
        expect(projectedPosition(0, 1000)).toBeCloseTo(499, 1);
        expect(SWIPE.decelerationRate).toBe(0.998);
    });

    it('never leaves the track, however hard the flick', () => {
        expect(settleTarget(-380, -6000, SNAPS)).toBe(-WIDTH);
        expect(settleTarget(-20, 6000, SNAPS)).toBe(0);
    });
});

describe('rubber-banding', () => {
    it('resists progressively instead of stopping like a wall', () => {
        const quarter = rubberBanded(100, WIDTH);
        const double = rubberBanded(200, WIDTH);
        expect(double).toBeGreaterThan(quarter); // it does keep moving, so it is not frozen
        expect(double - quarter).toBeLessThan(100); // but it follows less and less of the finger
        expect(rubberBanded(0, WIDTH)).toBe(0);
    });

    it('is symmetric and stays inside the dimension', () => {
        expect(rubberBanded(-150, WIDTH)).toBeCloseTo(-rubberBanded(150, WIDTH), 6);
        for (const overshoot of [50, 400, 5000]) {
            expect(Math.abs(rubberBanded(overshoot, WIDTH))).toBeLessThan(WIDTH);
        }
    });

    it('tracks 1:1 inside the bounds and compresses outside them', () => {
        // Inside the track the panel is glued to the finger — an approximation here is a panel
        // that drifts away from under the thumb.
        expect(trackedPosition(0, -120, BOUNDS, WIDTH)).toBe(-120);
        expect(trackedPosition(-WIDTH, 90, BOUNDS, WIDTH)).toBe(-310);
        expect(trackedPosition(0, -90, BOUNDS, WIDTH)).toBe(-90);

        // Past an edge it follows, but less and less. Which edge you are past depends on which
        // way the finger is going, not on which panel is showing.
        expect(trackedPosition(-WIDTH, -90, BOUNDS, WIDTH)).toBeLessThan(-WIDTH);
        expect(trackedPosition(-WIDTH, -90, BOUNDS, WIDTH)).toBeCloseTo(
            -WIDTH + rubberBanded(-90, WIDTH), 6);
        expect(trackedPosition(0, 90, BOUNDS, WIDTH)).toBeGreaterThan(0);
        expect(trackedPosition(0, 90, BOUNDS, WIDTH)).toBeCloseTo(rubberBanded(90, WIDTH), 6);
    });
});

describe('the settle', () => {
    it('starts from the value on screen, so an interrupt does not jump', () => {
        // §3: on interrupt the new animation must begin from the presentation value. Reading the
        // logical target instead shows the panel snap sideways.
        const midFlight = springPosition(-180, -300, -WIDTH, 0.09);
        expect(springPosition(midFlight, -260, 0, 0)).toBe(midFlight);
    });

    it('inherits the finger\'s velocity rather than starting from rest', () => {
        expect(springVelocity(-100, -600, -WIDTH, 0)).toBe(-600);
        // Half a frame on, a thrown panel is still further along than a nudged one.
        expect(springPosition(-100, -600, -WIDTH, 0.032)).toBeLessThan(
            springPosition(-100, 0, -WIDTH, 0.032),
        );
    });

    it('is critically damped: no overshoot when the finger did not carry any', () => {
        expect(SWIPE.dampingRatio).toBe(1.0);
        let previous = 0;
        for (let t = 0; t <= 1.2; t += 0.016) {
            const value = springPosition(0, 0, -WIDTH, t);
            expect(value).toBeLessThanOrEqual(0.0001);
            expect(value).toBeGreaterThanOrEqual(-WIDTH - 0.0001);
            expect(value).toBeLessThanOrEqual(previous + 0.0001); // monotonic toward the target
            previous = value;
        }
    });

    it('comes to rest in about the response time and does not creep past it', () => {
        // Half a second off the target by a few px, a second off and it is done — the hook's own
        // stop condition reads 0.5px and 20px/s, which this crosses at ~0.75s.
        expect(Math.abs(springPosition(0, 0, -WIDTH, 0.5) + WIDTH)).toBeLessThan(6);
        expect(Math.abs(springPosition(0, 0, -WIDTH, 1) + WIDTH)).toBeLessThan(0.1);
        expect(Math.abs(springPosition(0, -1200, -WIDTH, 1) + WIDTH)).toBeLessThan(0.5);
    });

    it('tightens with response, so a snappier setting really is snappier', () => {
        const lazy = springPosition(0, 0, -WIDTH, 0.2, 0.6);
        const quick = springPosition(0, 0, -WIDTH, 0.2, 0.2);
        expect(Math.abs(quick)).toBeGreaterThan(Math.abs(lazy));
    });
});

describe('release velocity', () => {
    const at = (x: number, t: number) => ({ x, t });

    it('is zero when there is nothing to measure', () => {
        expect(releaseVelocity([])).toBe(0);
        expect(releaseVelocity([at(0, 0)])).toBe(0);
    });

    it('reads the last few samples, not the whole drag', () => {
        // Held still for a second and then released: the still part must not count as velocity,
        // or a drag the reader paused to look at throws the panel.
        const held = [at(-200, 0), at(-198, 100), at(-197, 900), at(-196, 1000)];
        expect(Math.abs(releaseVelocity(held))).toBeLessThan(30);
    });

    it('is in px per second and signed with the direction of travel', () => {
        const swipingLeft = [at(300, 1000), at(280, 1016), at(260, 1032)];
        expect(releaseVelocity(swipingLeft)).toBeCloseTo(-1250, 0);
        const swipingRight = swipingLeft.map((s) => ({ x: WIDTH - s.x + 100, t: s.t }));
        expect(releaseVelocity(swipingRight)).toBeGreaterThan(0);
    });

    it('keeps at least two samples so the window never goes empty', () => {
        const one = pushSample([], at(0, 1000));
        expect(one.length).toBe(1);
        const stale = pushSample(one, at(-50, 5000));
        expect(stale.length).toBe(2); // the pair is what velocity is computed from
        const flowing = pushSample(stale, at(-90, 5016));
        expect(flowing.at(-1)).toEqual(at(-90, 5016));
        expect(flowing.every((s) => 5016 - s.t <= SWIPE.velocityWindowMs)).toBe(true);
    });
});
