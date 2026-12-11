"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, ChevronDown, ExternalLink, Newspaper, Search } from "lucide-react";
import { cn } from "@/lib/utils";

/* Current-affairs research saved with the evaluation (convex/research.ts). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

const ANGLE_LABELS: Record<string, string> = {
    legislation: "Laws and bills",
    judgments: "Judgments",
    committees: "Committees",
    schemes: "Schemes and policies",
    data_reports: "Data and reports",
    institutions: "Institutions",
    events: "Recent events",
    international: "International",
    discoveries: "New findings",
};

const JOB_LABELS: Record<string, string> = {
    fact_check: "Checks your fact",
    ideal_gap: "Ideal gap",
    extra: "Extra",
};

const CHECK_STYLE: Record<string, string> = {
    correct: "bg-ev-success/10 text-ev-success",
    outdated: "bg-ev-warning/10 text-ev-warning",
    wrong: "bg-ev-danger/10 text-ev-danger",
};

const PRIORITY_STYLE: Record<string, string> = {
    "must-use": "bg-ev-danger/10 text-ev-danger",
    useful: "bg-ev-accent/10 text-ev-accent",
    optional: "bg-ev-subtle text-ev-muted",
};

const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

function host(url: string) {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}

export function ResearchPanel({ research }: { research?: AnyRecord | null }) {
    const [open, setOpen] = useState(false);
    if (!research) return null;

    const plan = (research.plan ?? {}) as AnyRecord;
    const angles = asArray<AnyRecord>(plan.angles);
    const findings = asArray<AnyRecord>(research.findings);
    const queries = asArray<string>(research.queries_run);
    const sources = asArray<string>(research.sources_allowed);
    const fellBack = research.status === "failed" || !research.plan;

    return (
        <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mt-5 rounded-2xl border border-ev-border bg-ev-surface p-4 shadow-sm sm:p-5"
        >
            <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 text-left">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ev-info/10">
                    <Newspaper className="h-4.5 w-4.5 text-ev-info" />
                </div>
                <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-ev-text">Current-affairs research used for grading</div>
                    <div className="truncate text-xs text-ev-muted">
                        {fellBack
                            ? research.note ?? "Gemini searched Google itself"
                            : research.status === "skipped"
                              ? "Static question, so no research needed"
                              : `${findings.length} findings · ${queries.length} searches · as of ${research.today}`}
                    </div>
                </div>
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-ev-muted transition-transform", open && "rotate-180")} />
            </button>

            <AnimatePresence initial={false}>
                {open && (
                    <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.25 }}
                        className="overflow-hidden"
                    >
                        <div className="mt-4 space-y-4 text-sm">
                            {research.error && (
                                <p className="flex items-start gap-2 text-ev-muted">
                                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ev-warning" />
                                    {research.error}
                                </p>
                            )}

                            {plan.subtopic_label && (
                                <div className="rounded-xl bg-ev-subtle p-3">
                                    <div className="text-xs text-ev-muted">
                                        {plan.paper} › {plan.topic} › {plan.subtopic_label}
                                    </div>
                                    {plan.question_focus && <p className="mt-1 text-ev-text">{plan.question_focus}</p>}
                                </div>
                            )}

                            {asArray<AnyRecord>(plan.ideal_needs).length > 0 && (
                                <div className="border-t border-ev-border pt-4">
                                    <div className="mb-2 font-semibold text-ev-text">What an ideal answer needs (used to plan the research)</div>
                                    <div className="space-y-2 text-xs">
                                        {asArray<AnyRecord>(plan.ideal_needs).map((d, i) => (
                                            <div key={i}>
                                                <p className="font-medium text-ev-text">{d.demand}</p>
                                                <div className="mt-1 flex flex-wrap gap-1.5">
                                                    {asArray<string>(d.dimensions).map((dim, j) => {
                                                        const cov = asArray<AnyRecord>(plan.answer_map).find((m) => m.dimension === dim)?.coverage;
                                                        return (
                                                            <span
                                                                key={j}
                                                                className={cn(
                                                                    "rounded-md px-2 py-0.5 ring-1 ring-ev-border",
                                                                    cov === "covered" && "bg-ev-success/10 text-ev-success",
                                                                    cov === "weak" && "bg-ev-warning/10 text-ev-warning",
                                                                    cov === "missing" && "bg-ev-danger/10 text-ev-danger",
                                                                    !cov && "bg-ev-subtle text-ev-text",
                                                                )}
                                                            >
                                                                {dim}
                                                                {cov ? ` · ${cov}` : ""}
                                                            </span>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {angles.length > 0 && (
                                <div className="border-t border-ev-border pt-4">
                                    <div className="mb-2 flex items-center gap-2 font-semibold text-ev-text">
                                        <Search className="h-4 w-4 text-ev-accent" />
                                        Angles and planned searches
                                    </div>
                                    <div role="list" className="space-y-3">
                                        {angles.map((a, i) => (
                                            <div role="listitem" key={i}>
                                                <div className="text-xs font-semibold uppercase tracking-wide text-ev-accent">
                                                    {a.job ? `${JOB_LABELS[a.job] ?? a.job} · ` : ""}
                                                    {ANGLE_LABELS[a.angle] ?? a.angle}
                                                </div>
                                                {a.job && (a.dimension || a.student_line) && (
                                                    <p className="text-xs text-ev-text">
                                                        {a.student_line ? <>You wrote: “{a.student_line}”</> : <>Dimension: {a.dimension}</>}
                                                    </p>
                                                )}
                                                {!a.job && a.target && (
                                                    <p className="text-xs text-ev-text">
                                                        <span className="font-medium">{a.serves === "gap" ? "Fills a gap: " : a.serves === "student_point" ? "Checks your point: " : "Question dimension: "}</span>
                                                        {a.target}
                                                    </p>
                                                )}
                                                {a.why && <p className="text-xs text-ev-muted">{a.why}</p>}
                                                <div className="mt-1 flex flex-wrap gap-1.5">
                                                    {asArray<string>(a.queries).map((q, j) => (
                                                        <span key={j} className="rounded-md bg-ev-subtle px-2 py-0.5 text-xs text-ev-text ring-1 ring-ev-border">
                                                            {q}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {findings.length > 0 && (
                                <div className="border-t border-ev-border pt-4">
                                    <div className="mb-2 font-semibold text-ev-text">Findings given to the examiner</div>
                                    <div role="list" className="space-y-3">
                                        {findings.map((f, i) => (
                                            <div role="listitem" key={i} className="rounded-xl border border-ev-border bg-ev-bg p-3">
                                                <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px]">
                                                    <span className="rounded-md bg-ev-info/10 px-1.5 py-0.5 font-semibold text-ev-info">
                                                        {f.job ? JOB_LABELS[f.job] ?? f.job : ANGLE_LABELS[f.angle] ?? f.angle}
                                                    </span>
                                                    {f.check && (
                                                        <span className={cn("rounded-md px-1.5 py-0.5 font-semibold capitalize", CHECK_STYLE[f.check] ?? "bg-ev-subtle text-ev-muted")}>
                                                            {f.check}
                                                        </span>
                                                    )}
                                                    {f.priority && f.job !== "fact_check" && (
                                                        <span className={cn("rounded-md px-1.5 py-0.5 font-semibold", PRIORITY_STYLE[f.priority] ?? "bg-ev-subtle text-ev-muted")}>
                                                            {f.priority}
                                                        </span>
                                                    )}
                                                    {f.status && <span className="text-ev-muted">{f.status}</span>}
                                                    {f.date && <span className="text-ev-muted">{f.date}</span>}
                                                    {f.verified_link === false && (
                                                        <span className="rounded-md bg-ev-warning/10 px-1.5 py-0.5 text-ev-warning">link not verified</span>
                                                    )}
                                                </div>
                                                <p className="text-ev-text">{f.finding}</p>
                                                {f.correct_value && (
                                                    <p className="mt-1 text-xs text-ev-text">
                                                        <span className="font-medium">Correct: </span>
                                                        {f.correct_value}
                                                    </p>
                                                )}
                                                {f.job && (f.student_line || f.dimension) && (
                                                    <p className="mt-1 text-xs text-ev-text">
                                                        {f.student_line ? <>About your line: “{f.student_line}”</> : <>Fills: {f.dimension}</>}
                                                    </p>
                                                )}
                                                {f.links_to?.target && (
                                                    <p className="mt-1 text-xs text-ev-text">
                                                        <span className="font-medium">{f.links_to.kind === "gap" ? "Fills a gap: " : f.links_to.kind === "student_point" ? "About your point: " : "Question dimension: "}</span>
                                                        {f.links_to.target}
                                                    </p>
                                                )}
                                                {f.why_it_matters && <p className="mt-1 text-xs text-ev-muted">{f.why_it_matters}</p>}
                                                {f.url && (
                                                    <a
                                                        href={f.url}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-ev-accent hover:underline"
                                                    >
                                                        {host(f.url)}
                                                        <ExternalLink className="h-3 w-3" />
                                                    </a>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {(queries.length > 0 || sources.length > 0) && (
                                <div className="border-t border-ev-border pt-4 text-xs text-ev-muted">
                                    {queries.length > 0 && (
                                        <p>
                                            <span className="font-medium text-ev-text">Searches actually run: </span>
                                            {queries.join(" · ")}
                                        </p>
                                    )}
                                    {sources.length > 0 && (
                                        <p className="mt-1">
                                            <span className="font-medium text-ev-text">Sites searched: </span>
                                            {sources.join(", ")}
                                        </p>
                                    )}
                                    {research.note && <p className="mt-1">{research.note}</p>}
                                </div>
                            )}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.div>
    );
}
