"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { useQuery } from "convex/react";
import { ArrowRight, BookOpen, Clock, Flame, PenLine, RotateCcw, Users, X } from "lucide-react";
import { api } from "@convex/_generated/api";
import { cn } from "@/lib/utils";

export type PickedQuestion = {
    id: string;
    paper: "GS1" | "GS2" | "GS3" | "GS4";
    domain: string;
    year: number;
    marks: 10 | 15;
    text: string;
};

type Tab = "week" | "all" | "mine";

const words = (marks: number) => (marks === 10 ? 150 : 250);

function Meta({ q, paper = true }: { q: PickedQuestion; paper?: boolean }) {
    return (
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ev-muted">
            {paper && <span className="rounded bg-ev-accent/10 px-1.5 py-px font-semibold text-ev-accent">{q.paper}</span>}
            <span>
                {q.year} · {q.marks} marks · {words(q.marks)} words
            </span>
        </span>
    );
}

function QuestionCard({ q, onPick, paper }: { q: PickedQuestion; onPick: (q: PickedQuestion) => void; paper?: boolean }) {
    return (
        <button
            type="button"
            onClick={() => onPick(q)}
            className="group flex w-full flex-col items-start justify-start rounded-xl border border-ev-border bg-ev-surface p-3.5 text-left transition-colors hover:border-ev-accent/50 active:bg-ev-subtle"
        >
            <Meta q={q} paper={paper} />
            <span className="mt-1.5 block text-sm leading-snug text-ev-text">{q.text}</span>
            <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-ev-accent">
                Write this <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
        </button>
    );
}

/**
 * "Need a question?" sheet on the evaluate page. Bottom sheet on phones, centred
 * dialog on bigger screens. Picking a question fills the question, GS paper and marks.
 */
