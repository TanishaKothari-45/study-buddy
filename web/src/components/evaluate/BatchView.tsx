"use client";

import { motion } from "framer-motion";
import { useState } from "react";
import { ConvexError } from "convex/values";
import { useMutation, useQuery } from "convex/react";
import { CheckCircle2, ChevronRight, Clock, Loader2, ScanSearch, XCircle } from "lucide-react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { cn } from "@/lib/utils";

const STAGE_LABEL: Record<string, string> = {
    uploading: "Waiting",
    reading: "Reading",
    researching: "Checking current affairs",
    grading: "Grading",
    finalizing: "Writing feedback",
};

export function BatchView({
    batchId,
    onOpen,
    onNew,
}: {
    batchId: Id<"batches">;
    onOpen: (evaluationId: Id<"evaluations">) => void;
    onNew: () => void;
}) {
    const batch = useQuery(api.batches.get, { batchId });
    const cancel = useMutation(api.batches.cancel);
    const setAnswerMarks = useMutation(api.batches.setAnswerMarks);
    const [marksError, setMarksError] = useState<string | null>(null);
    const changeMarks = async (questionNumber: number, marks: 10 | 15) => {
        setMarksError(null);
        try {
            await setAnswerMarks({ batchId, questionNumber, marks });
        } catch (err) {
            setMarksError(err instanceof ConvexError ? String(err.data) : "Couldn't change the marks. Try again.");
        }
    };

    if (batch === undefined) {
        return (
            <div className="space-y-3">
                <div className="ev-shimmer h-20 rounded-2xl" />
                <div className="ev-shimmer h-16 rounded-2xl" />
                <div className="ev-shimmer h-16 rounded-2xl" />
            </div>
        );
    }
    if (batch === null) return null;

    if (batch.status === "detecting") {
        return (
            <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="rounded-2xl border border-ev-border bg-ev-surface p-6 text-center shadow-sm sm:p-10"
            >
                <div className="relative mx-auto mb-4 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-ev-accent/10">
                    <ScanSearch className="h-7 w-7 text-ev-accent" />
                    <div className="ev-scan absolute inset-x-0 h-6 bg-gradient-to-b from-transparent via-ev-accent/25 to-transparent" />
                </div>
                <p className="text-base font-semibold text-ev-text">Finding each answer on your sheet</p>
                <p className="mx-auto mt-1 max-w-md text-sm text-ev-muted">
                    Reading {batch.pageCount} page{batch.pageCount === 1 ? "" : "s"} to split them by question. This takes about a minute.
                </p>
                <button
                    type="button"
                    onClick={() => cancel({ batchId })}
                    className="mt-5 text-sm font-medium text-ev-muted hover:text-ev-danger"
                >
                    Cancel
                </button>
            </motion.div>
        );
    }

    if (batch.status === "failed" || (batch.status === "cancelled" && batch.answers.length === 0)) {
        return (
            <div className="rounded-2xl border border-ev-border bg-ev-surface p-8 text-center shadow-sm">
                <XCircle className="mx-auto mb-3 h-8 w-8 text-ev-danger" />
                <p className="text-base font-semibold text-ev-text">
                    {batch.status === "cancelled" ? "Cancelled" : "We couldn't split this sheet"}
                </p>
                {batch.error && <p className="mx-auto mt-2 max-w-md text-sm text-ev-muted">{batch.error}</p>}
                <button
                    type="button"
                    onClick={onNew}
                    className="mt-5 rounded-lg bg-ev-accent px-4 py-2 text-sm font-semibold text-white hover:bg-ev-accent-hover"
                >
                    Try again
                </button>
            </div>
        );
    }

    const done = batch.answers.filter((a) => a.status === "completed").length;
    const active = batch.answers.some((a) => a.status === "queued" || a.status === "processing");

    return (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <p className="text-lg font-semibold text-ev-text">
                        {batch.answers.length} answer{batch.answers.length === 1 ? "" : "s"} found
                    </p>
                    <p className="text-sm text-ev-muted">
                        {done} of {batch.answers.length} evaluated
                        {active && " · each one starts a few seconds after the last"}
                    </p>
                </div>
                {active && (
                    <button
                        type="button"
                        onClick={() => cancel({ batchId })}
                        className="text-sm font-medium text-ev-muted hover:text-ev-danger"
                    >
                        Cancel remaining
                    </button>
                )}
            </div>

            <div className="h-1.5 overflow-hidden rounded-full bg-ev-subtle">
                <motion.div
                    className="h-full rounded-full bg-ev-accent"
                    animate={{ width: `${batch.answers.length ? (done / batch.answers.length) * 100 : 0}%` }}
                    transition={{ duration: 0.5 }}
                />
            </div>

            {marksError && <p role="alert" className="text-sm text-ev-danger">{marksError}</p>}
            <div role="list" className="space-y-2">
                {batch.answers.map((a, i) => {
                    const finished = a.status === "completed";
                    const failed = a.status === "failed" || a.status === "cancelled";
                    const Icon = finished ? CheckCircle2 : failed ? XCircle : a.status === "processing" ? Loader2 : Clock;
                    return (
                        <motion.div
                            role="listitem"
                            key={a.evaluationId ?? i}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: i * 0.04 }}
                            className="flex w-full items-center gap-2 rounded-xl border border-ev-border bg-ev-surface p-3 shadow-sm transition-colors hover:border-ev-accent/40 sm:p-4"
                        >
                        <button
                            type="button"
                            disabled={!a.evaluationId}
                            onClick={() => a.evaluationId && onOpen(a.evaluationId)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ev-subtle text-sm font-semibold text-ev-text">
                                Q{a.questionNumber}
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="line-clamp-2 text-sm text-ev-text">{a.question || "Question not visible on the sheet"}</p>
                                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ev-muted">
                                    <span>Page {a.pages}</span>
                                    <span
                                        className={cn(
                                            "inline-flex items-center gap-1",
                                            finished && "text-ev-success",
                                            failed && "text-ev-danger",
                                        )}
                                    >
                                        ·{" "}
                                        <Icon className={cn("h-3.5 w-3.5", a.status === "processing" && "animate-spin text-ev-accent")} />
                                        {finished
                                            ? "Ready"
                                            : failed
                                              ? a.status === "cancelled"
                                                  ? "Cancelled"
                                                  : "Failed"
                                              : a.status === "processing"
                                                ? STAGE_LABEL[a.stage ?? ""] ?? "Working"
                                                : "Waiting"}
                                    </span>
                                    {a.judgeTrust !== null && <span>· Claude trust {a.judgeTrust}/10</span>}
                                </p>
                            </div>
                        </button>
                        <select
                            aria-label={`Marks for question ${a.questionNumber}`}
                            value={a.marks ?? ""}
                            disabled={a.status === "processing"}
                            title={a.status === "processing" ? "Being evaluated now; change it when it finishes" : "Changing marks re-evaluates a finished answer"}
                            onChange={(e) => changeMarks(a.questionNumber, Number(e.target.value) as 10 | 15)}
                            className="h-9 shrink-0 rounded-lg border border-ev-border bg-ev-bg px-2 text-xs text-ev-text disabled:opacity-50"
                        >
                            {a.marks === null && <option value="">Marks?</option>}
                            <option value={10}>10 marks</option>
                            <option value={15}>15 marks</option>
                        </select>
                        <button
                            type="button"
                            aria-label={`Open question ${a.questionNumber}`}
                            disabled={!a.evaluationId}
                            onClick={() => a.evaluationId && onOpen(a.evaluationId)}
                            className="shrink-0 p-1"
                        >
                            <ChevronRight className="h-4 w-4 text-ev-muted" />
                        </button>
                        </motion.div>
                    );
                })}
            </div>
        </motion.div>
    );
}
