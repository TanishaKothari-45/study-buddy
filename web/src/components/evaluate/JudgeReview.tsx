"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, ChevronDown, Gavel, Loader2, RotateCw, SearchX, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";

/* Claude's review of Gemini's evaluation (see convex/judge.ts and
   convex/evaluation/judgePrompt.ts). Read defensively like the report. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;
type JudgeStatus = "pending" | "running" | "completed" | "failed" | "skipped";

const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

const DIMENSIONS: { key: string; label: string }[] = [
    { key: "reading_accuracy", label: "Reading the handwriting" },
    { key: "factual_accuracy", label: "Facts in the feedback" },
    { key: "calibration", label: "Fair scoring" },
    { key: "question_fit", label: "Fits the question" },
    { key: "actionability", label: "Useful advice" },
    { key: "completeness", label: "Nothing important missed" },
];

const VERDICT: Record<string, { label: string; tone: string }> = {
    reliable: { label: "Reliable", tone: "bg-ev-success/10 text-ev-success ring-ev-success/25" },
    mostly_reliable: { label: "Mostly reliable", tone: "bg-ev-warning/10 text-ev-warning ring-ev-warning/25" },
    unreliable: { label: "Unreliable", tone: "bg-ev-danger/10 text-ev-danger ring-ev-danger/25" },
};

const SEVERITY_TONE: Record<string, string> = {
    high: "bg-ev-danger/10 text-ev-danger",
    medium: "bg-ev-warning/10 text-ev-warning",
    low: "bg-ev-info/10 text-ev-info",
};

function scoreTone(score: number, max: number) {
    const r = score / max;
    if (r >= 0.75) return "bg-ev-success";
    if (r >= 0.5) return "bg-ev-warning";
    return "bg-ev-danger";
}

function friendlyModel(model?: string | null) {
    if (!model) return undefined;
    return model
        .replace(/^claude-/, "Claude ")
        .replace(/^gemini-/, "Gemini ")
        .replace(/-(\d+)-(\d+)$/, " $1.$2")
        .replace(/-/g, " ")
        .replace(/\b(opus|sonnet|haiku|fable|pro|flash)\b/g, (m) => m[0].toUpperCase() + m.slice(1));
}

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
    return (
        <div className="border-t border-ev-border pt-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-ev-text">
                {icon}
                {title}
            </div>
            {children}
        </div>
    );
}

export function JudgeReview({
    status,
    review,
    error,
    judgeModel,
    evaluatorModel,
    onRerun,
    factCorrections,
}: {
    status?: JudgeStatus | null;
    review?: AnyRecord | null;
    error?: string | null;
    judgeModel?: string | null;
    evaluatorModel?: string | null;
    onRerun?: () => void;
    /** Corrections the final accuracy pass applied to Gemini's feedback before saving. */
    factCorrections?: AnyRecord[] | null;
}) {
    const [open, setOpen] = useState(false);
    const fixes = Array.isArray(factCorrections) ? factCorrections : [];
    if (!status) return null;

    const busy = status === "pending" || status === "running";
    const header = (
        <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ev-accent/10">
                <Gavel className="h-4.5 w-4.5 text-ev-accent" />
            </div>
            <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-ev-text">Claude&apos;s review of this evaluation</div>
                <div className="truncate text-xs text-ev-muted">
                    {friendlyModel(judgeModel) ?? "Claude"} checking {friendlyModel(evaluatorModel) ?? "Gemini"}
                </div>
            </div>
        </div>
    );

    if (busy) {
        return (
            <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mb-5 rounded-2xl border border-ev-border bg-ev-surface p-4 shadow-sm sm:p-5"
            >
                {header}
                <div className="mt-4 flex items-center gap-2 text-sm text-ev-muted">
                    <Loader2 className="h-4 w-4 animate-spin text-ev-accent" />
                    Claude is reading the pages and checking Gemini&apos;s feedback. This takes a minute or two.
                </div>
                <div className="mt-3 space-y-2">
                    <div className="ev-shimmer h-3 w-3/4 rounded" />
                    <div className="ev-shimmer h-3 w-1/2 rounded" />
                </div>
            </motion.div>
        );
    }

    if (status !== "completed" || !review) {
        return (
            <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mb-5 rounded-2xl border border-ev-border bg-ev-surface p-4 shadow-sm sm:p-5"
            >
                {header}
                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="flex items-start gap-2 text-sm text-ev-muted">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ev-warning" />
                        {error ?? "Claude's review isn't available for this evaluation."}
                    </p>
                    {onRerun && (
                        <button
                            type="button"
                            onClick={onRerun}
                            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-ev-border px-3 text-sm font-medium text-ev-text transition-colors hover:bg-ev-subtle"
                        >
                            <RotateCw className="h-4 w-4" />
                            Run review
                        </button>
                    )}
                </div>
            </motion.div>
        );
    }

    const trust = Number(review.trust_score) || 0;
    const verdict = VERDICT[review.verdict] ?? VERDICT.mostly_reliable;
    const dims = (review.dimensions ?? {}) as AnyRecord;
    const issues = asArray<AnyRecord>(review.issues);
    const missed = asArray<string>(review.missed_by_examiner);
    const suggestions = asArray<string>(review.prompt_suggestions);

    return (
        <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-5 rounded-2xl border border-ev-accent/25 bg-ev-surface p-4 shadow-sm sm:p-5"
        >
            <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 text-left">
                <div className="min-w-0 flex-1">{header}</div>
                <div className="flex shrink-0 items-center gap-2">
                    <div className="text-right">
                        <div className="text-xl font-bold leading-none text-ev-text">
                            {trust}
                            <span className="text-sm font-medium text-ev-muted">/10</span>
                        </div>
                        <div className="text-[11px] text-ev-muted">trust</div>
                    </div>
                    <ChevronDown className={cn("h-4 w-4 text-ev-muted transition-transform", open && "rotate-180")} />
                </div>
            </button>

            <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className={cn("inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1", verdict.tone)}>
                    {verdict.label}
                </span>
                {issues.length > 0 && (
                    <span className="inline-flex rounded-full bg-ev-subtle px-2.5 py-1 text-xs font-medium text-ev-muted ring-1 ring-ev-border">
                        {issues.length} {issues.length === 1 ? "issue" : "issues"} found
                    </span>
                )}
            </div>
            {review.summary && <p className="mt-3 text-sm leading-relaxed text-ev-text">{review.summary}</p>}

            <AnimatePresence initial={false}>
                {open && (
                    <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.25 }}
                        className="overflow-hidden"
                    >
                        <div className="mt-4 space-y-4">
                            <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                                {DIMENSIONS.map(({ key, label }) => {
                                    const d = (dims[key] ?? {}) as AnyRecord;
                                    const score = Number(d.score) || 0;
                                    return (
                                        <div key={key}>
                                            <div className="mb-1 flex items-center justify-between text-xs">
                                                <span className="font-medium text-ev-text">{label}</span>
                                                <span className="text-ev-muted">{score}/5</span>
                                            </div>
                                            <div className="h-1.5 overflow-hidden rounded-full bg-ev-subtle">
                                                <motion.div
                                                    initial={{ width: 0 }}
                                                    animate={{ width: `${(score / 5) * 100}%` }}
                                                    transition={{ duration: 0.6, ease: "easeOut" }}
                                                    className={cn("h-full rounded-full", scoreTone(score, 5))}
                                                />
                                            </div>
                                            {d.comment && <p className="mt-1 text-xs leading-relaxed text-ev-muted">{d.comment}</p>}
                                        </div>
                                    );
                                })}
                            </div>

                            {issues.length > 0 && (
                                <Section title="Where Gemini got it wrong" icon={<AlertTriangle className="h-4 w-4 text-ev-danger" />}>
                                    <div role="list" className="space-y-3">
                                        {issues.map((issue, i) => (
                                            <div role="listitem" key={i} className="rounded-xl border border-ev-border bg-ev-bg p-3">
                                                <div className="mb-2 flex flex-wrap items-center gap-2">
                                                    <span
                                                        className={cn(
                                                            "rounded-md px-1.5 py-0.5 text-[11px] font-semibold uppercase",
                                                            SEVERITY_TONE[issue.severity] ?? SEVERITY_TONE.low,
                                                        )}
                                                    >
                                                        {issue.severity}
                                                    </span>
                                                    {issue.section && (
                                                        <span className="text-xs text-ev-muted">{String(issue.section).replace(/_/g, " ")}</span>
                                                    )}
                                                </div>
                                                {issue.examiner_said && (
                                                    <p className="mb-2 border-l-2 border-ev-border pl-2 text-xs italic text-ev-muted">
                                                        Gemini: &ldquo;{issue.examiner_said}&rdquo;
                                                    </p>
                                                )}
                                                <p className="text-sm text-ev-text">{issue.problem}</p>
                                                {issue.correction && (
                                                    <p className="mt-1.5 text-sm text-ev-success">
                                                        <span className="font-medium">Should be: </span>
                                                        {issue.correction}
                                                    </p>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </Section>
                            )}

                            {missed.length > 0 && (
                                <Section title="What Gemini missed" icon={<SearchX className="h-4 w-4 text-ev-warning" />}>
                                    <div role="list" className="space-y-1.5">
                                        {missed.map((m, i) => (
                                            <div role="listitem" key={i} className="flex gap-2 text-sm text-ev-text">
                                                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-ev-warning" />
                                                {m}
                                            </div>
                                        ))}
                                    </div>
                                </Section>
                            )}

                            {suggestions.length > 0 && (
                                <Section title="Suggested prompt changes" icon={<Wrench className="h-4 w-4 text-ev-info" />}>
                                    <div role="list" className="space-y-1.5">
                                        {suggestions.map((s, i) => (
                                            <div role="listitem" key={i} className="flex gap-2 text-sm text-ev-text">
                                                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-ev-info" />
                                                {s}
                                            </div>
                                        ))}
                                    </div>
                                </Section>
                            )}

                            {fixes.length > 0 && (
                                <Section title={`Accuracy fixes already applied (${fixes.length})`} icon={<Wrench className="h-4 w-4 text-ev-success" />}>
                                    <div role="list" className="space-y-2">
                                        {fixes.map((f, i) => (
                                            <div role="listitem" key={i} className="text-sm text-ev-text">
                                                <span className="mr-1.5 text-[11px] font-semibold uppercase text-ev-muted">{String(f.kind ?? "")}</span>
                                                <span className="line-through opacity-60">{String(f.wrong_text ?? "")}</span> → {String(f.right_text ?? "")}
                                                {f.reason ? <span className="block text-xs text-ev-muted">{String(f.reason)}</span> : null}
                                            </div>
                                        ))}
                                    </div>
                                </Section>
                            )}

                            {onRerun && (
                                <div className="flex justify-end border-t border-ev-border pt-3">
                                    <button
                                        type="button"
                                        onClick={onRerun}
                                        className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium text-ev-muted transition-colors hover:bg-ev-subtle hover:text-ev-text"
                                    >
                                        <RotateCw className="h-3.5 w-3.5" />
                                        Run the review again
                                    </button>
                                </div>
                            )}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.div>
    );
}
