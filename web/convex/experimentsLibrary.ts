"use node";

/**
 * Blind test: current affairs library (plus a small backup web search) vs the
 * current Sonnet 7-search step, on the same saved research plans. Not part of
 * the evaluation pipeline.
 *
 *   npx convex run experimentsLibrary:compareLibrary '{"count": 6}'
 *
 * Library side: every planned query is searched in the library. Fact-check
 * angles and angles with no library match go to a Sonnet web search capped at
 * `backupSearches` (default 2; 0 = library only). Sonnet side: a fresh run on
 * the same plan with today's cap. Claude Opus compares both sets blind.
 * Saves a Markdown report in Convex file storage and returns its link.
 */
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { planUserMessage, runResearch, todayInIndia, type GsPaper, type Research, type ResearchPlan } from "./research";
import { INR_PER_USD, blindPair, cleanKey, findingsBlock, searchInr } from "./experiments";
import { libraryResearch } from "./library/search";

export const compareLibrary = internalAction({
  args: { count: v.optional(v.number()), skip: v.optional(v.number()), backupSearches: v.optional(v.number()) },
  handler: async (ctx, { count, skip, backupSearches }) => {
    const apiKey = cleanKey(process.env.ANTHROPIC_API_KEY);
    const geminiKey = cleanKey(process.env.GEMINI_API_KEY);
    if (!apiKey || !geminiKey) throw new Error("ANTHROPIC_API_KEY and GEMINI_API_KEY must be set.");
    const n = count ?? 6;
    const backupCap = backupSearches ?? 2;
    const all: { evaluationId: string; question: string; marks: number | null; gsPaper: string | null; answerPoints: string[]; storedPlan: unknown }[] =
      await ctx.runQuery(internal.experimentsData.recentForPlanTest, { count: (n + (skip ?? 0)) * 3 });
    const items = all
      .filter((i) => (i.storedPlan as ResearchPlan | null)?.angles?.some((a) => a.queries?.length))
      .slice(skip ?? 0, (skip ?? 0) + n);
    if (items.length === 0) throw new Error("No completed evaluations with a saved research plan.");
    const today = todayInIndia();

    const results = await Promise.all(
      items.map(async (item) => {
        const plan = item.storedPlan as ResearchPlan;
        const base = { question: item.question, marks: item.marks, answerPoints: item.answerPoints, gsPaper: item.gsPaper as GsPaper | null, apiKey };
        const lib = await libraryResearch(ctx, { plan: structuredClone(plan), today, gsPaper: item.gsPaper, geminiKey });
        // Backup: fact-checks first, then angles the library missed.
        const backupIdx = [
          ...plan.angles.map((a, i) => (a.job === "fact_check" ? i : -1)).filter((i) => i >= 0),
          ...lib.misses.filter((i) => plan.angles[i]?.job !== "fact_check"),
        ];
        const [backup, sonnet] = await Promise.all([
          backupCap > 0 && backupIdx.length
            ? runResearch({ ...base, presetPlan: { ...structuredClone(plan), angles: backupIdx.map((i) => structuredClone(plan.angles[i])) }, queryCapOverride: backupCap }).catch(
                (err) => {
                  console.error("Backup search failed", err);
                  return null;
                },
              )
            : Promise.resolve(null),
          runResearch({ ...base, presetPlan: structuredClone(plan) }).catch((err) => {
            console.error("Sonnet run failed", err);
            return null;
          }),
        ]);
        const hybrid: Research = {
          ...lib.research,
          findings: [...(backup?.findings ?? []).filter((f) => f.job === "fact_check"), ...(lib.research.findings ?? []), ...(backup?.findings ?? []).filter((f) => f.job !== "fact_check")],
          queries_run: [...(lib.research.queries_run ?? []), ...(backup?.queries_run ?? []).map((q) => `[web] ${q}`)],
          usage: backup?.usage,
          search_model: backup?.search_model ?? "library",
        };
        const context = `${planUserMessage(item.question, item.marks, item.answerPoints)}\n\nRESEARCH PLAN (both sets used this):\n${JSON.stringify(
          { question_focus: plan.question_focus, ideal_needs: plan.ideal_needs, angles: plan.angles },
          null,
          1,
        )}`;
        const review = sonnet ? await blindPair(apiKey, context, sonnet, hybrid).catch(() => null) : null;
        return { item, lib, backup, hybrid, sonnet, review, backupAngles: backupIdx.length };
      }),
    );

    const lines: string[] = [
      `# Search step: library + backup search vs Sonnet web search (${today})`,
      "",
      `Same saved plan per answer. Library side: every planned query searched in the library; fact-checks and library misses go to a Sonnet web search capped at ${backupCap}. Sonnet side: a fresh run with today's cap. Blind review by Claude Opus 5.5. ₹ at ${INR_PER_USD} per dollar, search step only (library lookups cost a fraction of a paisa).`,
      "",
    ];
    const tot = { s: 0, l: 0, n: 0, sWins: 0, lWins: 0, sInr: 0, lInr: 0, misses: 0, angles: 0, libFindings: 0 };
    for (const [qi, r] of results.entries()) {
      const sInr = searchInr(r.sonnet);
      const lInr = searchInr(r.backup);
      tot.sInr += sInr;
      tot.lInr += lInr;
      tot.misses += r.lib.misses.length;
      tot.angles += r.lib.angleScores.length;
      tot.libFindings += r.lib.research.findings?.length ?? 0;
      if (r.review?.sonnet && r.review?.gemini) {
        tot.s += r.review.sonnet.overall;
        tot.l += r.review.gemini.overall;
        tot.n++;
      }
      if (r.review?.best === "sonnet") tot.sWins++;
      if (r.review?.best === "gemini") tot.lWins++;
      lines.push(`## Answer ${qi + 1}`, "", `> ${r.item.question}`, "", `Paper: ${r.item.gsPaper ?? "?"} · Evaluation ${r.item.evaluationId}`, "");
      lines.push("| Search step | Overall | Fact-checks | Gap coverage | Accuracy | Usefulness | Findings | Web searches | ₹ |", "|---|---|---|---|---|---|---|---|---|");
      const row = (label: string, s: { overall: number; fact_checks: number; gap_coverage: number; accuracy: number; usefulness: number } | undefined, res: Research | null, searches: number, inr: number) =>
        `| ${label} | ${s?.overall ?? "-"} | ${s?.fact_checks ?? "-"} | ${s?.gap_coverage ?? "-"} | ${s?.accuracy ?? "-"} | ${s?.usefulness ?? "-"} | ${res?.findings?.length ?? 0} | ${searches} | ${inr.toFixed(2)} |`;
      lines.push(row("Sonnet web search", r.review?.sonnet, r.sonnet, r.sonnet?.usage?.searches ?? 0, sInr));
      lines.push(row(`Library + backup (${r.lib.research.findings?.length ?? 0} from library)`, r.review?.gemini, r.hybrid, r.backup?.usage?.searches ?? 0, lInr));
      lines.push(
        "",
        `Library angles: ${r.lib.angleScores.map((a) => `${a.job ?? "?"}·${a.dimension ?? a.angle} best ${a.best} kept ${a.kept}`).join(" | ")}`,
        "",
      );
      if (r.review) {
        lines.push(`**Reviewer:** ${r.review.summary}`, "", `Better set: ${r.review.best === "gemini" ? "library" : r.review.best}`, "");
        if (r.review.sonnet?.problems.length) lines.push(`- **Sonnet:** ${r.review.sonnet.problems.join(" · ")}`);
        if (r.review.gemini?.problems.length) lines.push(`- **Library:** ${r.review.gemini.problems.join(" · ")}`);
      }
      lines.push("", "<details><summary>Findings</summary>", "", "### Sonnet", "", "```", findingsBlock(r.sonnet), "```", "", "### Library + backup", "", "```", findingsBlock(r.hybrid), "```", "", "</details>", "");
    }
    const k = results.length;
    const summary = {
      answers: k,
      sonnet: { avgOverall: tot.n ? Number((tot.s / tot.n).toFixed(1)) : null, judgedBetter: `${tot.sWins} of ${k}`, avgInr: Number((tot.sInr / k).toFixed(2)) },
      library: {
        avgOverall: tot.n ? Number((tot.l / tot.n).toFixed(1)) : null,
        judgedBetter: `${tot.lWins} of ${k}`,
        avgInr: Number((tot.lInr / k).toFixed(2)),
        missRate: tot.angles ? `${tot.misses} of ${tot.angles} angles` : "-",
        avgLibraryFindings: Number((tot.libFindings / k).toFixed(1)),
      },
    };
    lines.splice(4, 0, "## Summary", "", "```", JSON.stringify(summary, null, 1), "```", "");
    const storageId = await ctx.storage.store(new Blob([lines.join("\n")], { type: "text/markdown" }));
    return { reportUrl: await ctx.storage.getUrl(storageId), summary };
  },
});
