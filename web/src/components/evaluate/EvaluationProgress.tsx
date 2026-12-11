"use client";

import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { FileSearch, Lightbulb, Newspaper, PenLine, ScanText, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { examTips } from "@/lib/examTips";

export type EvaluationStage = "uploading" | "reading" | "researching" | "grading" | "finalizing";

// Each step has its own colour and a tiny scene (see "Loader scenes" in globals.css).
const STEPS: { id: EvaluationStage; label: string; hint: string; icon: typeof Upload; color: string }[] = [
    { id: "uploading", label: "Uploading pages", hint: "Sending your answer sheet", icon: Upload, color: "hsl(var(--info))" },
    { id: "reading", label: "Reading handwriting", hint: "Turning your pages into text", icon: ScanText, color: "hsl(var(--accent))" },
    { id: "researching", label: "Checking current affairs", hint: "Searching PIB, PRS and other trusted sources for recent developments", icon: Newspaper, color: "hsl(var(--plum))" },
    { id: "grading", label: "Grading like an examiner", hint: "Checking demands, structure and evidence. This usually takes 1–2 minutes.", icon: FileSearch, color: "hsl(var(--danger))" },
    { id: "finalizing", label: "Writing feedback", hint: "Putting your report together", icon: PenLine, color: "hsl(var(--success))" },
];

const LINES = [90, 70, 85, 60, 80, 50];
const SOURCES = [
    { name: "PIB", pos: "left-[8%] top-[14%]" },
    { name: "PRS", pos: "right-[6%] top-[42%]" },
    { name: "Eco Survey", pos: "left-[5%] bottom-[14%]" },
    { name: "NITI", pos: "right-[10%] bottom-[12%]" },
];
const SPARK_ANGLES = [0, 60, 120, 180, 240, 300];
const TIP_MS = 7000;

function useElapsed(since: number | null) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(t);
    }, []);
    if (!since) return null;
    const s = Math.max(0, Math.floor((now - since) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** One rotating exam tip, paused while the tab is hidden. */
function TipCarousel({ paper }: { paper?: string | null }) {
    const tips = useMemo(() => examTips(paper), [paper]);
    const [i, setI] = useState(0);
    useEffect(() => {
        const t = setInterval(() => {
            if (!document.hidden) setI((n) => (n + 1) % tips.length);
        }, TIP_MS);
        return () => clearInterval(t);
    }, [tips.length]);
    return (
        <div className="mt-5 max-w-2xl rounded-xl bg-ev-plum/10 px-3.5 py-3">
            <div className="flex items-center justify-between gap-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-ev-plum">
                    <Lightbulb className="h-3.5 w-3.5" /> While you wait
                </p>
                <button
                    type="button"
                    onClick={() => setI((n) => (n + 1) % tips.length)}
                    className="-my-2 -mr-2 min-h-[40px] rounded-md px-2 text-xs font-semibold text-ev-plum hover:underline"
                >
                    Next tip
                </button>
            </div>
            {/* Every tip sits in the same grid cell, so the card is as tall as the
                longest tip and doesn't jump when the tip changes. */}
            <div className="mt-1 grid">
                {tips.map((t, k) => (
                    <p
                        key={k}
                        aria-hidden={k !== i}
                        className={cn(
                            "col-start-1 row-start-1 text-sm italic leading-relaxed text-ev-text transition-[opacity,transform] duration-300 motion-reduce:transition-none",
                            k === i ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-1.5 opacity-0",
                        )}
                    >
                        {t}
                    </p>
                ))}
            </div>
        </div>
    );
}

export function EvaluationProgress({
    stage,
    startedAt,
    fileCount,
    gsPaper,
    onCancel,
}: {
    stage: EvaluationStage;
    startedAt: number | null;
    fileCount: number;
    gsPaper?: string | null;
    onCancel?: () => void;
}) {
    const activeIndex = Math.max(0, STEPS.findIndex((s) => s.id === stage));
    const active = STEPS[activeIndex];
    const elapsed = useElapsed(startedAt);

    // Steps that finish while this card is on screen get the tick burst;
    // steps already done when it opens (e.g. after a reload) just show done.
    const [burstFrom] = useState(activeIndex);

    return (
        <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            data-ev-stage={stage}
            style={{ ["--ev-c" as string]: active.color }}
            className="overflow-hidden rounded-2xl border border-ev-border bg-ev-surface shadow-sm"
        >
            {/* The answer sheet, with a small scene for the current step */}
            <div className="relative flex h-32 items-center justify-center overflow-hidden border-b border-ev-border bg-ev-subtle sm:h-36">
                <div
                    className="absolute inset-0 transition-colors duration-500"
                    style={{ backgroundColor: `color-mix(in srgb, ${active.color} 11%, transparent)` }}
                />
                <div className="ev-sheet relative h-24 w-20 rounded-md bg-ev-surface shadow-sm ring-1 ring-ev-border">
                    <div className="space-y-1.5 p-2.5">
                        {LINES.map((w, i) => (
                            <div
                                key={i}
                                className="ev-line h-1 rounded-full bg-ev-muted/25"
                                style={{ width: `${w}%`, ["--n" as string]: i }}
                            />
                        ))}
                    </div>
                    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-md">
                        <div
                            className="ev-scan ev-reader absolute inset-x-0 h-1/3"
                            style={{ background: `linear-gradient(transparent, color-mix(in srgb, ${active.color} 35%, transparent), transparent)` }}
                        />
                    </div>
                    <svg className="ev-pen pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 80 96" fill="none" aria-hidden>
                        <path style={{ ["--n" as string]: 0 }} d="M56 10l4 4 9-10" stroke="var(--ev-c)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                        <path style={{ ["--n" as string]: 1 }} d="M8 46c18-6 38-6 58 2" stroke="var(--ev-c)" strokeWidth="2.6" strokeLinecap="round" />
                        <path style={{ ["--n" as string]: 2 }} d="M56 70l4 4 9-10" stroke="var(--ev-c)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                </div>
                {SOURCES.map((s, i) => (
                    <span
                        key={s.name}
                        className={cn(
                            "ev-src absolute rounded-full border bg-ev-surface px-2.5 py-0.5 text-xs font-semibold text-ev-plum",
                            s.pos,
                        )}
                        style={{ ["--n" as string]: i, borderColor: "hsl(var(--plum) / 0.35)" }}
                        aria-hidden
                    >
                        {s.name}
                    </span>
                ))}
                {fileCount > 1 && (
                    <span className="absolute right-3 top-3 rounded-full bg-ev-surface px-2.5 py-1 text-xs font-medium text-ev-muted ring-1 ring-ev-border">
                        {fileCount} pages
                    </span>
                )}
            </div>

            <div className="p-5 sm:p-6">
                <div className="mb-3 flex items-baseline justify-between">
                    <p className="text-base font-semibold text-ev-text">Evaluating your answer</p>
                    {elapsed && <span className="font-mono text-xs tabular-nums text-ev-muted">{elapsed}</span>}
                </div>

                {/* Segmented bar: one segment per step, in that step's colour */}
                <div className="mb-5 flex gap-1" aria-hidden>
                    {STEPS.map((s, i) => (
                        <div key={s.id} className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-ev-border">
                            <div
                                className={cn(
                                    "absolute inset-0 origin-left rounded-full transition-transform duration-500 ease-out",
                                    i === activeIndex && "ev-breathe",
                                )}
                                style={{
                                    backgroundColor: s.color,
                                    transform: `scaleX(${i < activeIndex ? 1 : i === activeIndex ? 0.5 : 0})`,
                                }}
                            />
                        </div>
                    ))}
                </div>

                <div role="list" className="relative space-y-4">
                    {STEPS.map((step, i) => {
                        const done = i < activeIndex;
                        const current = i === activeIndex;
                        const Icon = step.icon;
                        return (
                            <div
                                role="listitem"
                                key={step.id}
                                className="relative flex gap-3"
                                style={{ ["--ev-c" as string]: step.color }}
                            >
                                {i < STEPS.length - 1 && (
                                    <div className="absolute left-[15px] top-8 h-[calc(100%-8px)] w-px overflow-hidden bg-ev-border">
                                        <div
                                            className="h-full w-px origin-top transition-transform duration-500 ease-out"
                                            style={{ backgroundColor: step.color, transform: `scaleY(${done ? 1 : 0})` }}
                                        />
                                    </div>
                                )}
                                <div
                                    className={cn(
                                        "relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors duration-300",
                                        !done && !current && "border-ev-border bg-ev-surface text-ev-muted/60",
                                    )}
                                    style={
                                        done
                                            ? { backgroundColor: step.color, borderColor: step.color, color: "white" }
                                            : current
                                              ? { borderColor: step.color, color: step.color, backgroundColor: `color-mix(in srgb, ${step.color} 12%, transparent)` }
                                              : undefined
                                    }
                                >
                                    {current && (
                                        <motion.span
                                            className="absolute inset-0 rounded-full border"
                                            style={{ borderColor: step.color }}
                                            animate={{ scale: [1, 1.45], opacity: [0.6, 0] }}
                                            transition={{ duration: 1.4, repeat: Infinity, ease: "easeOut" }}
                                        />
                                    )}
                                    {done ? (
                                        <>
                                            <svg className="ev-tick h-4 w-4" viewBox="0 0 16 16" fill="none" aria-hidden>
                                                <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                                            </svg>
                                            {i >= burstFrom &&
                                                SPARK_ANGLES.map((a) => (
                                                    <span key={a} className="ev-spark" style={{ ["--a" as string]: `${a}deg` }} aria-hidden />
                                                ))}
                                        </>
                                    ) : (
                                        <Icon className="h-4 w-4" />
                                    )}
                                </div>
                                <div className="pt-1">
                                    <p className={cn("text-sm", current ? "font-semibold" : "font-medium", done || current ? "text-ev-text" : "text-ev-muted/70")}>
                                        {step.label}
                                        {done && <span className="sr-only"> (done)</span>}
                                    </p>
                                    {current && (
                                        <motion.p
                                            initial={{ opacity: 0, y: -4 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            className="text-xs text-ev-muted"
                                        >
                                            {step.hint}
                                        </motion.p>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>

                <TipCarousel paper={gsPaper} />

                {onCancel && (
                    <div className="mt-5 flex justify-end border-t border-ev-border pt-4">
                        <button
                            type="button"
                            onClick={onCancel}
                            className="rounded-md px-3 py-1.5 text-sm font-medium text-ev-muted transition-colors hover:bg-ev-danger/10 hover:text-ev-danger"
                        >
                            Cancel evaluation
                        </button>
                    </div>
                )}
            </div>
        </motion.div>
    );
}
