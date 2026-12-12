import { v } from "convex/values";
import { internalMutation, internalQuery } from "../_generated/server";

/** Newest shared research for a bank question, if any (the caller checks its age). */
export const latest = internalQuery({
  args: { questionId: v.string() },
  handler: async (ctx, { questionId }) => {
    const row = await ctx.db
      .query("bankResearch")
      .withIndex("by_question", (q) => q.eq("questionId", questionId))
      .order("desc")
      .first();
    return row ? { research: row.research, promptVersion: row.promptVersion, createdAt: row.createdAt } : null;
  },
});

/** Save fresh shared research; older rows for the question are removed. */
export const save = internalMutation({
  args: { questionId: v.string(), research: v.any(), promptVersion: v.string() },
  handler: async (ctx, { questionId, research, promptVersion }) => {
    const old = await ctx.db
      .query("bankResearch")
      .withIndex("by_question", (q) => q.eq("questionId", questionId))
      .collect();
    for (const r of old) await ctx.db.delete(r._id);
    return await ctx.db.insert("bankResearch", { questionId, research, promptVersion, createdAt: Date.now() });
  },
});
