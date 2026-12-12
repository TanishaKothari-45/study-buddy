"use node";

/**
 * Library search: turns a research plan (the Sonnet plan from research.ts) into
 * findings from the current affairs library instead of the web.
 *
 * Every planned query is searched (library searches cost almost nothing, so no
 * 7-query cap). Each angle keeps its best few cards above a similarity bar.
 * Angles with nothing above the bar are "misses": those, and fact-checks of the
 * student's own figures, are what a small backup web search would cover.
 *
 * Cards on the same bill or scheme are merged: the best match is shown, with
 * the newest status from the library ("Status now") if a later card exists.
 */
import type { ActionCtx } from "../_generated/server";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { v } from "convex/values";
import type { Research, ResearchFinding, ResearchPlan } from "../research";
import { cleanKey, embed } from "./extract";

/** Cosine similarity a card needs to count as a match (LIBRARY_MIN_SCORE to tune). */
const DEFAULT_MIN_SCORE = 0.62;
/** Score for the top card of a gap angle to be marked must-use. */
const DEFAULT_MUST_USE_SCORE = 0.72;
const PER_QUERY = 12;
const PER_ANGLE = 3;
const MAX_MUST_USE = 3;
/** Older than this, a card is only used if it is a lasting reference (judgment, act, report, data). */
const RECENT_MONTHS = 24;
const LASTING_KINDS = new Set(["court judgment", "act", "report or index", "official data", "committee or commission"]);
const TIER_RANK: Record<string, number> = { official: 0, research: 1, news: 2, coaching: 3 };

export type LibraryHit = { card: Doc<"caItems">; score: number; query: string; raw?: number };

export type LibraryResult = {
  research: Research;
  /** Plan angles (by index) with no card above the bar. */
  misses: number[];
  /** Planned queries with no usable card above the bar: these go to web search. */
  uncoveredQueries: { angleIndex: number; query: string }[];
  /** Per angle: best score seen, to tune the bar. */
  angleScores: { angle: string; job?: string; dimension?: string; best: number; kept: number }[];
  queriesSearched: number;
};

