"use node";

/**
 * Nightly: a cheap judge (Gemini Flash by default) blind-compares, for recent
 * real answers, the web research the student got against the library-first
 * version saved beside it (shadow mode, see research.ts withShadow).
 * Weekly: Claude Opus re-judges 3 of those pairs, to check the cheap judge's
 * verdicts can be trusted (shadowStats shows how often they agree).
 * When the library version matches web search over enough answers, set
 * LIBRARY_MODE=hybrid to start saving searches.
 *
 * Env: LIBRARY_REVIEW_MODEL (default gemini-3.8-flash); how many a night follows LIBRARY_BUDGET (sources.ts).
 *   npx convex run library/review:reviewShadows
 *   npx convex run library/data:shadowStats
 */
import { v } from "convex/values";
import { internalAction, type ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { blindPair, cleanKey } from "../experiments";
import { planUserMessage, type Research } from "../research";
import { libraryBudget } from "./sources";

const DEFAULT_REVIEW_MODEL = "gemini-3.8-flash";
const OPUS = "claude-opus-5-5";

async function judgePair(
  ctx: ActionCtx,
  keys: { anthropic: string; gemini: string },
  model: string,
  item: { evaluationId: Id<"evaluations">; question: string; research: Research },
) {
  const web = item.research;
  const shadow = web.library_shadow!;
  const plan = web.plan;
  const context = `${planUserMessage(item.question, web.marks ?? null, web.answer_points ?? [])}\n\nRESEARCH PLAN (both sets used this):\n${JSON.stringify(
    { question_focus: plan?.question_focus, ideal_needs: plan?.ideal_needs, angles: plan?.angles },
    null,
    1,
  )}`;
  const review = await blindPair(keys.anthropic, context, web, { ...web, findings: shadow.findings }, model.startsWith("gemini") ? { model, geminiKey: keys.gemini } : undefined);
  // blindPair calls its first set "sonnet" (web here) and its second "gemini" (library here).
  const best = review.best === "sonnet" ? "web" : review.best === "gemini" ? "library" : "tie";
  await ctx.runMutation(internal.library.data.saveShadowReview, {
    evaluationId: item.evaluationId,
    judge: model,
    identical: false,
    webOverall: review.sonnet?.overall,
    libraryOverall: review.gemini?.overall,
    webAccuracy: review.sonnet?.accuracy,
    libraryAccuracy: review.gemini?.accuracy,
    best,
    summary: review.summary,
    libraryProblems: review.gemini?.problems,
    libraryFindings: web.library?.findings ?? 0,
    webSearches: web.usage?.searches ?? 0,
    webSearchesNeeded: shadow.webSearchesNeeded,
  });
  return { evaluationId: item.evaluationId, best, web: review.sonnet?.overall, library: review.gemini?.overall, inr: Number(review.reviewInr.toFixed(2)) };
}

function keys() {
  const anthropic = cleanKey(process.env.ANTHROPIC_API_KEY);
  const gemini = cleanKey(process.env.GEMINI_API_KEY);
  if (!anthropic || !gemini) throw new Error("ANTHROPIC_API_KEY and GEMINI_API_KEY must be set.");
  return { anthropic, gemini };
}

export const reviewShadows = internalAction({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const k = keys();
    const model = process.env.LIBRARY_REVIEW_MODEL || DEFAULT_REVIEW_MODEL;
    const n = limit ?? libraryBudget().reviewsPerNight;
    const items: { evaluationId: Id<"evaluations">; question: string; research: unknown }[] = await ctx.runQuery(internal.library.data.shadowsToReview, { limit: n * 3 });
    let judged = 0;
    const out = [];
    for (const item of items) {
      const web = item.research as Research;
      const shadow = web.library_shadow;
      if (!shadow) continue;
      // Nothing from the library: both versions are the same, no judge needed.
      if ((web.library?.findings ?? 0) === 0) {
        await ctx.runMutation(internal.library.data.saveShadowReview, {
          evaluationId: item.evaluationId,
          identical: true,
          best: "same",
          libraryFindings: 0,
          webSearches: web.usage?.searches ?? 0,
          webSearchesNeeded: shadow.webSearchesNeeded,
        });
        continue;
      }
      if (judged >= n) continue;
      judged++;
      try {
        out.push(await judgePair(ctx, k, model, { ...item, research: web }));
      } catch (err) {
        console.error(`Shadow review of ${item.evaluationId} failed`, err);
      }
    }
    return { judge: model, judged: out };
  },
});

/** Weekly: Opus re-judges a few pairs the cheap judge already judged. */
export const spotCheckWithOpus = internalAction({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const budget = libraryBudget();
    const week = Math.floor(Date.now() / (7 * 86_400_000));
    if (!limit && week % budget.spotCheckEveryWeeks !== 0) return { skipped: `runs every ${budget.spotCheckEveryWeeks} weeks (budget ${budget.name})` };
    const k = keys();
    const items: { evaluationId: Id<"evaluations">; question: string; research: unknown }[] = await ctx.runQuery(internal.library.data.pairsForSpotCheck, { limit: limit ?? budget.spotChecks });
    const out = [];
    for (const item of items) {
      const web = item.research as Research;
      if (!web?.library_shadow) continue;
      try {
        out.push(await judgePair(ctx, k, OPUS, { ...item, research: web }));
      } catch (err) {
        console.error(`Opus spot-check of ${item.evaluationId} failed`, err);
      }
    }
    return { judged: out };
  },
});
