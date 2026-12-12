import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import type { Id } from "./_generated/dataModel";
import { gsPaper, marksValue } from "./schema";
import { isAdmin } from "./admin";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { saveAnalysis } from "./analysis";

const MAX_IMAGES = 40;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
/** Gap between starting each answer, to stay under Gemini's rate limits. */
const STAGGER_MS = 20_000;

async function requireUser(ctx: QueryCtx | MutationCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError("Please sign in to evaluate answers.");
  return userId;
}

/** Start a multi-answer evaluation: either one PDF, or photos of every page in order. */
export const create = mutation({
  args: {
    files: v.array(v.object({ storageId: v.id("_storage"), name: v.string() })),
    gsPaper: gsPaper,
    defaultMarks: marksValue,
  },
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    if (args.files.length === 0) throw new ConvexError("Please upload your answer sheet.");

    const files = [];
    for (const f of args.files) {
      const meta = await ctx.db.system.get(f.storageId);
      if (meta === null) throw new ConvexError(`Upload of ${f.name} didn't finish. Try again.`);
      const contentType = meta.contentType ?? "";
      if (contentType !== "application/pdf" && !IMAGE_TYPES.includes(contentType)) {
        throw new ConvexError(`${f.name} isn't a PDF, PNG, JPG or WebP file.`);
      }
      if (meta.size > MAX_FILE_BYTES) throw new ConvexError(`${f.name} is larger than 25 MB.`);
      files.push({ storageId: f.storageId, name: f.name, contentType, size: meta.size });
    }
    const pdfs = files.filter((f) => f.contentType === "application/pdf");
    if (pdfs.length > 1 || (pdfs.length === 1 && files.length > 1)) {
      throw new ConvexError("For several answers, upload either one PDF or photos of every page, not both.");
    }
    if (pdfs.length === 0 && files.length > MAX_IMAGES) {
      throw new ConvexError(`Upload at most ${MAX_IMAGES} pages at a time.`);
    }

    const active = await ctx.db
      .query("batches")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .first();
    if (active?.status === "detecting") {
      throw new ConvexError("We're still reading your last sheet. Wait a moment and try again.");
    }

    const batchId = await ctx.db.insert("batches", { userId, status: "detecting", files, gsPaper: args.gsPaper, defaultMarks: args.defaultMarks, createdAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.batchRunner.detect, { batchId });
    return batchId;
  },
});

