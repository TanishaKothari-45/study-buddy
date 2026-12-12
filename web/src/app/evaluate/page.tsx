"use client";

import { Suspense, useCallback, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { AlertCircle, ArrowLeft, CheckCircle2, Clock, History, Loader2, Plus, Sparkles, XCircle } from "lucide-react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { AnswerDropzone } from "@/components/evaluate/AnswerDropzone";
import { BatchView } from "@/components/evaluate/BatchView";
import { EvaluationProgress, type EvaluationStage } from "@/components/evaluate/EvaluationProgress";
import { EvaluationReport } from "@/components/evaluate/EvaluationReport";
import { PhotoStripProvider } from "@/components/evaluate/PhotoStrip";
import { JudgeReview } from "@/components/evaluate/JudgeReview";
import { ResearchPanel } from "@/components/evaluate/ResearchPanel";
import { ReportReadyNotice } from "@/components/evaluate/ReportReadyNotice";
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
    const batchId = (searchParams.get("batch") as Id<"batches"> | null) ?? null;
    const [mode, setMode] = useState<"single" | "batch">("single");
    const [gsPaper, setGsPaper] = useState<"GS1" | "GS2" | "GS3" | "GS4" | null>(null);
    const [marks, setMarks] = useState<10 | 15 | null>(null);

    const [files, setFiles] = useState<File[]>([]);
    const [question, setQuestion] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [uploading, setUploading] = useState(false);

    const generateUploadUrl = useMutation(api.evaluations.generateUploadUrl);
    const createEvaluation = useMutation(api.evaluations.create);
    const createBatch = useMutation(api.batches.create);
    const cancelEvaluation = useMutation(api.evaluations.cancel);
    const rerunJudge = useMutation(api.evaluations.rerunJudge);
    const evaluation = useQuery(api.evaluations.get, evaluationId ? { evaluationId } : "skip");
    const history = useQuery(api.evaluations.listMine);

    const setEvaluationId = useCallback(
        (id: string | null) => router.replace(id ? `${pathname}?id=${id}` : pathname, { scroll: false }),
        [router, pathname],
    );

    const openBatch = useCallback(
        (id: string) => router.replace(`${pathname}?batch=${id}`, { scroll: false }),
        [router, pathname],
    );

    const running = uploading || evaluation?.status === "queued" || evaluation?.status === "processing";

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (files.length === 0) {
            setError("Add at least one page of your answer.");
            return;
        }
        if (!gsPaper || !marks) {
            setError("Pick the GS paper and the marks first.");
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
            if (mode === "batch") {
                openBatch(await createBatch({ files: uploaded, gsPaper: gsPaper!, defaultMarks: marks! }));
            } else {
                const id = await createEvaluation({
                    question: question.trim() || undefined,
                    gsPaper: gsPaper!,
                    marks: marks!,
                    files: uploaded,
                });
                setEvaluationId(id);
            }
        } catch (err) {
            setError(errorMessage(err));
        } finally {
            setUploading(false);
        }
    };

    const startNew = () => {
        setFiles([]);
        setQuestion("");
        setGsPaper(null);
        setMarks(null);
        setError(null);
        setEvaluationId(null);
    };

    const verdictScore = (evaluation?.result as { feedback?: { verdict?: { score?: { from?: unknown; to?: unknown; out_of?: unknown } } } } | undefined)
        ?.feedback?.verdict?.score;
    const scoreText =
        verdictScore && typeof verdictScore.from === "number" && typeof verdictScore.to === "number"
            ? `${verdictScore.from === verdictScore.to ? verdictScore.from : `${verdictScore.from}–${verdictScore.to}`} out of ${verdictScore.out_of ?? marks ?? 10}`
            : null;

    const stage: EvaluationStage = uploading ? "uploading" : ((evaluation?.stage as EvaluationStage | null) ?? "uploading");

    return (
        <div className="mx-auto w-full max-w-6xl px-4 pb-10 pt-6 md:px-8 md:pt-8">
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
                {(evaluationId || batchId) && !running && (
                    <button
                        type="button"
                        onClick={startNew}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-ev-border bg-ev-surface px-3.5 py-2 text-sm font-medium text-ev-text shadow-sm transition-colors hover:border-ev-accent/50 hover:text-ev-accent"
                    >
                        <Plus className="h-4 w-4" /> New evaluation
                    </button>
                )}
            </motion.header>

            {/* Recent evaluations: a compact strip so the feedback below gets the full width */}
            {history && history.length > 0 && !running && (
                <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="mb-6"
                >
                    <div className="mb-2 flex items-center justify-between">
                        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ev-muted">
                            <History className="h-3.5 w-3.5" /> Recent
                        </p>
                        <Link href="/answers" className="text-xs font-semibold text-ev-accent hover:underline">
                            See all
                        </Link>
                    </div>
                    <div className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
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
                                        "flex w-60 shrink-0 snap-start items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors",
                                        active
                                            ? "border-ev-accent/40 bg-ev-accent/10"
                                            : "border-ev-border bg-ev-surface hover:border-ev-accent/30",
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
                                            {h.questionNumber ? `Q${h.questionNumber} · ` : ""}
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

            <div className="space-y-6">
                {/* Top: upload (hidden while an evaluation is open; "New evaluation" brings it back) */}
                <section className={cn((uploading || evaluationId || batchId) && "hidden")}>
                    <motion.form
                        onSubmit={handleSubmit}
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.05 }}
                        className="grid gap-5 rounded-2xl border border-ev-border bg-ev-surface p-5 shadow-sm lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-8 lg:p-6"
                    >
                        <div>
                            <div
                                role="radiogroup"
                                aria-label="How many answers"
                                className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-ev-subtle p-1 text-sm font-medium"
                            >
                                {([
                                    ["single", "One answer"],
                                    ["batch", "Several answers"],
                                ] as const).map(([value, label]) => (
                                    <button
                                        key={value}
                                        type="button"
                                        role="radio"
                                        aria-checked={mode === value}
                                        disabled={running}
                                        onClick={() => {
                                            setMode(value);
                                            setError(null);
                                        }}
                                        className={cn(
                                            "h-10 rounded-lg transition-colors",
                                            mode === value ? "bg-ev-surface text-ev-text shadow-sm" : "text-ev-muted hover:text-ev-text",
                                        )}
                                    >
                                        {label}
                                    </button>
                                ))}
                            </div>
                            <p className="mb-2 text-sm font-semibold text-ev-text">Answer sheet</p>
                            {mode === "batch" && (
                                <p className="mb-2 text-xs text-ev-muted">
                                    Upload every page in order, or one PDF. We&apos;ll find each question and evaluate every answer separately.
                                </p>
                            )}
                            <AnswerDropzone
                                maxFiles={mode === "batch" ? 40 : undefined}
                                maxFileBytes={mode === "batch" ? 25 * 1024 * 1024 : undefined}
                                files={files}
                                onChange={(f) => {
                                    setFiles(f);
                                    setError(null);
                                }}
                                onReject={setError}
                                disabled={running}
                            />
                        </div>

                        <div className="space-y-5">
                        <div>
                            <p className="mb-2 text-sm font-semibold text-ev-text">
                                GS paper<span aria-hidden="true" className="ml-0.5 text-ev-danger">*</span>
                                <span className="sr-only"> (required)</span>
                            </p>
                            <div role="radiogroup" aria-label="GS paper" className="grid grid-cols-4 gap-1.5">
                                {(["GS1", "GS2", "GS3", "GS4"] as const).map((p) => (
                                    <button
                                        key={p}
                                        type="button"
                                        role="radio"
                                        aria-checked={gsPaper === p}
                                        disabled={running}
                                        onClick={() => setGsPaper(p)}
                                        className={cn(
                                            "ev-chip h-10 rounded-lg border text-sm font-medium",
                                            gsPaper === p
                                                ? "border-ev-accent bg-ev-accent/10 text-ev-accent"
                                                : "border-ev-border text-ev-muted hover:text-ev-text",
                                        )}
                                    >
                                        {p}
                                    </button>
                                ))}
                            </div>
                            {mode === "batch" && (
                                <p className="mt-1.5 text-xs text-ev-muted">Applies to every answer on the sheet.</p>
                            )}
                        </div>

                        <div>
                            <div className="mb-2">
                                <p className="text-sm font-semibold text-ev-text">Marks</p>
                                <p className="mt-0.5 text-xs text-ev-muted">Sets the word limit we judge against</p>
                            </div>
                            <div role="radiogroup" aria-label="Marks" className="grid grid-cols-2 gap-1.5">
                                {([10, 15] as const).map((m) => (
                                    <button
                                        key={m}
                                        type="button"
                                        role="radio"
                                        aria-checked={marks === m}
                                        disabled={running}
                                        onClick={() => setMarks(m)}
                                        className={cn(
                                            "ev-chip h-10 rounded-lg border text-sm font-medium",
                                            marks === m
                                                ? "border-ev-accent bg-ev-accent/10 text-ev-accent"
                                                : "border-ev-border text-ev-muted hover:text-ev-text",
                                        )}
                                    >
                                        {m} marks · {m === 10 ? 150 : 250} words
                                    </button>
                                ))}
                            </div>
                            {mode === "batch" && (
                                <p className="mt-1.5 text-xs text-ev-muted">Used for questions where we can&apos;t read the marks. You can change any question&apos;s marks on the next screen.</p>
                            )}
                        </div>

                        <div className={cn(mode === "batch" && "hidden")}>
                            <label htmlFor="question" className="mb-2 block text-sm font-semibold text-ev-text">
                                Question <span className="font-normal text-ev-muted">(optional)</span>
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
                            disabled={running || files.length === 0 || !gsPaper || !marks}
                            whileTap={{ scale: 0.97 }}
                            data-ready={!running && files.length > 0 && !!gsPaper && !!marks}
                            className="ev-cta flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ev-accent text-sm font-semibold text-white shadow-sm transition-colors hover:bg-ev-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            <AnimatePresence mode="wait" initial={false}>
                                {running ? (
                                    <motion.span
                                        key="running"
                                        initial={{ opacity: 0, y: 10 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        exit={{ opacity: 0, y: -10 }}
                                        transition={{ duration: 0.18 }}
                                        className="flex items-center gap-2"
                                    >
                                        <Loader2 className="h-4 w-4 animate-spin" /> Evaluating…
                                    </motion.span>
                                ) : (
                                    <motion.span
                                        key="idle"
                                        initial={{ opacity: 0, y: 10 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        exit={{ opacity: 0, y: -10 }}
                                        transition={{ duration: 0.18 }}
                                    >
                                        {files.length > 0 && (!gsPaper || !marks)
                                            ? "Pick the GS paper and marks"
                                            : mode === "batch"
                                              ? "Evaluate all answers"
                                              : "Evaluate answer"}
                                    </motion.span>
                                )}
                            </AnimatePresence>
                        </motion.button>
                        {files.length > 0 && !running && (
                            <p className="mt-2 text-center text-xs text-ev-muted sm:hidden">
                                {files.length} page{files.length > 1 ? "s" : ""} ready · usually takes 1–2 minutes
                            </p>
                        )}
                        </div>
                        </div>
                    </motion.form>

                </section>

                {/* Bottom: progress / report, full width */}
                <main className="min-w-0">
                    {evaluation?.batchId && !running && (
                        <button
                            type="button"
                            onClick={() => openBatch(evaluation.batchId!)}
                            className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ev-accent hover:underline"
                        >
                            <ArrowLeft className="h-4 w-4" /> All answers on this sheet
                        </button>
                    )}
                    <AnimatePresence mode="wait">
                        {batchId && !evaluationId && !uploading ? (
                            <motion.div key={`batch-${batchId}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                                <BatchView batchId={batchId} onOpen={(id) => setEvaluationId(id)} onNew={startNew} />
                            </motion.div>
                        ) : running ? (
                            <EvaluationProgress
                                key="progress"
                                stage={stage}
                                startedAt={evaluation?.createdAt ?? null}
                                fileCount={evaluation?.files.length ?? files.length}
                                gsPaper={evaluation?.gsPaper ?? gsPaper}
                                onCancel={evaluationId ? () => cancelEvaluation({ evaluationId }) : undefined}
                            />
                        ) : evaluation?.status === "completed" && evaluation.result ? (
                            <motion.div key={`report-${evaluation._id}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                                <PhotoStripProvider files={evaluation.files} lineBoxes={evaluation.lineBoxes}>
                                    <EvaluationReport result={evaluation.result} />
                                </PhotoStripProvider>
                                <ResearchPanel research={evaluation.research} />
                                {/* Admin-only: Claude's check of the report, below it so the student's report comes first */}
                                <div className="mt-4">
                                    <JudgeReview
                                        status={evaluation.judgeStatus}
                                        review={evaluation.judge}
                                        error={evaluation.judgeError}
                                        judgeModel={evaluation.judgeModel}
                                        evaluatorModel={evaluation.evaluatorModel}
                                        onRerun={() => rerunJudge({ evaluationId: evaluation._id })}
                                        factCorrections={(evaluation.result as { fact_corrections?: Record<string, unknown>[] }).fact_corrections}
                                    />
                                </div>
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
                        ) : null}
                    </AnimatePresence>
                    <ReportReadyNotice
                        running={running}
                        completed={evaluation?.status === "completed"}
                        scoreText={scoreText}
                        onOpen={() => document.querySelector("main")?.scrollTo({ top: 0, behavior: "smooth" })}
                    />
                </main>
            </div>
        </div>
    );
}

export default function EvaluatePage() {
    // Framer animations follow the phone's "reduce motion" setting.
    return (
        <Suspense fallback={null}>
            <MotionConfig reducedMotion="user">
                <EvaluatePageInner />
            </MotionConfig>
        </Suspense>
    );
}
