import Link from "next/link";
import { CheckCircle2, CircleAlert, CircleX, Clock } from "lucide-react";

export type AnswerSummary = {
    _id: string;
    status: string;
    question: string | null;
    gsPaper: string | null;
    subject: string | null;
    topic: string | null;
    scoreFrom: number | null;
    scoreTo: number | null;
    outOf: number | null;
    covered: number | null;
    weak: number | null;
    missing: number | null;
    createdAt: number;
    questionNumber: number | null;
};

function dateLabel(ts: number) {
    const d = new Date(ts);
    const days = Math.floor((Date.now() - ts) / 86_400_000);
    if (days === 0) return "Today";
    if (days === 1) return "Yesterday";
    if (days < 7) return `${days} days ago`;
    return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

function scoreText(from: number | null, to: number | null, outOf: number | null) {
    if (from === null || outOf === null) return null;
    const band = to === null || to === from ? `${from}` : `${from}–${to}`;
    return `${band}/${outOf}`;
}

/** One saved answer in "My answers": paper, subject, question, score and line counts. Opens the full report. */
export function AnswerCard({ answer: a }: { answer: AnswerSummary }) {
    const running = a.status === "queued" || a.status === "processing";
    const score = scoreText(a.scoreFrom, a.scoreTo, a.outOf);
    return (
        <Link
            href={`/evaluate?id=${a._id}`}
            className="block rounded-2xl border border-ev-border bg-ev-surface p-4 shadow-sm transition-colors hover:border-ev-accent/40 active:bg-ev-subtle"
        >
            <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                <span className="flex min-w-0 items-center gap-1.5">
                    {a.gsPaper && (
                        <span className="shrink-0 rounded-md bg-ev-accent/10 px-1.5 py-0.5 font-semibold text-ev-accent">
                            {a.gsPaper}
                        </span>
                    )}
                    {a.subject && <span className="truncate font-medium text-ev-text/80">{a.subject}</span>}
                </span>
                <span className="shrink-0 text-ev-muted">{dateLabel(a.createdAt)}</span>
            </div>

            <p className="line-clamp-3 text-[15px] font-medium leading-snug text-ev-text">
                {a.questionNumber ? `Q${a.questionNumber} · ` : ""}
                {a.question || "Question not read yet"}
            </p>
            {a.topic && <p className="mt-1 truncate text-xs text-ev-muted">{a.topic}</p>}

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                {running ? (
                    <span className="inline-flex items-center gap-1 font-medium text-ev-accent">
                        <Clock className="h-3.5 w-3.5 animate-pulse" /> Checking…
                    </span>
                ) : (
                    <>
                        {score && (
                            <span className="rounded-full bg-ev-subtle px-2.5 py-1 text-sm font-semibold text-ev-text">
                                {score}
                            </span>
                        )}
                        {a.covered !== null && (
                            <span className="flex items-center gap-3 text-ev-muted">
                                <span className="inline-flex items-center gap-1">
                                    <CheckCircle2 className="h-3.5 w-3.5 text-ev-success" /> {a.covered} covered
                                </span>
                                <span className="inline-flex items-center gap-1">
                                    <CircleAlert className="h-3.5 w-3.5 text-ev-warning" /> {a.weak} weak
                                </span>
                                <span className="inline-flex items-center gap-1">
                                    <CircleX className="h-3.5 w-3.5 text-ev-danger" /> {a.missing} missing
                                </span>
                            </span>
                        )}
                    </>
                )}
            </div>
        </Link>
    );
}
