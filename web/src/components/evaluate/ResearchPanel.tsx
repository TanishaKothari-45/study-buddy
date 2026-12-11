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
                                                    {ANGLE_LABELS[a.angle] ?? a.angle}
                                                </div>
                                                {a.target && (
                                                    <p className="text-xs text-ev-text">
                                                        <span className="font-medium">{a.serves === "gap" ? "Fills a gap: " : "Checks your point: "}</span>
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
                                                        {ANGLE_LABELS[f.angle] ?? f.angle}
                                                    </span>
                                                    {f.date && <span className="text-ev-muted">{f.date}</span>}
                                                    {f.verified_link === false && (
                                                        <span className="rounded-md bg-ev-warning/10 px-1.5 py-0.5 text-ev-warning">link not verified</span>
                                                    )}
                                                </div>
                                                <p className="text-ev-text">{f.finding}</p>
                                                {f.links_to?.target && (
                                                    <p className="mt-1 text-xs text-ev-text">
                                                        <span className="font-medium">{f.links_to.kind === "gap" ? "Fills a gap: " : "About your point: "}</span>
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
                                    {research.dropped_unlinked > 0 && (
                                        <p className="mt-1">
                                            {research.dropped_unlinked} finding{research.dropped_unlinked === 1 ? " was" : "s were"} dropped because they didn&apos;t relate to your answer or a gap.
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
