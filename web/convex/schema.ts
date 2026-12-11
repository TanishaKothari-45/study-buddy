import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const evaluationStatus = v.union(
  v.literal("queued"),
  v.literal("processing"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("cancelled"),
);

/** Where a running evaluation is, shown as the progress steps in the UI. */
export const evaluationStage = v.union(
  v.literal("uploading"),
  v.literal("reading"),
  v.literal("researching"),
  v.literal("grading"),
  v.literal("finalizing"),
);

export default defineSchema({
  // The app owns the users table. Convex Auth stores only the id that
  // users.createUserPassword returns; the email lives in the username component.
  users: defineTable({
    createdAt: v.number(),
  }),

  evaluations: defineTable({
    userId: v.id("users"),
    mode: v.literal("single"),
    status: evaluationStatus,
    stage: v.optional(evaluationStage),
    /** The question the student typed, if any. Otherwise Gemini reads it from the files. */
    providedQuestion: v.optional(v.string()),
    files: v.array(
      v.object({
        storageId: v.id("_storage"),
        name: v.string(),
        contentType: v.string(),
        size: v.number(),
      }),
    ),
    /** Same shape the FastAPI backend returned, so the result card is unchanged. */
    result: v.optional(v.any()),
    error: v.optional(v.string()),
    /** Which Gemini model wrote the evaluation. */
    evaluatorModel: v.optional(v.string()),
    /** Claude's review of Gemini's evaluation (the "judge"). */
    judgeStatus: v.optional(
      v.union(v.literal("pending"), v.literal("running"), v.literal("completed"), v.literal("failed"), v.literal("skipped")),
    ),
    judgeModel: v.optional(v.string()),
    judge: v.optional(v.any()),
    judgeError: v.optional(v.string()),
    judgeUsage: v.optional(v.object({ inputTokens: v.number(), outputTokens: v.number() })),
    // Current-affairs research done before grading (see convex/research.ts).
    research: v.optional(v.any()),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId", "createdAt"])
    .index("by_user_status", ["userId", "status"]),
});
