/**
 * The arithmetic behind the mobile feed/map swipe, kept apart from the component because the
 * values are not invented here. The projection is the exponential-decay form from Apple's
 * *Designing Fluid Interfaces*, the edge is progressive resistance rather than a wall, and the
 * settle is a critically damped spring that starts from wherever the panel actually is and carries
 * the finger's velocity into it. None of it needs a pointer, a browser, or a frame clock to test.
 */

export const SWIPE = {
    /** Under this a move is a finger arriving, not a swipe. Costs no disambiguation delay. */
    hysteresisPx: 10,
    /** Apple's default scroll feel; 0.99 is the snappier variant. */
    decelerationRate: 0.998,
    /** Spring response in seconds — Apple's move/reposition value. Not a duration: the settle
        emerges from it. */
    response: 0.4,
    /** Damping ratio. 1.0 = critically damped, no overshoot. A panel the finger never left has
        no momentum of its own to release, so the settle does not bounce. */
    dampingRatio: 1.0,
    rubberConstant: 0.55,
    /** Velocity is estimated over a short window of samples, not the last one. */
    velocityWindowMs: 80,
} as const;

export type Bounds = { readonly min: number; readonly max: number };
export type Sample = { readonly x: number; readonly t: number };

/**
 * How far a flick would carry if nothing stopped it, in px: `(v / 1000) · d / (1 - d)`.
 * The textbook `v² / 2a` is not what Apple ships — this is the decay form.
 */
export function projectedTravel(velocityPxPerSec: number, decelerationRate: number = SWIPE.decelerationRate): number {
    return (velocityPxPerSec / 1000) * (decelerationRate / (1 - decelerationRate));
}

export function projectedPosition(position: number, velocityPxPerSec: number, decelerationRate: number = SWIPE.decelerationRate): number {
    return position + projectedTravel(velocityPxPerSec, decelerationRate);
}

/**
 * Which panel the flick is going to. The choice is made against the *projected* end rather than
 * the release point, which is what makes a short fast flick cross the track while a long slow drag
 * that stalls at the halfway mark stays where it is.
 */
export function settleTarget(position: number, velocityPxPerSec: number, snaps: readonly number[]): number {
    const projected = projectedPosition(position, velocityPxPerSec);
    let best = snaps.at(0) ?? position;
    let bestDistance = Math.abs(best - projected);
    for (const snap of snaps) {
        const distance = Math.abs(snap - projected);
        if (distance < bestDistance) {
            best = snap;
            bestDistance = distance;
        }
    }
    return best;
}

/**
 * Progressive resistance past a bound: the further past the edge the finger goes, the less the
 * panel follows. Real things slow before they stop; a hard stop reads as frozen.
 */
export function rubberBanded(overshoot: number, dimension: number, constant: number = SWIPE.rubberConstant): number {
    if (dimension <= 0) return 0;
    return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/** The translate a track should show for a raw pointer delta, with both edges soft. */
export function trackedPosition(start: number, delta: number, bounds: Bounds, dimension: number): number {
    const raw = start + delta;
    if (raw > bounds.max) return bounds.max + rubberBanded(raw - bounds.max, dimension);
    if (raw < bounds.min) return bounds.min + rubberBanded(raw - bounds.min, dimension);
    return raw;
}

const omegaFor = (response: number): number => 5 / Math.max(response, 0.001);

/**
 * Critically damped spring, solved per elapsed time instead of stepped per frame. Solving means an
 * interrupt can re-target from the presentation value with the current velocity and still land
 * cleanly — a stepped integrator drifts with frame rate, and a CSS transition cannot do it at all.
 *
 * At t = 0 this returns `from`, and its derivative returns the caller's velocity, so the handoff
 * from finger to animation has no seam.
 */
export function springPosition(
    from: number,
    velocity: number,
    to: number,
    elapsedSec: number,
    response: number = SWIPE.response,
    dampingRatio: number = SWIPE.dampingRatio,
): number {
    if (elapsedSec <= 0) return from;
    const omega = omegaFor(response);
    const displacement = from - to;
    const decay = Math.exp(-dampingRatio * omega * elapsedSec);
    const b = velocity + dampingRatio * omega * displacement;
    return to + (displacement + b * elapsedSec) * decay;
}

/** d/dt of `springPosition`. Used to know when the panel has genuinely settled. */
export function springVelocity(
    from: number,
    velocity: number,
    to: number,
    elapsedSec: number,
    response: number = SWIPE.response,
    dampingRatio: number = SWIPE.dampingRatio,
): number {
    if (elapsedSec <= 0) return velocity;
    const omega = omegaFor(response);
    const displacement = from - to;
    const decay = Math.exp(-dampingRatio * omega * elapsedSec);
    const b = velocity + dampingRatio * omega * displacement;
    return (b - dampingRatio * omega * (displacement + b * elapsedSec)) * decay;
}

/** The finger's velocity at release, px/s, over a short trailing window. Newest sample last. */
export function releaseVelocity(samples: readonly Sample[], windowMs: number = SWIPE.velocityWindowMs): number {
    const newest = samples.at(-1);
    if (!newest || samples.length < 2) return 0;
    const trailing = samples.filter((s) => newest.t - s.t <= windowMs);
    const first = trailing.at(0) ?? newest;
    const elapsedSec = (newest.t - first.t) / 1000;
    if (elapsedSec <= 0) return 0;
    return (newest.x - first.x) / elapsedSec;
}

/**
 * Append one move, keeping only the trailing window the velocity is read from. A sample from
 * before the finger paused must not count as the velocity it left with, or a held-then-released
 * drag throws the panel.
 */
export function pushSample(samples: readonly Sample[], next: Sample, windowMs: number = SWIPE.velocityWindowMs): Sample[] {
    const all = [...samples, next];
    const recent = all.filter((s) => next.t - s.t <= windowMs);
    return recent.length >= 2 ? recent.slice(-8) : all.slice(-2);
}
