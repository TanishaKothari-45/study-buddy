"use client";

import { Suspense, useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { AlertCircle, CheckCircle2, Clock, History, Loader2, Plus, Sparkles, XCircle } from "lucide-react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { AnswerDropzone } from "@/components/evaluate/AnswerDropzone";
import { EvaluationProgress, type EvaluationStage } from "@/components/evaluate/EvaluationProgress";
import { EvaluationReport } from "@/components/evaluate/EvaluationReport";
import { JudgeReview } from "@/components/evaluate/JudgeReview";
import { ResearchPanel } from "@/components/evaluate/ResearchPanel";
import { cn } from "@/lib/utils";

function errorMessage(err: unknown): string {
    if (err instanceof ConvexError) return typeof err.data === "string" ? err.data : "Something went wrong.";
    if (err instanceof Error) return err.message;
    return "Something went wrong.";
}

function timeAgo(ts: number) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return new Date(ts).toLocaleDateString();
}

function EvaluatePageInner() {
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const evaluationId = (searchParams.get("id") as Id<"evaluations"> | null) ?? null;

    const [files, setFiles] = useState<File[]>([]);
    const [question, setQuestion] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [uploading, setUploading] = useState(false);

    const generateUploadUrl = useMutation(api.evaluations.generateUploadUrl);
    const createEvaluation = useMutation(api.evaluations.create);
    const cancelEvaluation = useMutation(api.evaluations.cancel);
    const rerunJudge = useMutation(api.evaluations.rerunJudge);
    const evaluation = useQuery(api.evaluations.get, evaluationId ? { evaluationId } : "skip");
    const history = useQuery(api.evaluations.listMine);

    const setEvaluationId = useCallback(
        (id: string | null) => router.replace(id ? `${pathname}?id=${id}` : pathname, { scroll: false }),
        [router, pathname],
    );

    const running = uploading || evaluation?.status === "queued" || evaluation?.status === "processing";

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (files.length === 0) {
            setError("Add at least one page of your answer.");
            return;
        }
        setError(null);
        setUploading(true);
        // On phones the form hides and the progress card takes its place.
        document.querySelector("main")?.scrollTo({ top: 0, behavior: "smooth" });
        setEvaluationId(null);
        try {
            const uploaded = await Promise.all(
                files.map(async (file) => {
                    const url = await generateUploadUrl();
                    const res = await fetch(url, {
                        method: "POST",
                        headers: { "Content-Type": file.type },
                        body: file,
                    });
                    if (!res.ok) throw new Error(`Couldn't upload ${file.name}. Try again.`);
                    const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
                    return { storageId, name: file.name };
                }),
            );
            const id = await createEvaluation({ question: question.trim() || undefined, files: uploaded });
            setEvaluationId(id);
        } catch (err) {
            setError(errorMessage(err));
        } finally {
            setUploading(false);
        }
    };

    const startNew = () => {
        setFiles([]);
        setQuestion("");
        setError(null);
        setEvaluationId(null);
    };

    const stage: EvaluationStage = uploading ? "uploading" : ((evaluation?.stage as EvaluationStage | null) ?? "uploading");

    return (
        <div className="mx-auto max-w-7xl px-4 pb-10 pt-6 md:px-8 md:pt-8">
            <motion.header
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="mb-6 flex flex-wrap items-end justify-between gap-4 md:mb-8"
            >
                <div>
                    <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ev-accent">
                        <Sparkles className="h-3.5 w-3.5" /> Mains answer review
                    </p>
                    <h1 className="text-2xl font-semibold tracking-tight text-ev-text md:text-3xl">Evaluate your answer</h1>
                    <p className="mt-1 max-w-xl text-sm text-ev-muted">
                        Upload a photo or PDF of your handwritten answer. You&apos;ll get examiner-style feedback on what
                        worked, what&apos;s missing and how to fix it.
                    </p>
                </div>
                {evaluationId && !running && (
                    <button
                        type="button"
                        onClick={startNew}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-ev-border bg-ev-surface px-3.5 py-2 text-sm font-medium text-ev-text shadow-sm transition-colors hover:border-ev-accent/50 hover:text-ev-accent"
                    >
                        <Plus className="h-4 w-4" /> New evaluation
                    </button>
                )}
            </motion.header>

            <div className="grid gap-6 lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start">
                {/* Left: upload + history */}
                <aside className={cn("space-y-6 lg:sticky lg:top-6 lg:block", (uploading || evaluationId) && "hidden")}>
                    <motion.form
                        onSubmit={handleSubmit}
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.05 }}
                        className="space-y-5 rounded-2xl border border-ev-border bg-ev-surface p-5 shadow-sm"
                    >
                        <div>
                            <p className="mb-2 text-sm font-semibold text-ev-text">Answer sheet</p>
                            <AnswerDropzone
                                files={files}
                                onChange={(f) => {
                                    setFiles(f);
                                    setError(null);
                                }}
                                onReject={setError}
                                disabled={running}
                            />
                        </div>

                        <div>
                            <label htmlFor="question" className="mb-2 flex items-baseline justify-between text-sm font-semibold text-ev-text">
                                Question <span className="text-xs font-normal text-ev-muted">Optional</span>
                            </label>
                            <textarea
                                id="question"
                                rows={3}
                                value={question}
                                disabled={running}
                                onChange={(e) => setQuestion(e.target.value)}
                                placeholder="Paste the question, or leave blank and we'll read it from your sheet."
                                className="w-full resize-none rounded-lg border border-ev-border bg-ev-bg px-3 py-2 text-base sm:text-sm text-ev-text placeholder:text-ev-muted/60 transition-shadow focus:border-ev-accent focus:outline-none focus:ring-2 focus:ring-ev-accent/20 disabled:opacity-60"
                            />
                        </div>

                        <AnimatePresence>
                            {error && (
                                <motion.div
                                    initial={{ opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: "auto" }}
                                    exit={{ opacity: 0, height: 0 }}
                                    role="alert"
                                    className="overflow-hidden"
                                >
                                    <div className="flex gap-2 rounded-lg border border-ev-danger/25 bg-ev-danger/10 p-3 text-sm text-ev-danger">
                                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                                        <span>{error}</span>
                                    </div>
                                </motion.div>
                            )}
                        </AnimatePresence>

                        <div className="sticky bottom-0 -mx-5 -mb-5 rounded-b-2xl border-t border-ev-border bg-ev-surface/95 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 backdrop-blur sm:static sm:m-0 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
                        <motion.button
                            type="submit"
                            disabled={running || files.length === 0}
                            whileTap={{ scale: 0.98 }}
                            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ev-accent text-sm font-semibold text-white shadow-sm transition-colors hover:bg-ev-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {running ? (
                                <>
                                    <Loader2 className="h-4 w-4 animate-spin" /> Evaluating…
                                </>
                            ) : (
                                <>Evaluate answer</>
                            )}
                        </motion.button>
                        {files.length > 0 && !running && (
                            <p className="mt-2 text-center text-xs text-ev-muted sm:hidden">
                                {files.length} page{files.length > 1 ? "s" : ""} ready · usually takes 1–2 minutes
                            </p>
                        )}
                        </div>
                    </motion.form>

                    {history && history.length > 0 && (
                        <motion.div
                            initial={{ opacity: 0, y: 12 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.1 }}
                            className="rounded-2xl border border-ev-border bg-ev-surface p-2 shadow-sm"
                        >
                            <p className="flex items-center gap-1.5 px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-ev-muted">
                                <History className="h-3.5 w-3.5" /> Recent
                            </p>
                            <div className="max-h-72 overflow-y-auto">
                                {history.map((h) => {
                                    const active = h._id === evaluationId;
                                    const Icon =
                                        h.status === "completed" ? CheckCircle2 : h.status === "failed" || h.status === "cancelled" ? XCircle : Clock;
                                    return (
                                        <button
                                            key={h._id}
                                            type="button"
                                            onClick={() => setEvaluationId(h._id)}
                                            className={cn(
                                                "flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left transition-colors",
                                                active ? "bg-ev-accent/10" : "hover:bg-ev-subtle",
                                            )}
                                        >
                                            <Icon
                                                className={cn(
                                                    "mt-0.5 h-4 w-4 shrink-0",
                                                    h.status === "completed" && "text-ev-success",
                                                    (h.status === "failed" || h.status === "cancelled") && "text-ev-muted/60",
                                                    (h.status === "queued" || h.status === "processing") && "animate-pulse text-ev-accent",
                                                )}
                                            />
                                            <span className="min-w-0">
                                                <span className={cn("line-clamp-2 text-sm", active ? "font-medium text-ev-text" : "text-ev-text/90")}>
                                                    {h.question || "Untitled answer"}
                                                </span>
                                                <span className="text-xs text-ev-muted">{timeAgo(h.createdAt)}</span>
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        </motion.div>
                    )}
                </aside>

                {/* Right: progress / report / empty */}
                <main className="min-w-0">
                    <AnimatePresence mode="wait">
                        {running ? (
                            <EvaluationProgress
                                key="progress"
                                stage={stage}
                                startedAt={evaluation?.createdAt ?? null}
                                fileCount={evaluation?.files.length ?? files.length}
                                onCancel={evaluationId ? () => cancelEvaluation({ evaluationId }) : undefined}
                            />
                        ) : evaluation?.status === "completed" && evaluation.result ? (
                            <motion.div key={`report-${evaluation._id}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                                <JudgeReview
                                    status={evaluation.judgeStatus}
                                    review={evaluation.judge}
                                    error={evaluation.judgeError}
                                    judgeModel={evaluation.judgeModel}
                                    evaluatorModel={evaluation.evaluatorModel}
                                    onRerun={() => rerunJudge({ evaluationId: evaluation._id })}
                                />
                                <EvaluationReport result={evaluation.result} />
                                <ResearchPanel research={evaluation.research} />
                            </motion.div>
                        ) : evaluation && (evaluation.status === "failed" || evaluation.status === "cancelled") ? (
                            <motion.div
                                key="failed"
                                initial={{ opacity: 0, y: 12 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0 }}
                                className="rounded-2xl border border-ev-border bg-ev-surface p-8 text-center shadow-sm"
                            >
                                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-ev-danger/10">
                                    <XCircle className="h-6 w-6 text-ev-danger" />
                                </div>
                                <p className="text-base font-semibold text-ev-text">
                                    {evaluation.status === "cancelled" ? "Evaluation cancelled" : "This evaluation didn't finish"}
                                </p>
                                {evaluation.status === "failed" && evaluation.error && (
                                    <p className="mx-auto mt-2 max-w-md text-sm text-ev-muted">{evaluation.error}</p>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setEvaluationId(null)}
                                    className="mt-5 rounded-lg bg-ev-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-ev-accent-hover"
                                >
                                    Try again
                                </button>
                            </motion.div>
                        ) : evaluationId && evaluation === undefined ? (
                            <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4">
                                <div className="ev-shimmer h-40 rounded-2xl" />
                                <div className="ev-shimmer h-24 rounded-2xl" />
                                <div className="ev-shimmer h-24 rounded-2xl" />
                            </motion.div>
                        ) : (
                            <motion.div
                                key="empty"
                                initial={{ opacity: 0, y: 12 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0 }}
                                className="hidden min-h-[420px] flex-col lg:flex items-center justify-center rounded-2xl border border-dashed border-ev-border bg-ev-subtle/50 p-10 text-center"
                            >
                                <motion.div
                                    animate={{ y: [0, -6, 0] }}
                                    transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
                                    className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-ev-surface shadow-sm ring-1 ring-ev-border"
                                >
                                    <Sparkles className="h-6 w-6 text-ev-accent" />
                                </motion.div>
                                <p className="text-base font-semibold text-ev-text">Your feedback will appear here</p>
                                <p className="mt-2 max-w-sm text-sm text-ev-muted">
                                    You&apos;ll see the examiner&apos;s verdict, your strengths and gaps, margin comments, and what a
                                    top answer would have covered.
                                </p>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </main>
            </div>
        </div>
    );
}

export default function EvaluatePage() {
    return (
        <Suspense fallback={null}>
            <EvaluatePageInner />
        </Suspense>
    );
}