export function QuestionPicker({
    open,
    onClose,
    onPick,
}: {
    open: boolean;
    onClose: () => void;
    onPick: (q: PickedQuestion) => void;
}) {
    const data = useQuery(api.questionBank.picker.forMe, open ? {} : "skip");
    const [tab, setTab] = useState<Tab>("week");
    const [paper, setPaper] = useState<"GS1" | "GS2" | "GS3" | "GS4">("GS1");

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        window.addEventListener("keydown", onKey);
        return () => {
            document.body.style.overflow = prev;
            window.removeEventListener("keydown", onKey);
        };
    }, [open, onClose]);

    const weekDomains = useMemo(
        () => (data ? data.weekDomains.map((id) => data.domains.find((d) => d.domain === id)!).filter(Boolean) : []),
        [data],
    );
    const poorCount = data?.attempts.filter((a) => a.latest.band === "poor").length ?? 0;
    const pick = (q: PickedQuestion) => {
        onPick(q);
        onClose();
    };

    const domainList = (list: NonNullable<typeof data>["domains"], showPaper: boolean) => (
        <div className="space-y-5">
            {list.map((d) => (
                <section key={d.domain} aria-label={d.name}>
                    <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-ev-text">
                        {showPaper && (
                            <span className="rounded bg-ev-accent/10 px-1.5 py-px text-xs font-semibold text-ev-accent">{d.paper}</span>
                        )}
                        {d.name}
                        <span className="ml-auto text-xs font-normal text-ev-muted">
                            {d.total - d.left} of {d.total} done
                        </span>
                    </h3>
                    {d.questions.length > 0 ? (
                        <div className="grid gap-2 sm:grid-cols-2">
                            {d.questions.map((q) => (
                                <QuestionCard key={q.id} q={q} onPick={pick} paper={false} />
                            ))}
                        </div>
                    ) : (
                        <p className="rounded-xl border border-dashed border-ev-border px-3.5 py-3 text-sm text-ev-muted">
                            You&apos;ve written every question here. New ones are coming.
                        </p>
                    )}
                </section>
            ))}
        </div>
    );

    return (
        <AnimatePresence>
            {open && (
                <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
                    <motion.div
                        className="absolute inset-0 bg-black/40"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={onClose}
                    />
                    <motion.div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="picker-title"
                        initial={{ y: "100%" }}
                        animate={{ y: 0 }}
                        exit={{ y: "100%" }}
                        transition={{ type: "spring", damping: 30, stiffness: 300 }}
                        className="relative flex max-h-[88dvh] w-full flex-col rounded-t-2xl bg-ev-bg shadow-xl sm:max-h-[85vh] sm:max-w-3xl sm:rounded-2xl"
                    >
                        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-ev-border sm:hidden" aria-hidden="true" />
                        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-3 sm:pt-5">
                            <div>
                                <h2 id="picker-title" className="text-lg font-semibold text-ev-text">
                                    Pick a past-year question
                                </h2>
                                <p className="text-xs text-ev-muted">Real UPSC Mains questions. Write it on paper, then upload.</p>
                            </div>
                            <button
                                type="button"
                                onClick={onClose}
                                aria-label="Close"
                                className="-mr-1 rounded-lg p-2 text-ev-muted hover:bg-ev-subtle hover:text-ev-text"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        </div>

                        <div role="tablist" className="mx-5 mb-3 grid grid-cols-3 gap-1 rounded-xl bg-ev-subtle p-1 text-sm font-medium">
                            {([
                                ["week", "This week"],
                                ["all", "All topics"],
                                ["mine", `Attempts${data?.attempts.length ? ` · ${data.attempts.length}` : ""}`],
                            ] as const).map(([value, label]) => (
                                <button
                                    key={value}
                                    type="button"
                                    role="tab"
                                    aria-selected={tab === value}
                                    onClick={() => setTab(value)}
                                    className={cn(
                                        "h-9 rounded-lg px-1 transition-colors",
                                        tab === value ? "bg-ev-surface text-ev-text shadow-sm" : "text-ev-muted hover:text-ev-text",
                                    )}
                                >
                                    {label}
                                    {value === "mine" && poorCount > 0 && (
                                        <span className="ml-1 inline-block h-1.5 w-1.5 -translate-y-1.5 rounded-full bg-ev-accent" aria-hidden="true" />
                                    )}
                                </button>
                            ))}
                        </div>

                        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                            {data === undefined ? (
                                <div className="space-y-3">
                                    <div className="ev-shimmer h-32 rounded-xl" />
                                    <div className="ev-shimmer h-24 rounded-xl" />
                                    <div className="ev-shimmer h-24 rounded-xl" />
                                </div>
                            ) : tab === "week" ? (
                                <div className="space-y-6">
                                    <section
                                        aria-label="Question of the day"
                                        className="rounded-2xl border-2 border-ev-accent/40 bg-ev-accent/5 p-4"
                                    >
                                        <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ev-accent">
                                            <Flame className="h-3.5 w-3.5" /> Question of the day
                                        </p>
                                        <Meta q={data.qotd.question} />
                                        <p className="mt-1.5 text-[15px] font-medium leading-snug text-ev-text">{data.qotd.question.text}</p>
                                        {data.qotd.writersToday !== null && (
                                            <p className="mt-2 flex items-center gap-1.5 text-xs text-ev-muted">
                                                <Users className="h-3.5 w-3.5" /> {data.qotd.writersToday} aspirants wrote this today
                                            </p>
                                        )}
                                        <div className="mt-3 flex flex-wrap items-center gap-2">
                                            {data.qotd.mine ? (
                                                <>
                                                    <Link
                                                        href={`/evaluate?id=${data.qotd.mine.evaluationId}`}
                                                        onClick={onClose}
                                                        className="inline-flex h-10 items-center rounded-lg border border-ev-border bg-ev-surface px-3.5 text-sm font-medium text-ev-text"
                                                    >
                                                        Done{data.qotd.mine.score ? ` · ${data.qotd.mine.score}` : ""} · See report
                                                    </Link>
                                                    {data.qotd.mine.band === "poor" && (
                                                        <button
                                                            type="button"
                                                            onClick={() => pick(data.qotd.question)}
                                                            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-ev-accent px-3.5 text-sm font-semibold text-white"
                                                        >
                                                            <RotateCcw className="h-4 w-4" /> Try again
                                                        </button>
                                                    )}
                                                </>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => pick(data.qotd.question)}
                                                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-ev-accent px-4 text-sm font-semibold text-white hover:bg-ev-accent-hover"
                                                >
                                                    Write today&apos;s question <ArrowRight className="h-4 w-4" />
                                                </button>
                                            )}
                                        </div>
                                    </section>

                                    <div>
                                        <p className="mb-3 text-xs text-ev-muted">
                                            This week&apos;s topics change every Monday. Want a specific topic? Open{" "}
                                            <button type="button" onClick={() => setTab("all")} className="font-semibold text-ev-accent hover:underline">
                                                All topics
                                            </button>
                                            .
                                        </p>
                                        {domainList(weekDomains, true)}
                                    </div>
                                </div>
                            ) : tab === "all" ? (
                                <div>
                                    <div role="radiogroup" aria-label="GS paper" className="sticky top-0 z-10 -mx-5 mb-4 grid grid-cols-4 gap-1.5 bg-ev-bg px-5 pb-2">
                                        {(["GS1", "GS2", "GS3", "GS4"] as const).map((p) => (
                                            <button
                                                key={p}
                                                type="button"
                                                role="radio"
                                                aria-checked={paper === p}
                                                onClick={() => setPaper(p)}
                                                className={cn(
                                                    "h-9 rounded-lg border text-sm font-medium",
                                                    paper === p
                                                        ? "border-ev-accent bg-ev-accent/10 text-ev-accent"
                                                        : "border-ev-border text-ev-muted hover:text-ev-text",
                                                )}
                                            >
                                                {p}
                                            </button>
                                        ))}
                                    </div>
                                    {domainList(
                                        data.domains.filter((d) => d.paper === paper),
                                        false,
                                    )}
                                </div>
                            ) : data.attempts.length === 0 ? (
                                <div className="py-10 text-center">
                                    <BookOpen className="mx-auto mb-3 h-8 w-8 text-ev-muted" />
                                    <p className="text-sm font-medium text-ev-text">No attempts yet</p>
                                    <p className="mt-1 text-xs text-ev-muted">Questions you write from this list show up here with your score.</p>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {poorCount > 0 && (
                                        <p className="mb-1 text-xs text-ev-muted">
                                            Rewriting a weak answer after reading the feedback is the fastest way to improve. Start with the ones marked Try again.
                                        </p>
                                    )}
                                    {data.attempts.map((a) => {
                                        const running = a.latest.status === "queued" || a.latest.status === "processing";
                                        return (
                                            <div key={a.question.id} className="rounded-xl border border-ev-border bg-ev-surface p-3.5">
                                                <div className="flex items-start gap-3">
                                                    <div className="min-w-0 flex-1">
                                                        <Meta q={a.question} />
                                                        <p className="mt-1 line-clamp-3 text-sm leading-snug text-ev-text">{a.question.text}</p>
                                                    </div>
                                                    {running ? (
                                                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-ev-accent">
                                                            <Clock className="h-3.5 w-3.5 animate-pulse" /> Checking
                                                        </span>
                                                    ) : a.latest.score ? (
                                                        <span className="shrink-0 rounded-full bg-ev-subtle px-2.5 py-1 text-sm font-semibold tabular-nums text-ev-text">
                                                            {a.latest.score}
                                                        </span>
                                                    ) : null}
                                                </div>
                                                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                                    <Link
                                                        href={`/evaluate?id=${a.latest.evaluationId}`}
                                                        onClick={onClose}
                                                        className="inline-flex h-9 items-center rounded-lg border border-ev-border px-3 text-xs font-medium text-ev-text hover:border-ev-accent/50"
                                                    >
                                                        See report
                                                    </Link>
                                                    {a.latest.band === "poor" && !running && (
                                                        <button
                                                            type="button"
                                                            onClick={() => pick(a.question)}
                                                            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-ev-accent px-3 text-xs font-semibold text-white hover:bg-ev-accent-hover"
                                                        >
                                                            <RotateCcw className="h-3.5 w-3.5" /> Try again
                                                        </button>
                                                    )}
                                                    {a.count > 1 && <span className="text-xs text-ev-muted">Written {a.count} times</span>}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    );
}

/**
 * Slim "Question of the day" strip above the upload form, so students without
 * an answer of their own see something to write right away.
 */
export function QuestionOfTheDay({ onPick, onBrowse }: { onPick: (q: PickedQuestion) => void; onBrowse: () => void }) {
    const data = useQuery(api.questionBank.picker.forMe, {});
    if (!data) return null;
    const { question, mine, writersToday } = data.qotd;
    return (
        <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            aria-label="Question of the day"
            className="mb-4 rounded-2xl border border-ev-accent/30 bg-ev-accent/5 p-4 sm:flex sm:items-center sm:gap-5"
        >
            <div className="min-w-0 flex-1">
                <p className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider text-ev-accent">
                        <Flame className="h-3.5 w-3.5" /> No answer yet? Write today&apos;s question
                    </span>
                </p>
                <Meta q={question} />
                <p className="mt-1 line-clamp-3 text-sm leading-snug text-ev-text sm:line-clamp-2">{question.text}</p>
                {writersToday !== null && (
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-ev-muted">
                        <Users className="h-3.5 w-3.5" /> {writersToday} aspirants wrote this today
                    </p>
                )}
            </div>
            <div className="mt-3 flex shrink-0 items-center gap-2 sm:mt-0 sm:flex-col sm:items-stretch">
                {mine && mine.band !== "poor" ? (
                    <Link
                        href={`/evaluate?id=${mine.evaluationId}`}
                        className="inline-flex h-10 flex-1 items-center justify-center sm:flex-none rounded-lg border border-ev-border bg-ev-surface px-3.5 text-sm font-medium text-ev-text"
                    >
                        Done{mine.score ? ` · ${mine.score}` : ""}
                    </Link>
                ) : (
                    <button
                        type="button"
                        onClick={() => onPick(question)}
                        className="inline-flex h-10 flex-1 items-center justify-center sm:flex-none gap-1.5 rounded-lg bg-ev-accent px-4 text-sm font-semibold text-white hover:bg-ev-accent-hover"
                    >
                        {mine ? (
                            <>
                                <RotateCcw className="h-4 w-4" /> Try again
                            </>
                        ) : (
                            <>
                                Write this <ArrowRight className="h-4 w-4" />
                            </>
                        )}
                    </button>
                )}
                <button
                    type="button"
                    onClick={onBrowse}
                    className="inline-flex h-10 flex-1 items-center justify-center sm:flex-none rounded-lg border border-ev-border bg-ev-surface px-3.5 text-sm font-medium text-ev-text hover:border-ev-accent/50"
                >
                    More questions
                </button>
            </div>
        </motion.section>
    );
}

/**
 * The picked question, shown at the top of the form so it's on screen while the
 * student writes (on phones the question box is far below the upload area).
 */
export function PickedQuestionCard({ q, onChange, onRemove }: { q: PickedQuestion; onChange: () => void; onRemove: () => void }) {
    return (
        <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            aria-label="Your question"
            className="mb-4 rounded-2xl border border-ev-accent/30 bg-ev-accent/5 p-4"
        >
            <div className="mb-1 flex items-center gap-2">
                <p className="flex-1 text-xs font-semibold uppercase tracking-wider text-ev-accent">Your question</p>
                <button type="button" onClick={onChange} className="text-xs font-semibold text-ev-accent hover:underline">
                    Change
                </button>
                <button
                    type="button"
                    onClick={onRemove}
                    aria-label="Remove this question"
                    className="-mr-1 rounded p-1 text-ev-muted hover:bg-ev-accent/10 hover:text-ev-text"
                >
                    <X className="h-4 w-4" />
                </button>
            </div>
            <Meta q={q} />
            <p className="mt-1.5 text-[15px] font-medium leading-snug text-ev-text">{q.text}</p>
            <p className="mt-3 flex items-start gap-2 rounded-lg bg-ev-surface/70 px-3 py-2 text-xs text-ev-muted">
                <PenLine className="mt-px h-3.5 w-3.5 shrink-0 text-ev-accent" />
                <span>
                    Write it on paper in about {q.marks === 10 ? 7 : 11} minutes (exam pace) and aim for {words(q.marks)} words.
                    Then snap your pages below. Paper and marks are filled in for you.
                </span>
            </p>
        </motion.section>
    );
}
