"use client";

import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { SWIPE, type Bounds, type Sample, pushSample, releaseVelocity, settleTarget, springPosition, springVelocity, trackedPosition } from "@/lib/swipe";

export type PanelTrack = {
    viewportRef: RefObject<HTMLDivElement | null>;
    trackRef: RefObject<HTMLDivElement | null>;
    handlers: {
        onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
        onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
        onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
        onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => void;
    };
};

const snapsFor = (width: number, count: number): number[] =>
    Array.from({ length: Math.max(count, 1) }, (_, i) => -i * width);

/**
 * A pager track that follows the finger.
 *
 * The panel moves 1:1 with the pointer while it is down, the release velocity is handed to the
 * settle instead of discarded, and the settle is chosen from where the flick is *going* rather
 * than where the finger left go of it. A press that arrives while the panel is still travelling
 * grabs it from its live on-screen position, which is the difference between a panel you can
 * reverse and a panel that finishes what it started.
 *
 * `data-swipe-ignore` marks a region that owns its own pointer (the map, which pans in both
 * axes). Starting a press there never becomes a page swipe.
 */
export function usePanelTrack(index: number, panelCount: number, onChange: (index: number) => void): PanelTrack {
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const trackRef = useRef<HTMLDivElement | null>(null);
    const frameRef = useRef(0);
    const positionRef = useRef(0);
    // Where an in-flight settle is heading. A commit writes the new index back into React state,
    // and that index change would otherwise restart the settle from a standstill mid-flight —
    // which is exactly the velocity discontinuity the spring is here to avoid.
    const targetRef = useRef<number | null>(null);
    const samplesRef = useRef<Sample[]>([]);
    // A press is a candidate until the first 10px name its axis: horizontal is ours, vertical
    // belongs to the page. Both are tracked from the first move and the loser is cancelled, so
    // the reader never waits for a disambiguation timer.
    const pressRef = useRef<{ pointerId: number; startX: number; startY: number; startTime: number; from: number; axis: "pending" | "x" | "y" } | null>(null);
    const changedRef = useRef(onChange);

    useEffect(() => { changedRef.current = onChange; }, [onChange]);

    const width = useCallback(() => viewportRef.current?.clientWidth ?? 0, []);

    const bounds = useCallback((): Bounds => {
        const w = width();
        return { min: -w * Math.max(panelCount - 1, 0), max: 0 };
    }, [panelCount, width]);

    const paint = useCallback((x: number) => {
        positionRef.current = x;
        const el = trackRef.current;
        if (el) el.style.transform = `translate3d(${x}px, 0, 0)`;
    }, []);

    const stop = useCallback(() => {
        if (frameRef.current) {
            cancelAnimationFrame(frameRef.current);
            frameRef.current = 0;
        }
        const el = trackRef.current;
        if (el) el.style.willChange = "auto";
    }, []);

    const settleTo = useCallback((target: number, velocity: number) => {
        stop();
        targetRef.current = target;
        const from = positionRef.current;
        // Reduced motion is not reduced feedback: the panel still has to come to rest on a panel,
        // it just does not travel there. Position is the state; the trip is the flourish.
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
        if (reduced || Math.abs(target - from) < 1) {
            paint(target);
            return;
        }
        const limits = bounds();
        // One clock, taken from the first frame: the rAF timestamp and performance.now()
        // share a clock in a browser, but they diverge in jsdom, which froze every settle
        // at its release position with a negative elapsed. Using the frame timestamp for
        // both the start and the frames is identical in a browser and correct everywhere.
        let start: number | null = null;
        const frame = (now: number) => {
            if (start === null) start = now;
            const elapsed = (now - start) / 1000;
            const solved = springPosition(from, velocity, target, elapsed);
            // The track has real ends: a hard throw would otherwise carry the panel past the last
            // page and back. During the drag the same boundary resists progressively; past release
            // there is no finger left to resist, so it stops at the edge.
            const next = Math.min(limits.max, Math.max(limits.min, solved));
            const moving = Math.abs(solved - target) > 0.5 || Math.abs(springVelocity(from, velocity, target, elapsed)) > 20;
            if (!moving) {
                paint(target);
                frameRef.current = 0;
                const el = trackRef.current;
                if (el) el.style.willChange = "auto";
                return;
            }
            paint(next);
            frameRef.current = requestAnimationFrame(frame);
        };
        const el = trackRef.current;
        if (el) el.style.willChange = "transform";
        frameRef.current = requestAnimationFrame(frame);
    }, [bounds, paint, stop]);

    // The buttons and "locate" move the same panel the finger does, so they animate through the
    // same settle — from the live position, at zero velocity.
    useEffect(() => {
        const w = width();
        if (w === 0) return;
        const target = snapsFor(w, panelCount)[index] ?? 0;
        if (pressRef.current?.axis === "x") return; // a drag owns the panel, not this effect
        if (targetRef.current === target) return; // the finger already sent it here
        settleTo(target, 0);
    }, [index, panelCount, settleTo, width]);

    // A rotation or a resized window moves the resting places; the panel should not be left
    // hanging between two of them.
    useEffect(() => {
        const onResize = () => {
            const w = width();
            if (w === 0) return;
            paint(snapsFor(w, panelCount)[index] ?? 0);
        };
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, [index, panelCount, paint, width]);

    useEffect(() => stop, [stop]);

    const onPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if ((e.target as HTMLElement).closest("[data-swipe-ignore]")) return;
        // Grab it where it is. Reading the presentation value here — not the panel it was heading
        // for — is what lets a closing swipe be reversed mid-flight without a jump.
        stop();
        pressRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            startTime: e.timeStamp,
            from: positionRef.current,
            axis: "pending",
        };
        samplesRef.current = [{ x: e.clientX, t: e.timeStamp }];
    }, [stop]);

    const onPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
        const press = pressRef.current;
        if (!press || press.pointerId !== e.pointerId) return;

        const dx = e.clientX - press.startX;
        const dy = e.clientY - press.startY;

        if (press.axis === "pending") {
            if (Math.abs(dx) < SWIPE.hysteresisPx && Math.abs(dy) < SWIPE.hysteresisPx) return;
            if (Math.abs(dx) <= Math.abs(dy)) {
                pressRef.current = null; // the reader is scrolling the page; this is not a swipe
                return;
            }
            press.axis = "x";
            samplesRef.current = [{ x: press.startX, t: press.startTime }];
            // Captured only once the drag is ours, so the map keeps its own pan in both axes.
            // Capture is an enhancement — tracking continues from the element either way — and a
            // pointer that is no longer active throws rather than quietly doing nothing.
            try {
                e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
                /* already released */
            }
        }

        samplesRef.current = pushSample(samplesRef.current, { x: e.clientX, t: e.timeStamp });
        paint(trackedPosition(press.from, dx, bounds(), width()));
    }, [bounds, paint, width]);

    const release = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
        const press = pressRef.current;
        pressRef.current = null;
        if (!press || press.axis !== "x") return;
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        const w = width();
        const velocity = releaseVelocity(samplesRef.current);
        const target = settleTarget(positionRef.current, velocity, snapsFor(w, panelCount));
        settleTo(target, velocity);
        const landed = snapsFor(w, panelCount).indexOf(target);
        if (landed !== -1 && landed !== index) changedRef.current(landed);
    }, [index, panelCount, settleTo, width]);

    const abandon = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
        const press = pressRef.current;
        pressRef.current = null;
        if (!press || press.axis !== "x") return;
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        // Cancelled, not committed: the panel returns from where it actually is, with no velocity
        // borrowed from a finger that left.
        settleTo(snapsFor(width(), panelCount)[index] ?? 0, 0);
    }, [index, panelCount, settleTo, width]);

    return {
        viewportRef,
        trackRef,
        handlers: { onPointerDown, onPointerMove, onPointerUp: release, onPointerCancel: abandon },
    };
}