function monthsAgo(isoDate: string, today: string): number {
  const [y1, m1] = isoDate.split("-").map(Number);
  const [y2, m2] = today.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

async function searchQueries(ctx: ActionCtx, geminiKey: string, queries: string[]): Promise<LibraryHit[][]> {
  const vectors = await embed(geminiKey, queries, "query");
  const perQuery = await Promise.all(
    vectors.map((vector) =>
      ctx.vectorSearch("caItems", "by_embedding", { vector, limit: PER_QUERY, filter: (q) => q.eq("current", true) }),
    ),
  );
  const ids = [...new Set(perQuery.flat().map((h) => h._id))] as Id<"caItems">[];
  const docs: Doc<"caItems">[] = ids.length ? await ctx.runQuery(internal.library.data.getItems, { ids }) : [];
  const byId = new Map(docs.map((d) => [d._id as string, d]));
  return perQuery.map((hits, qi) =>
    hits
      .map((h) => ({ card: byId.get(h._id as string)!, score: h._score, query: queries[qi] }))
      .filter((h) => h.card),
  );
}

export async function libraryResearch(
  ctx: ActionCtx,
  opts: { plan: ResearchPlan; today: string; gsPaper?: string | null; geminiKey: string },
): Promise<LibraryResult> {
  const minScore = Number(process.env.LIBRARY_MIN_SCORE) || DEFAULT_MIN_SCORE;
  const mustUseScore = Number(process.env.LIBRARY_MUST_USE_SCORE) || DEFAULT_MUST_USE_SCORE;
  const angles = opts.plan.angles ?? [];
  const allQueries = angles.flatMap((a, ai) => (a.queries ?? []).map((q) => ({ ai, q })));
  const results = allQueries.length ? await searchQueries(ctx, opts.geminiKey, allQueries.map((x) => x.q)) : [];

  const usedIds = new Set<string>();
  const findings: (ResearchFinding & { _score: number; _track?: string })[] = [];
  const misses: number[] = [];
  const angleScores: LibraryResult["angleScores"] = [];
  const trackKeys = new Set<string>();

  // A query is "covered" when at least one usable card clears the bar.
  const usable = (h: LibraryHit) => monthsAgo(h.card.publishedOn, opts.today) <= RECENT_MONTHS || LASTING_KINDS.has(h.card.kind);
  const covered = results.map((hits) => hits.some((h) => usable(h) && h.score >= minScore));
  const uncoveredQueries = allQueries.filter((_, i) => !covered[i]).map((x) => ({ angleIndex: x.ai, query: x.q }));

  for (const [ai, a] of angles.entries()) {
    const hits = allQueries
      .map((x, i) => ({ x, i }))
      .filter(({ x, i }) => x.ai === ai && covered[i])
      .flatMap(({ i }) => results[i] ?? []);
    const best = new Map<string, LibraryHit>();
    for (const h of hits) {
      const c = h.card;
      if (!usable(h)) continue;
      // Ranking nudges (coverage above uses the raw score): the angle the query was
      // written for, the question's subtopic, and its paper.
      const score =
        h.score +
        (c.angle === a.angle ? 0.02 : 0) +
        (opts.plan.subtopic_id && c.subtopicId === opts.plan.subtopic_id ? 0.02 : 0) +
        (opts.gsPaper && c.paper === opts.gsPaper ? 0.01 : 0);
      // One card per bill/scheme: prefer higher tier, then higher score.
      const key = c.trackKey ?? (c._id as string);
      const prev = best.get(key);
      if (
        !prev ||
        (TIER_RANK[c.sourceTier] ?? 9) < (TIER_RANK[prev.card.sourceTier] ?? 9) ||
        ((TIER_RANK[c.sourceTier] ?? 9) === (TIER_RANK[prev.card.sourceTier] ?? 9) && score > prev.score)
      )
        best.set(key, { ...h, score, raw: h.score });
    }
    const ranked = [...best.values()].sort((x, y) => y.score - x.score);
    const kept = ranked.filter((h) => (h.raw ?? h.score) >= minScore && !usedIds.has(h.card._id as string)).slice(0, PER_ANGLE);
    angleScores.push({ angle: a.angle, job: a.job, dimension: a.dimension, best: Number((ranked[0]?.score ?? 0).toFixed(3)), kept: kept.length });
    if (kept.length === 0) {
      misses.push(ai);
      continue;
    }
    for (const [k, h] of kept.entries()) {
      usedIds.add(h.card._id as string);
      if (h.card.trackKey) trackKeys.add(h.card.trackKey);
      const c = h.card;
      findings.push({
        // The library can't give a verdict on the student's own figure, so its cards
        // for fact-check angles go in as evidence, not as fact-checks (web search does those).
        job: a.job === "fact_check" ? "extra" : a.job,
        dimension: a.dimension,
        student_line: a.student_line,
        status: c.status,
        priority: a.job === "ideal_gap" && k === 0 && (h.raw ?? h.score) >= mustUseScore ? "must-use" : "useful",
        check: "",
        correct_value: "",
        finding: [c.summary, c.keyFacts.length ? `Key facts: ${c.keyFacts.join("; ")}` : ""].filter(Boolean).join(" "),
        date: c.publishedOn,
        source_title: `${c.title}${c.sourceTier === "coaching" ? " (coaching summary)" : ""}`,
        url: c.url,
        why_it_matters: a.why,
        verified_link: true,
        _score: h.score,
        _track: c.trackKey,
      });
    }
  }

  // "Status now" from a newer card on the same bill/scheme.
  if (trackKeys.size) {
    const latest: Record<string, { publishedOn: string; status: string; summary: string; url: string; id: string }> = await ctx.runQuery(
      internal.library.data.latestForTracks,
      { trackKeys: [...trackKeys] },
    );
    for (const f of findings) {
      const l = f._track ? latest[f._track] : undefined;
      if (l && l.publishedOn > f.date && l.url !== f.url) f.finding += ` Status now (${l.publishedOn}): ${l.status}. ${l.summary.split(/(?<=\.)\s/)[0]}`;
    }
  }

  // Must-use cap, then the same order research.ts uses.
  let mu = 0;
  for (const f of findings) if (f.priority === "must-use" && ++mu > MAX_MUST_USE) f.priority = "useful";
  const JOB: Record<string, number> = { fact_check: 0, ideal_gap: 1, extra: 2 };
  const PRI: Record<string, number> = { "must-use": 0, useful: 1, optional: 2 };
  findings.sort((x, y) => (JOB[x.job ?? "extra"] ?? 3) - (JOB[y.job ?? "extra"] ?? 3) || (PRI[x.priority ?? "useful"] ?? 3) - (PRI[y.priority ?? "useful"] ?? 3));

  return {
    research: {
      status: "completed",
      today: opts.today,
      plan: opts.plan,
      search_model: "library",
      queries_run: allQueries.map((x) => x.q),
      findings: findings.map(({ _score, _track, ...f }) => f),
      note: misses.length ? `No library match for ${misses.length} of ${angles.length} angles.` : "",
      usage: { inputTokens: 0, outputTokens: 0, searches: 0 },
    },
    misses,
    uncoveredQueries,
    angleScores,
    queriesSearched: allQueries.length,
  };
}

/**
 * Try the library by hand with any queries.
 *   npx convex run library/search:tryQueries '{"queries": ["repo rate decision December 2026"]}'
 */
export const tryQueries = internalAction({
  args: { queries: v.array(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, { queries, limit }) => {
    const geminiKey = cleanKey(process.env.GEMINI_API_KEY);
    if (!geminiKey) throw new Error("GEMINI_API_KEY must be set.");
    const res = await searchQueries(ctx, geminiKey, queries);
    return res.map((hits, i) => ({
      query: queries[i],
      hits: hits.slice(0, limit ?? 5).map((h) => ({
        score: Number(h.score.toFixed(3)),
        date: h.card.publishedOn,
        source: h.card.sourceId,
        subtopic: h.card.subtopicId,
        status: h.card.status,
        title: h.card.title.slice(0, 120),
        summary: h.card.summary,
      })),
    }));
  },
});
