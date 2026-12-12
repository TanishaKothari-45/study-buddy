import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { evaluationStage, gsPaper, marksValue } from "./schema";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { isAdmin } from "./admin";
import { saveAnalysis } from "./analysis";
import { BANK_BY_ID } from "./questionBank/questions";

const MAX_FILES = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB, same limit the upload box shows
const ALLOWED_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];

async function requireUser(ctx: QueryCtx | MutationCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError("Please sign in to evaluate answers.");
  return userId;
}

/** A short-lived URL the browser uploads one answer file to. */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/** Start evaluating uploaded answer files. Returns the evaluation id to watch. */
export const create = mutation({
  args: {
    question: v.optional(v.string()),
    /** Picked from the past-year question bank; the question text must match it. */
    bankQuestionId: v.optional(v.string()),
    gsPaper: gsPaper,
    marks: marksValue,
    files: v.array(
      v.object({
        storageId: v.id("_storage"),
        name: v.string(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);

    if (args.files.length === 0) throw new ConvexError("Please upload at least one file.");
    if (args.files.length > MAX_FILES) {
      throw new ConvexError(`Upload at most ${MAX_FILES} files at a time.`);
    }

    // One evaluation at a time per user, like the old Redis user lock.
    const running = await ctx.db
      .query("evaluations")
      .withIndex("by_user_status", (q) => q.eq("userId", userId).eq("status", "processing"))
      .first();
    const queued = await ctx.db
      .query("evaluations")
      .withIndex("by_user_status", (q) => q.eq("userId", userId).eq("status", "queued"))
      .first();
    if (running || queued) {
      throw new ConvexError("An evaluation is already running. Wait for it to finish or cancel it.");
    }

    const files = [];
    for (const f of args.files) {
      const meta = await ctx.db.system.get(f.storageId);
      if (meta === null) throw new ConvexError(`Upload of ${f.name} didn't finish. Try again.`);
      const contentType = meta.contentType ?? "";
      if (!ALLOWED_TYPES.includes(contentType)) {
        throw new ConvexError(`${f.name} isn't a PDF, PNG, JPG or WebP file.`);
      }
      if (meta.size > MAX_FILE_BYTES) throw new ConvexError(`${f.name} is larger than 10 MB.`);
      files.push({ storageId: f.storageId, name: f.name, contentType, size: meta.size });
    }

    const question = args.question?.trim();
    // Only keep the bank link if the student didn't rewrite the question.
    const bankQ = args.bankQuestionId ? BANK_BY_ID.get(args.bankQuestionId) : undefined;
    const bankQuestionId = bankQ && question === bankQ.text ? bankQ.id : undefined;
    const evaluationId = await ctx.db.insert("evaluations", {
      userId,
      mode: "single",
      status: "queued",
      stage: "uploading",
      providedQuestion: question ? question : undefined,
      bankQuestionId,
      gsPaper: args.gsPaper,
      marks: args.marks,
      files,
      createdAt: Date.now(),
    });

    await ctx.scheduler.runAfter(0, internal.evaluationRunner.run, { evaluationId });
    return evaluationId;
  },
});

/** Live view of one evaluation. The page re-renders as the status changes. */
export const get = query({
  args: { evaluationId: v.id("evaluations") },
  handler: async (ctx, { evaluationId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const evaluation = await ctx.db.get(evaluationId);
    if (evaluation === null || evaluation.userId !== userId) return null;
    const files = await Promise.all(
      evaluation.files.map(async (f) => ({
        name: f.name,
        contentType: f.contentType,
        size: f.size,
        url: await ctx.storage.getUrl(f.storageId),
      })),
    );
    // Claude's review is an internal quality check: only admins get it.
    const admin = await isAdmin(ctx, userId);
    return {
      _id: evaluation._id,
      status: evaluation.status,
      stage: evaluation.stage ?? null,
      providedQuestion: evaluation.providedQuestion ?? null,
      gsPaper: evaluation.gsPaper ?? null,
      result: evaluation.result ?? null,
      lineBoxes: evaluation.lineBoxes ?? null,
      lineBoxStatus: evaluation.lineBoxStatus ?? null,
      error: evaluation.error ?? null,
      createdAt: evaluation.createdAt,
      startedAt: evaluation.startedAt ?? null,
      completedAt: evaluation.completedAt ?? null,
      evaluatorModel: evaluation.evaluatorModel ?? null,
      judgeStatus: admin ? (evaluation.judgeStatus ?? null) : null,
      judgeModel: admin ? (evaluation.judgeModel ?? null) : null,
      judge: admin ? (evaluation.judge ?? null) : null,
      judgeError: admin ? (evaluation.judgeError ?? null) : null,
      // What the research step found and searched: an internal view, admins only.
      research: admin ? (evaluation.research ?? null) : null,
      batchId: evaluation.batchId ?? null,
      questionNumber: evaluation.questionNumber ?? null,
      files,
    };
  },
});

/** The signed-in user's 5 latest answers for the Recent list on the evaluate page. "See all" opens My answers. */
export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const rows = await ctx.db
      .query("evaluations")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .filter((q) => q.and(q.neq(q.field("status"), "failed"), q.neq(q.field("status"), "cancelled")))
      .take(5);
    return rows.map((e) => ({
      _id: e._id,
      status: e.status,
      question: (e.result as { question?: string } | undefined)?.question ?? e.providedQuestion ?? null,
      gsPaper: e.analysis?.gsPaper ?? e.gsPaper ?? null,
      domain: e.analysis?.domainLabel ?? null,
      scoreFrom: e.analysis?.scoreFrom ?? null,
      scoreTo: e.analysis?.scoreTo ?? null,
      outOf: e.analysis?.outOf ?? null,
      createdAt: e.createdAt,
      batchId: e.batchId ?? null,
      questionNumber: e.questionNumber ?? null,
    }));
  },
});

/**
 * "My answers": the signed-in user's saved answers, newest first, a page at a time
 * (the page asks for 10). Optional GS paper filter. Failed and cancelled runs are
 * left out; a running one shows with its status.
 */
export const listMyAnswers = query({
  args: { paginationOpts: paginationOptsValidator, gsPaper: v.optional(gsPaper) },
  handler: async (ctx, { paginationOpts, gsPaper: paper }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return { page: [], isDone: true, continueCursor: "" };
    const base = paper
      ? ctx.db
          .query("evaluations")
          .withIndex("by_user_paper", (q) => q.eq("userId", userId).eq("analysis.gsPaper", paper))
      : ctx.db.query("evaluations").withIndex("by_user", (q) => q.eq("userId", userId));
    const result = await base
      .order("desc")
      .filter((q) => q.and(q.neq(q.field("status"), "failed"), q.neq(q.field("status"), "cancelled")))
      .paginate(paginationOpts);
    return {
      ...result,
      page: result.page.map((e) => {
        const r = e.result as { question?: string; feedback?: { verdict?: { top_line?: string } } } | undefined;
        const a = e.analysis;
        return {
          _id: e._id,
          status: e.status,
          question: r?.question ?? e.providedQuestion ?? null,
          topLine: r?.feedback?.verdict?.top_line ?? null,
          gsPaper: a?.gsPaper ?? e.gsPaper ?? null,
          domain: a?.domainLabel ?? null,
          topic: a?.topicLabel ?? null,
          directive: a?.directive ?? null,
          marks: a?.marks ?? e.marks ?? null,
          scoreFrom: a?.scoreFrom ?? null,
          scoreTo: a?.scoreTo ?? null,
          outOf: a?.outOf ?? null,
          covered: a?.covered ?? null,
          weak: a?.weak ?? null,
          missing: a?.missing ?? null,
          pages: e.files.length,
          createdAt: e.createdAt,
          batchId: e.batchId ?? null,
          questionNumber: e.questionNumber ?? null,
        };
      }),
    };
  },
});

export const cancel = mutation({
  args: { evaluationId: v.id("evaluations") },
  handler: async (ctx, { evaluationId }) => {
    const userId = await requireUser(ctx);
    const evaluation = await ctx.db.get(evaluationId);
    if (evaluation === null || evaluation.userId !== userId) return;
    if (evaluation.status !== "queued" && evaluation.status !== "processing") return;
    // The runner checks for this status before saving and drops its result.
    await ctx.db.patch(evaluationId, {
      status: "cancelled",
      error: "Evaluation cancelled",
      completedAt: Date.now(),
    });
  },
});

// ---- Internal functions used by the runner action ----

export const getForRun = internalQuery({
  args: { evaluationId: v.id("evaluations") },
  handler: async (ctx, { evaluationId }) => ctx.db.get(evaluationId),
});

export const setStage = internalMutation({
  args: { evaluationId: v.id("evaluations"), stage: evaluationStage },
  handler: async (ctx, { evaluationId, stage }) => {
    const evaluation = await ctx.db.get(evaluationId);
    if (evaluation === null) return false;
    if (evaluation.status !== "queued" && evaluation.status !== "processing") return false;
    await ctx.db.patch(evaluationId, {
      status: "processing",
      stage,
      startedAt: evaluation.startedAt ?? Date.now(),
    });
    return true;
  },
});

export const complete = internalMutation({
  args: {
    evaluationId: v.id("evaluations"),
    result: v.any(),
    evaluatorModel: v.string(),
    research: v.optional(v.any()),
  },
  handler: async (ctx, { evaluationId, result, evaluatorModel, research }) => {
    const evaluation = await ctx.db.get(evaluationId);
    if (evaluation === null || evaluation.status !== "processing") return;
    await ctx.db.patch(evaluationId, {
      status: "completed",
      stage: "finalizing",
      result,
      evaluatorModel,
      research,
      judgeStatus: "pending",
      judgeStartedAt: Date.now(),
      completedAt: Date.now(),
    });
    // Save the flat facts (paper, domain, score, one row per ideal line) for history and progress reports.
    await saveAnalysis(ctx, evaluationId);
    // Then tag it with its syllabus domain and topic (one small Claude call).
    await ctx.scheduler.runAfter(0, internal.tagging.run, { evaluationId });
    // Claude reviews Gemini's evaluation in the background.
    await ctx.scheduler.runAfter(0, internal.judge.run, { evaluationId });
    // Find where each flagged line sits on the photo, for the photo strips in the report.
    await ctx.db.patch(evaluationId, { lineBoxStatus: "pending", lineBoxes: undefined, lineBoxNote: undefined });
    await ctx.scheduler.runAfter(0, internal.locateLines.run, { evaluationId });
  },
});

export const setLineBoxes = internalMutation({
  args: {
    evaluationId: v.id("evaluations"),
    lineBoxStatus: v.union(v.literal("completed"), v.literal("skipped"), v.literal("failed")),
    lineBoxes: v.optional(v.array(v.object({ quote: v.string(), page: v.number(), box: v.array(v.number()) }))),
    lineBoxNote: v.optional(v.string()),
  },
  handler: async (ctx, { evaluationId, lineBoxStatus, lineBoxes, lineBoxNote }) => {
    const evaluation = await ctx.db.get(evaluationId);
    if (evaluation === null || evaluation.status !== "completed") return;
    await ctx.db.patch(evaluationId, { lineBoxStatus, lineBoxes, lineBoxNote });
  },
});

const judgeStatus = v.union(
  v.literal("pending"),
  v.literal("running"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("skipped"),
);

export const setJudge = internalMutation({
  args: {
    evaluationId: v.id("evaluations"),
    judgeStatus,
    judgeModel: v.optional(v.string()),
    judge: v.optional(v.any()),
    judgeError: v.optional(v.string()),
    judgeUsage: v.optional(v.object({ inputTokens: v.number(), outputTokens: v.number() })),
  },
  handler: async (ctx, { evaluationId, ...patch }) => {
    const evaluation = await ctx.db.get(evaluationId);
    if (evaluation === null) return;
    await ctx.db.patch(evaluationId, patch);
  },
});

/** Run Claude's review again, e.g. after changing the judge prompt or adding the key. */
export const rerunJudge = mutation({
  args: { evaluationId: v.id("evaluations") },
  handler: async (ctx, { evaluationId }) => {
    const userId = await requireUser(ctx);
    const evaluation = await ctx.db.get(evaluationId);
    if (evaluation === null || evaluation.userId !== userId || evaluation.status !== "completed") return;
    if (!(await isAdmin(ctx, userId))) throw new ConvexError("Only admins can run Claude's review.");
    if (evaluation.judgeStatus === "running" || evaluation.judgeStatus === "pending") return;
    await ctx.db.patch(evaluationId, { judgeStatus: "pending", judgeError: undefined, judgeStartedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.judge.run, { evaluationId });
  },
});

export const fail = internalMutation({
  args: { evaluationId: v.id("evaluations"), error: v.string() },
  handler: async (ctx, { evaluationId, error }) => {
    const evaluation = await ctx.db.get(evaluationId);
    if (evaluation === null || evaluation.status === "cancelled") return;
    await ctx.db.patch(evaluationId, { status: "failed", error, completedAt: Date.now() });
  },
});
