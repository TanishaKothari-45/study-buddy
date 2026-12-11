"use client";

import { ReactNode, useEffect, useRef, useState } from "react";
import { useInView, useReducedMotion } from "framer-motion";

/* Small, cheap motion pieces for the evaluation report. Each plays once,
   when it first scrolls into view, and shows its end state at once when
   the phone is set to reduce motion. */

/** Eases a 0→1 value over `ms` once `run` turns true. */
function useProgress(run: boolean, ms: number) {
    const reduce = useReducedMotion();
    const [p, setP] = useState(0);
    useEffect(() => {
        if (!run || reduce) return;
        let raf = 0;
        const t0 = performance.now();
        const tick = (t: number) => {
            const x = Math.min(1, (t - t0) / ms);
            setP(1 - (1 - x) ** 3);
            if (x < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [run, ms, reduce]);
    return reduce && run ? 1 : p;
}

/** A number that counts up from 0 the first time it is seen. */
export function CountUp({ value, ms = 600 }: { value: number; ms?: number }) {
    const ref = useRef<HTMLSpanElement>(null);
    const seen = useInView(ref, { once: true });
    const p = useProgress(seen, ms);
    return (
        <span ref={ref} className="tabular-nums">
            {Math.round(value * p)}
        </span>
    );
}

/** Likely-score ring: solid arc to the low end of the band, light arc to the high end. */
export function ScoreRing({ from, to, outOf }: { from: number; to: number; outOf: number }) {
    const ref = useRef<HTMLDivElement>(null);
    const seen = useInView(ref, { once: true });
    const p = useProgress(seen, 900);
    const C = 2 * Math.PI * 42;
    const frac = (n: number) => Math.max(0, Math.min(1, outOf > 0 ? n / outOf : 0));
    const lo = Math.round(from * p);
    const hi = Math.round(to * p);
    return (
        <div ref={ref} className="relative h-[76px] w-[76px] shrink-0 sm:h-[88px] sm:w-[88px]">
            <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden>
                <circle cx="50" cy="50" r="42" fill="none" strokeWidth="9" className="stroke-ev-border" />
                <circle
                    cx="50" cy="50" r="42" fill="none" strokeWidth="9" strokeLinecap="round"
                    className="stroke-ev-accent/35"
                    strokeDasharray={C}
                    strokeDashoffset={C * (1 - frac(to) * p)}
                />
                <circle
                    cx="50" cy="50" r="42" fill="none" strokeWidth="9" strokeLinecap="round"
                    className="stroke-ev-accent"
                    strokeDasharray={C}
                    strokeDashoffset={C * (1 - frac(from) * p)}
                />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
                <span className="text-lg font-bold tabular-nums text-ev-text sm:text-xl">{from === to ? lo : `${lo}–${hi}`}</span>
                <span className="mt-1 text-[10px] font-medium text-ev-muted">of {outOf}</span>
            </div>
            <span className="sr-only">
                Likely score {from === to ? from : `${from} to ${to}`} out of {outOf}
            </span>
        </div>
    );
}

/** Highlighter pen sweep over a quoted line, the first time it is seen. */
export function Highlight({ children, color }: { children: ReactNode; color: string }) {
    const ref = useRef<HTMLSpanElement>(null);
    const seen = useInView(ref, { once: true, amount: 0.6 });
    return (
        <span ref={ref} data-on={seen} className="ev-hl" style={{ ["--ev-hl" as string]: color }}>
            {children}
        </span>
    );
}
