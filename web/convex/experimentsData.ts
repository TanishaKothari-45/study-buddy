import { v } from "convex/values";
import { internalQuery } from "./_generated/server";

/**
 * Inputs for the research-plan comparison (convex/experiments.ts): the most
 * recent completed evaluations whose research saved the student's points.
 */
export const recentForPlanTest = internalQuery({
  args: { count: v.number() },
  handler: async (ctx, { count }) => {
    const out = [];
    for await (const e of ctx.db.query("evaluations").order("desc")) {
      if (out.length >= count) break;
      if (e.status !== "completed") continue;
      const research = e.research as
        | { answer_points?: string[]; marks?: number | null; plan?: unknown; usage?: unknown; model?: string }
        | undefined;
      const question = ((e.result as { question?: string } | undefined)?.question ?? e.providedQuestion ?? "").trim();
      if (!question || !research?.answer_points?.length) continue;
      out.push({
        evaluationId: e._id,
        question,
        marks: e.marks ?? research.marks ?? null,
        gsPaper: e.gsPaper ?? null,
        answerPoints: research.answer_points,
        storedPlan: research.plan ?? null,
        storedModel: research.model ?? null,
        storedResearch: e.research ?? null,
      });
    }
    return out;
  },
});

/** Free to run (no model calls): the saved plan's angles and queries, and the searches Sonnet actually ran, for recent evaluations. */
export const showPlans = internalQuery({
  args: { count: v.number(), skip: v.optional(v.number()) },
  handler: async (ctx, { count, skip }) => {
    const out = [];
    let skipped = 0;
    for await (const e of ctx.db.query("evaluations").order("desc")) {
      if (out.length >= count) break;
      if (e.status !== "completed") continue;
      const r = e.research as
        | { answer_points?: string[]; queries_run?: string[]; plan?: { angles?: { job?: string; angle?: string; dimension?: string; queries?: string[] }[] } }
        | undefined;
      const question = ((e.result as { question?: string } | undefined)?.question ?? e.providedQuestion ?? "").trim();
      if (!question || !r?.answer_points?.length) continue;
      if (skipped < (skip ?? 0)) {
        skipped++;
        continue;
      }
      out.push({
        question: question.slice(0, 120),
        plannedAngles: (r.plan?.angles ?? []).map((a) => `${a.job ?? "?"} · ${a.dimension ?? a.angle ?? "?"} → ${(a.queries ?? []).join(" | ")}`),
        sonnetSearchesRun: r.queries_run ?? [],
      });
    }
    return out;
  },
});
