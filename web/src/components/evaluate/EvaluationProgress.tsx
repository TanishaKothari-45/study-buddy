"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Check, FileSearch, Newspaper, PenLine, ScanText, Upload } from "lucide-react";
import { cn } from "@/lib/utils";

export type EvaluationStage = "uploading" | "reading" | "researching" | "grading" | "finalizing";

const STEPS: { id: EvaluationStage; label: string; hint: string; icon: typeof Upload }[] = [
    { id: "uploading", label: "Uploading pages", hint: "Sending your answer sheet", icon: Upload },
    { id: "reading", label: "Reading handwriting", hint: "Turning your pages into text", icon: ScanText },
    { id: "researching", label: "Checking current affairs", hint: "Searching PIB, PRS and other trusted sources for recent developments", icon: Newspaper },
    { id: "grading", label: "Grading like an examiner", hint: "Checking demands, structure and evidence. This usually takes 1–2 minutes.", icon: FileSearch },
    { id: "finalizing", label: "Writing feedback", hint: "Putting your report together", icon: PenLine },
];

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

export function EvaluationProgress({
    stage,
    startedAt,
    fileCount,
    onCancel,
}: {
    stage: EvaluationStage;
    startedAt: number | null;
    fileCount: number;
    onCancel?: () => void;
}) {
    const activeIndex = STEPS.findIndex((s) => s.id === stage);
    const elapsed = useElapsed(startedAt);

    return (
        <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="overflow-hidden rounded-2xl border border-ev-border bg-ev-surface shadow-sm"
        >
            {/* Answer sheet being "scanned" */}
            <div className="relative flex h-32 items-center sm:h-36 justify-center overflow-hidden border-b border-ev-border bg-ev-subtle">
                <div className="relative h-24 w-20 rounded-md bg-ev-surface shadow-sm ring-1 ring-ev-border">
                    <div className="space-y-1.5 p-2.5">
                        {[90, 70, 85, 60, 80, 50].map((w, i) => (
                            <div key={i} className="h-1 rounded-full bg-ev-muted/25" style={{ width: `${w}%` }} />
                        ))}
                    </div>
                    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-md">
                        <div className="ev-scan absolute inset-x-0 h-1/3 bg-gradient-to-b from-transparent via-ev-accent/25 to-transparent" />
                    </div>
                </div>
                {fileCount > 1 && (
                    <span className="absolute right-4 top-4 rounded-full bg-ev-surface px-2.5 py-1 text-xs font-medium text-ev-muted ring-1 ring-ev-border">
                        {fileCount} pages
                    </span>
                )}
            </div>

            <div className="p-5 sm:p-6">
                <div className="mb-5 flex items-baseline justify-between">
                    <p className="text-base font-semibold text-ev-text">Evaluating your answer</p>
                    {elapsed && <span className="font-mono text-xs tabular-nums text-ev-muted">{elapsed}</span>}
                </div>

                <div role="list" className="relative space-y-4">
                    {STEPS.map((step, i) => {
                        const done = i < activeIndex;
                        const active = i === activeIndex;
                        const Icon = step.icon;
                        return (
                            <div role="listitem" key={step.id} className="relative flex gap-3">
                                {i < STEPS.length - 1 && (
                                    <div className="absolute left-[15px] top-8 h-[calc(100%-8px)] w-px bg-ev-border">
                                        <motion.div
                                            className="w-px bg-ev-accent"
                                            initial={false}
                                            animate={{ height: done ? "100%" : "0%" }}
                                            transition={{ duration: 0.4, ease: "easeOut" }}
                                        />
                                    </div>
                                )}
                                <div
                                    className={cn(
                                        "relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors duration-300",
                                        done && "border-ev-accent bg-ev-accent text-white",
                                        active && "border-ev-accent bg-ev-accent/10 text-ev-accent",
                                        !done && !active && "border-ev-border bg-ev-surface text-ev-muted/60",
                                    )}
                                >
                                    {active && (
                                        <motion.span
                                            className="absolute inset-0 rounded-full border border-ev-accent"
                                            animate={{ scale: [1, 1.45], opacity: [0.6, 0] }}
                                            transition={{ duration: 1.4, repeat: Infinity, ease: "easeOut" }}
                                        />
                                    )}
                                    {done ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                                </div>
                                <div className="pt-1">
                                    <p className={cn("text-sm font-medium", done || active ? "text-ev-text" : "text-ev-muted/70")}>
                                        {step.label}
                                    </p>
                                    {active && (
                                        <motion.p
                                            initial={{ opacity: 0, height: 0 }}
                                            animate={{ opacity: 1, height: "auto" }}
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

                {onCancel && (
                    <div className="mt-6 flex justify-end border-t border-ev-border pt-4">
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
