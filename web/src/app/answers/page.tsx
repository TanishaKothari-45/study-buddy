"use client";

import { Suspense } from "react";
import Link from "next/link";
import { EmptyStackArt } from "@/components/art/Illustrations";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MotionConfig, motion } from "framer-motion";
import { usePaginatedQuery } from "convex/react";
import { ArrowRight, History, Loader2, Plus } from "lucide-react";
import { AnswerCard } from "@/components/answers/AnswerCard";
import { api } from "@convex/_generated/api";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 10;
const PAPERS = ["GS1", "GS2", "GS3", "GS4"] as const;
type Paper = (typeof PAPERS)[number];

function AnswersInner() {
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const raw = searchParams.get("paper");
    const paper: Paper | undefined = PAPERS.includes(raw as Paper) ? (raw as Paper) : undefined;

    const { results, status, loadMore } = usePaginatedQuery(
        api.evaluations.listMyAnswers,
        paper ? { gsPaper: paper } : {},
        { initialNumItems: PAGE_SIZE },
    );

    const setPaper = (p: Paper | undefined) => router.replace(p ? `${pathname}?paper=${p}` : pathname, { scroll: false });

    return (
        <div className="mx-auto w-full max-w-3xl px-4 pb-12 pt-6 md:px-8 md:pt-8">
            <header className="mb-5 flex items-end justify-between gap-3">
                <div>
                    <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ev-accent">
                        <History className="h-3.5 w-3.5" /> History
                    </p>
                    <h1 className="text-2xl font-semibold tracking-tight text-ev-text md:text-3xl">My answers</h1>
                    <p className="mt-1 text-sm text-ev-muted">Every answer you&apos;ve checked, with its full feedback.</p>
                </div>
                <Link
                    href="/evaluate"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-ev-accent px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-ev-accent-hover"
                >
                    <Plus className="h-4 w-4" /> New
                </Link>
            </header>

            {/* Paper filter: one row of chips, scrolls sideways on small phones */}
            <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0" role="tablist" aria-label="Filter by GS paper">
                {[undefined, ...PAPERS].map((p) => {
                    const active = p === paper;
                    return (
                        <button
                            key={p ?? "all"}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setPaper(p)}
                            className={cn(
                                "ev-chip shrink-0 rounded-full border px-4 py-1.5 text-sm font-medium",
                                active
                                    ? "border-ev-accent bg-ev-accent text-white"
                                    : "border-ev-border bg-ev-surface text-ev-text hover:border-ev-accent/50",
                            )}
                        >
                            {p ?? "All"}
                        </button>
                    );
                })}
            </div>

            {status === "LoadingFirstPage" ? (
                <div className="space-y-3">
                    {[0, 1, 2].map((i) => (
                        <div key={i} className="ev-shimmer h-32 rounded-2xl" />
                    ))}
                </div>
            ) : results.length === 0 ? (
                <div className="group rounded-2xl border border-dashed border-ev-border bg-ev-surface px-6 py-10 text-center">
                    <EmptyStackArt className="mx-auto mb-3 h-24 w-36" />
                    <p className="text-base font-medium text-ev-text">
                        {paper ? `No ${paper} answers yet.` : "No answers yet."}
                    </p>
                    <p className="mt-1 text-sm text-ev-muted">Check your first answer and it will be saved here.</p>
                    <Link
                        href="/evaluate"
                        className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-ev-accent px-4 py-2 text-sm font-semibold text-white hover:bg-ev-accent-hover"
                    >
                        Check an answer <ArrowRight className="h-4 w-4" />
                    </Link>
                </div>
            ) : (
                <div role="list" className="space-y-3">
                    {results.map((a, i) => {
                        return (
                            <motion.div role="listitem"
                                key={a._id}
                                initial={{ opacity: 0, y: 6 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: Math.min(i % PAGE_SIZE, 6) * 0.03 }}
                            >
                                <AnswerCard answer={a} />
                            </motion.div>
                        );
                    })}
                </div>
            )}

            {(status === "CanLoadMore" || status === "LoadingMore") && (
                <div className="mt-5 flex justify-center">
                    <button
                        type="button"
                        onClick={() => loadMore(PAGE_SIZE)}
                        disabled={status === "LoadingMore"}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-ev-border bg-ev-surface px-4 py-3 text-sm font-medium text-ev-text transition-colors hover:border-ev-accent/50 disabled:opacity-60 sm:w-auto"
                    >
                        {status === "LoadingMore" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                        Show {PAGE_SIZE} more
                    </button>
                </div>
            )}
        </div>
    );
}

export default function AnswersPage() {
    return (
        <Suspense fallback={null}>
            <MotionConfig reducedMotion="user">
                <AnswersInner />
            </MotionConfig>
        </Suspense>
    );
}
