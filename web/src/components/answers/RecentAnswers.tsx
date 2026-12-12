import Link from "next/link";
import { ArrowRight, Clock, History } from "lucide-react";

export type RecentAnswer = {
    _id: string;
    status: string;
    question: string | null;
    gsPaper: string | null;
    domain: string | null;
    scoreFrom: number | null;
    scoreTo: number | null;
    outOf: number | null;
    createdAt: number;
    questionNumber: number | null;
};

function when(ts: number) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return "Just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    const days = Math.floor(s / 86400);
    if (days === 1) return "Yesterday";
    if (days < 7) return `${days} days ago`;
    return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/**
 * The 5 latest answers as a short vertical list under the upload form: paper,
 * full question (2 lines), score. Each row opens its report; "See all" opens
 * My answers, which pages through the rest 10 at a time.
 */
export function RecentAnswers({ answers }: { answers: RecentAnswer[] }) {
    return (
        <section aria-labelledby="recent-heading" className="mt-6 overflow-hidden rounded-2xl border border-ev-border bg-ev-surface shadow-sm">
            <div className="border-b border-ev-border px-4 py-3">
                <h2 id="recent-heading" className="flex items-center gap-1.5 text-sm font-semibold text-ev-text">
                    <History className="h-4 w-4 text-ev-muted" /> Your recent answers
                </h2>
            </div>

            <div role="list">
                {answers.map((a) => {
                    const running = a.status === "queued" || a.status === "processing";
                    const score =
                        a.scoreFrom !== null && a.outOf !== null
                            ? `${a.scoreTo !== null && a.scoreTo !== a.scoreFrom ? `${a.scoreFrom}–${a.scoreTo}` : a.scoreFrom}/${a.outOf}`
                            : null;
                    return (
                        <Link
                            key={a._id}
                            role="listitem"
                            href={`/evaluate?id=${a._id}`}
                            className="flex items-center gap-3 border-b border-ev-border px-4 py-3 transition-colors last:border-b-0 hover:bg-ev-subtle active:bg-ev-subtle"
                        >
                            <span className="min-w-0 flex-1">
                                <span className="mb-0.5 flex items-center gap-1.5 text-xs text-ev-muted">
                                    {a.gsPaper && (
                                        <span className="rounded bg-ev-accent/10 px-1.5 py-px font-semibold text-ev-accent">{a.gsPaper}</span>
                                    )}
                                    <span className="truncate">{[a.domain, when(a.createdAt)].filter(Boolean).join(" · ")}</span>
                                </span>
                                <span className="line-clamp-2 text-sm leading-snug text-ev-text">
                                    {a.questionNumber ? `Q${a.questionNumber} · ` : ""}
                                    {a.question || "Question not read yet"}
                                </span>
                            </span>
                            {running ? (
                                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-ev-accent">
                                    <Clock className="h-3.5 w-3.5 animate-pulse" /> Checking
                                </span>
                            ) : score ? (
                                <span className="shrink-0 rounded-full bg-ev-subtle px-2.5 py-1 text-sm font-semibold tabular-nums text-ev-text">
                                    {score}
                                </span>
                            ) : null}
                        </Link>
                    );
                })}
            </div>

            <Link
                href="/answers"
                className="flex items-center justify-center gap-1.5 border-t border-ev-border px-4 py-3 text-sm font-semibold text-ev-accent transition-colors hover:bg-ev-accent/5"
            >
                See all your answers <ArrowRight className="h-4 w-4" />
            </Link>
        </section>
    );
}