/** Live view of a batch with each answer's status. */
export const get = query({
  args: { batchId: v.id("batches") },
  handler: async (ctx, { batchId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const batch = await ctx.db.get(batchId);
    if (batch === null || batch.userId !== userId) return null;
    const admin = await isAdmin(ctx, userId);
    const answers = await Promise.all(
      (batch.answers ?? []).map(async (a) => {
        const e = a.evaluationId ? await ctx.db.get(a.evaluationId) : null;
        return {
          questionNumber: a.questionNumber,
          question: a.question,
          marks: a.marks ?? batch.defaultMarks ?? null,
          pages: a.startPage === a.endPage ? `${a.startPage}` : `${a.startPage}–${a.endPage}`,
          evaluationId: a.evaluationId ?? null,
          status: e?.status ?? "queued",
          stage: e?.stage ?? null,
          judgeTrust: !admin ? null : (e?.judge as { trust_score?: number } | undefined)?.trust_score ?? null,
        };
      }),
    );
    return {
      _id: batch._id,
      status: batch.status,
      error: batch.error ?? null,
      pageCount: batch.files.length,
      createdAt: batch.createdAt,
      answers,
    };
  },
});

/** Stop every answer in the batch that hasn't finished. */
export const cancel = mutation({
  args: { batchId: v.id("batches") },
  handler: async (ctx, { batchId }) => {
    const userId = await requireUser(ctx);
    const batch = await ctx.db.get(batchId);
    if (batch === null || batch.userId !== userId) return;
    for (const a of batch.answers ?? []) {
      if (!a.evaluationId) continue;
      const e = await ctx.db.get(a.evaluationId);
      if (e && (e.status === "queued" || e.status === "processing")) {
        await ctx.db.patch(e._id, { status: "cancelled", error: "Evaluation cancelled", completedAt: Date.now() });
      }
    }
    if (batch.status === "detecting") await ctx.db.patch(batchId, { status: "cancelled" });
  },
});

/**
 * Change one answer's marks. If it was already evaluated, it is evaluated again
 * with the new marks. Not allowed while that answer is being evaluated.
 */
export const setAnswerMarks = mutation({
  args: { batchId: v.id("batches"), questionNumber: v.number(), marks: marksValue },
  handler: async (ctx, { batchId, questionNumber, marks }) => {
    const userId = await requireUser(ctx);
    const batch = await ctx.db.get(batchId);
    if (batch === null || batch.userId !== userId) throw new ConvexError("Sheet not found.");
    const answers = batch.answers ?? [];
    const idx = answers.findIndex((a) => a.questionNumber === questionNumber);
    if (idx === -1) throw new ConvexError("Answer not found.");
    const answer = answers[idx];
    if (answer.marks === marks) return;

    const e = answer.evaluationId ? await ctx.db.get(answer.evaluationId) : null;
    if (e?.status === "processing") {
      throw new ConvexError("This answer is being evaluated right now. Change its marks when it finishes.");
    }
    const next = [...answers];
    next[idx] = { ...answer, marks };
    await ctx.db.patch(batchId, { answers: next });

    if (e === null) return;
    if (e.status === "queued") {
      await ctx.db.patch(e._id, { marks });
      return;
    }
    // Already finished (or failed/cancelled): evaluate again with the new marks.
    await ctx.db.patch(e._id, {
      marks,
      status: "queued",
      stage: "uploading",
      queuedAt: Date.now(),
      result: undefined,
      error: undefined,
      evaluatorModel: undefined,
      judgeStatus: undefined,
      judgeModel: undefined,
      judge: undefined,
      judgeError: undefined,
      judgeUsage: undefined,
      judgeStartedAt: undefined,
      research: undefined,
      startedAt: undefined,
      completedAt: undefined,
    });
    // Drop the old analysis rows; they're rebuilt when the new evaluation finishes.
    await saveAnalysis(ctx, e._id);
    await ctx.scheduler.runAfter(0, internal.evaluationRunner.run, { evaluationId: e._id });
  },
});

// ---- Internal, used by batchRunner ----

export const getForRun = internalQuery({
  args: { batchId: v.id("batches") },
  handler: async (ctx, { batchId }) => ctx.db.get(batchId),
});

export const fail = internalMutation({
  args: { batchId: v.id("batches"), error: v.string() },
  handler: async (ctx, { batchId, error }) => {
    const batch = await ctx.db.get(batchId);
    if (batch === null || batch.status === "cancelled") return;
    await ctx.db.patch(batchId, { status: "failed", error });
  },
});

/** Turn each detected answer into its own evaluation and start them, staggered. */
export const startAnswers = internalMutation({
  args: {
    batchId: v.id("batches"),
    answers: v.array(
      v.object({
        questionNumber: v.number(),
        question: v.string(),
        marks: v.optional(v.number()),
        startPage: v.number(),
        endPage: v.number(),
        files: v.array(
          v.object({ storageId: v.id("_storage"), name: v.string(), contentType: v.string(), size: v.number() }),
        ),
      }),
    ),
  },
  handler: async (ctx, { batchId, answers }) => {
    const batch = await ctx.db.get(batchId);
    if (batch === null || batch.status !== "detecting") return;
    const saved = [];
    for (const [i, a] of answers.entries()) {
      // Marks read from the sheet win; otherwise the sheet default the student picked.
      const marks: 10 | 15 | undefined = a.marks === 10 || a.marks === 15 ? a.marks : batch.defaultMarks;
      const evaluationId = await ctx.db.insert("evaluations", {
        userId: batch.userId,
        mode: "single",
        batchId,
        questionNumber: a.questionNumber,
        gsPaper: batch.gsPaper,
        marks,
        status: "queued",
        stage: "uploading",
        providedQuestion: a.question || undefined,
        files: a.files,
        createdAt: Date.now() + i, // keeps the batch's answers in order in history
      });
      await ctx.scheduler.runAfter(i * STAGGER_MS, internal.evaluationRunner.run, { evaluationId });
      saved.push({
        questionNumber: a.questionNumber,
        question: a.question,
        marks,
        startPage: a.startPage,
        endPage: a.endPage,
        evaluationId,
      });
    }
    await ctx.db.patch(batchId, { status: "evaluating", answers: saved });
  },
});
