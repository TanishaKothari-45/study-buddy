"use node";

/**
 * Nightly: Claude Opus blind-compares, for a few recent real answers, the web
 * research the student got against the library-first version saved beside it
 * (shadow mode, see research.ts withShadow). Results: caShadowReviews and
 * library/data:shadowStats. When the library version matches web search over
 * enough answers, set LIBRARY_MODE=hybrid to start saving searches.
 *
 * LIBRARY_REVIEWS_PER_NIGHT (default 3; about ₹20 each) sets how many are judged.
 *   npx convex run library/review:reviewShadows '{"limit": 5}'
 */
import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { blindPair, cleanKey } from "../experiments";
import { planUserMessage, type Research } from "../research";

export const reviewShadows = internalAction({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const apiKey = cleanKey(process.env.ANTHROPIC_API_KEY);
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY must be set.");
    const n = limit ?? (Number(process.env.LIBRARY_REVIEWS_PER_NIGHT) || 3);
    const items: { evaluationId: string; question: string; research: Research }[] = await ctx.runQuery(internal.library.data.shadowsToReview, { limit: n * 3 });
    let judged = 0;
    const out = [];
    for (const item of items) {
      const web = item.research;
      const shadow = web.library_shadow;
      if (!shadow) continue;
      const libFindings = web.library?.findings ?? 0;
      const base = {
        evaluationId: item.evaluationId,
        libraryFindings: libFindings,
        webSearches: web.usage?.searches ?? 0,
        webSearchesNeeded: shadow.webSearchesNeeded,
      };
      // Nothing from the library: both versions are the same, no judge needed.
      if (libFindings === 0) {
        await ctx.runMutation(internal.library.data.saveShadowReview, { ...base, identical: true, best: "same" });
        continue;
      }
      if (judged >= n) continue;
      judged++;
      const plan = web.plan;
      const context = `${planUserMessage(item.question, web.marks ?? null, web.answer_points ?? [])}\n\nRESEARCH PLAN (both sets used this):\n${JSON.stringify(
        { question_focus: plan?.question_focus, ideal_needs: plan?.ideal_needs, angles: plan?.angles },
        null,
        1,
      )}`;
      try {
        const review = await blindPair(apiKey, context, web, { ...web, findings: shadow.findings });
        // blindPair labels its first set "sonnet" (web here) and its second "gemini" (library here).
        const best = review.best === "sonnet" ? "web" : review.best === "gemini" ? "library" : "tie";
        await ctx.runMutation(internal.library.data.saveShadowReview, {
          ...base,
          identical: false,
          webOverall: review.sonnet?.overall,
          libraryOverall: review.gemini?.overall,
          webAccuracy: review.sonnet?.accuracy,
          libraryAccuracy: review.gemini?.accuracy,
          best,
          summary: review.summary,
          libraryProblems: review.gemini?.problems,
        });
        out.push({ evaluationId: item.evaluationId, best, web: review.sonnet?.overall, library: review.gemini?.overall });
      } catch (err) {
        console.error(`Shadow review of ${item.evaluationId} failed`, err);
      }
    }
    return { judged: out };
  },
});
