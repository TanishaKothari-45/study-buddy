/**
 * Database reads and writes for the current affairs library. The intake and
 * search actions (intake.ts, search.ts) run in Node and call these.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { gsPaper } from "../schema";

const tier = v.union(v.literal("official"), v.literal("research"), v.literal("news"), v.literal("coaching"));

/** Which of these URLs the intake has already looked at. */
export const seenUrls = internalQuery({
  args: { urls: v.array(v.string()) },
  handler: async (ctx, { urls }) => {
    const seen: string[] = [];
    for (const url of urls) {
      const row = await ctx.db
        .query("caSeen")
        .withIndex("by_url", (q) => q.eq("url", url))
        .first();
      if (row) seen.push(url);
    }
    return seen;
  },
});

export const markSeen = internalMutation({
  args: { url: v.string(), sourceId: v.string(), kept: v.boolean(), reason: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const row = await ctx.db
      .query("caSeen")
      .withIndex("by_url", (q) => q.eq("url", a.url))
      .first();
    if (row) await ctx.db.patch(row._id, { kept: a.kept, reason: a.reason, seenAt: Date.now() });
    else await ctx.db.insert("caSeen", { ...a, seenAt: Date.now() });
  },
});

export const itemArgs = {
  sourceId: v.string(),
  sourceTier: tier,
  url: v.string(),
  title: v.string(),
  publishedOn: v.string(),
  kind: v.string(),
  gist: v.optional(v.string()),
  summary: v.string(),
  keyFacts: v.array(v.string()),
  status: v.string(),
  trackKey: v.optional(v.string()),
  trackName: v.optional(v.string()),
  paper: gsPaper,
  domainId: v.string(),
  topicId: v.optional(v.string()),
  subtopicId: v.string(),
  angle: v.string(),
  listStatus: v.optional(v.string()),
  embedding: v.array(v.float64()),
  model: v.string(),
  promptVersion: v.string(),
};

/**
 * Save a card. `replaces` marks older cards as no longer current (a PRS bill
 * whose status moved). Cards on the same scheme or report from other pages
 * stay current: search shows the newest status next to them instead.
 */
export const insertItem = internalMutation({
  args: { ...itemArgs, replaces: v.optional(v.array(v.id("caItems"))) },
  handler: async (ctx, { replaces, ...item }) => {
    const id = await ctx.db.insert("caItems", { ...item, current: true, createdAt: Date.now() });
    for (const old of replaces ?? []) await ctx.db.patch(old, { current: false, supersededBy: id });
    return id;
  },
});

/** Current PRS bill cards keyed by bill page URL, with their list status. */
export const prsCards = internalQuery({
  args: {},
  handler: async (ctx) => {
    const out: { _id: Id<"caItems">; url: string; listStatus?: string }[] = [];
    for await (const c of ctx.db.query("caItems").withIndex("by_source", (q) => q.eq("sourceId", "prs_bills"))) {
      if (c.current) out.push({ _id: c._id, url: c.url, listStatus: c.listStatus });
    }
    return out;
  },
});

export const getItems = internalQuery({
  args: { ids: v.array(v.id("caItems")) },
  handler: async (ctx, { ids }) => {
    const out: Doc<"caItems">[] = [];
    for (const id of ids) {
      const d = await ctx.db.get(id);
      if (d) out.push(d);
    }
    return out;
  },
});

/** The newest current card for each track key (for "status now" notes in search). */
export const latestForTracks = internalQuery({
  args: { trackKeys: v.array(v.string()) },
  handler: async (ctx, { trackKeys }) => {
    const out: Record<string, { publishedOn: string; status: string; summary: string; url: string; id: Id<"caItems"> }> = {};
    for (const key of trackKeys) {
      const rows = await ctx.db
        .query("caItems")
        .withIndex("by_track", (q) => q.eq("trackKey", key))
        .order("desc")
        .take(5);
      const latest = rows.find((r) => r.current);
      if (latest) out[key] = { publishedOn: latest.publishedOn, status: latest.status, summary: latest.summary, url: latest.url, id: latest._id };
    }
    return out;
  },
});

export const logRun = internalMutation({
  args: {
    sourceId: v.string(),
    startedAt: v.number(),
    listed: v.number(),
    newItems: v.number(),
    kept: v.number(),
    skipped: v.number(),
    updated: v.number(),
    errors: v.array(v.string()),
    inputTokens: v.number(),
    outputTokens: v.number(),
  },
  handler: async (ctx, a) => {
    await ctx.db.insert("caRuns", { ...a, errors: a.errors.slice(0, 20), finishedAt: Date.now() });
  },
});

/**
 * Free health check: cards per source and subtopic, and the last runs.
 *   npx convex run library/data:stats
 */
export const stats = internalQuery({
  args: {},
  handler: async (ctx) => {
    const bySource: Record<string, number> = {};
    const bySubtopic: Record<string, number> = {};
    let total = 0;
    let replaced = 0;
    for await (const c of ctx.db.query("caItems")) {
      if (!c.current) {
        replaced++;
        continue;
      }
      total++;
      bySource[c.sourceId] = (bySource[c.sourceId] ?? 0) + 1;
      bySubtopic[c.subtopicId] = (bySubtopic[c.subtopicId] ?? 0) + 1;
    }
    const runs = await ctx.db.query("caRuns").order("desc").take(10);
    return {
      currentCards: total,
      replacedCards: replaced,
      bySource,
      bySubtopic,
      lastRuns: runs.map((r) => ({
        source: r.sourceId,
        at: new Date(r.startedAt).toISOString(),
        listed: r.listed,
        new: r.newItems,
        kept: r.kept,
        skipped: r.skipped,
        updated: r.updated,
        errors: r.errors.length,
        tokens: r.inputTokens + r.outputTokens,
      })),
    };
  },
});

export const getState = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const row = await ctx.db
      .query("caState")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first();
    return row ? { at: row.at, num: row.num } : null;
  },
});

export const setState = internalMutation({
  args: { key: v.string(), num: v.optional(v.number()) },
  handler: async (ctx, { key, num }) => {
    const row = await ctx.db
      .query("caState")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first();
    if (row) await ctx.db.patch(row._id, { at: Date.now(), num });
    else await ctx.db.insert("caState", { key, at: Date.now(), num });
  },
});

/** Highest PIB release id the library has seen (from the live feed), to start the backfill from. */
export const maxPibPrid = internalQuery({
  args: {},
  handler: async (ctx) => {
    let max = 0;
    for await (const r of ctx.db.query("caSeen").order("desc")) {
      const m = r.url.match(/pib\.gov\.in\/PressReleasePage\.aspx\?PRID=(\d+)/);
      if (m) max = Math.max(max, Number(m[1]));
      if (max > 0) break;
    }
    return max;
  },
});

/** Recent finished answers whose research has an unreviewed library version. */
export const shadowsToReview = internalQuery({
  args: { limit: v.number() },
  handler: async (ctx, { limit }) => {
    const out: { evaluationId: Id<"evaluations">; question: string; research: unknown }[] = [];
    let scanned = 0;
    for await (const e of ctx.db.query("evaluations").order("desc")) {
      if (out.length >= limit || ++scanned > 300) break;
      if (e.status !== "completed") continue;
      const r = e.research as { library_shadow?: { reviewed?: boolean } } | undefined;
      if (!r?.library_shadow || r.library_shadow.reviewed) continue;
      const question = ((e.result as { question?: string } | undefined)?.question ?? e.providedQuestion ?? "").trim();
      out.push({ evaluationId: e._id, question, research: e.research });
    }
    return out;
  },
});

export const saveShadowReview = internalMutation({
  args: {
    evaluationId: v.id("evaluations"),
    judge: v.optional(v.string()),
    identical: v.boolean(),
    webOverall: v.optional(v.number()),
    libraryOverall: v.optional(v.number()),
    webAccuracy: v.optional(v.number()),
    libraryAccuracy: v.optional(v.number()),
    best: v.string(),
    summary: v.optional(v.string()),
    libraryProblems: v.optional(v.array(v.string())),
    libraryFindings: v.number(),
    webSearches: v.number(),
    webSearchesNeeded: v.number(),
  },
  handler: async (ctx, a) => {
    await ctx.db.insert("caShadowReviews", { ...a, at: Date.now() });
    const e = await ctx.db.get(a.evaluationId);
    const r = e?.research as { library_shadow?: Record<string, unknown> } | undefined;
    if (e && r?.library_shadow) await ctx.db.patch(a.evaluationId, { research: { ...r, library_shadow: { ...r.library_shadow, reviewed: true } } });
  },
});

/** Pairs the cheap judge already judged and Opus hasn't, for the weekly spot-check. */
export const pairsForSpotCheck = internalQuery({
  args: { limit: v.number() },
  handler: async (ctx, { limit }) => {
    const out: { evaluationId: Id<"evaluations">; question: string; research: unknown }[] = [];
    for await (const r of ctx.db.query("caShadowReviews").withIndex("by_at").order("desc")) {
      if (out.length >= limit) break;
      if (r.identical || (r.judge ?? "").startsWith("claude")) continue;
      const others = await ctx.db
        .query("caShadowReviews")
        .withIndex("by_evaluation", (q) => q.eq("evaluationId", r.evaluationId))
        .collect();
      if (others.some((o) => (o.judge ?? "").startsWith("claude"))) continue;
      const e = await ctx.db.get(r.evaluationId);
      if (!e) continue;
      const question = ((e.result as { question?: string } | undefined)?.question ?? e.providedQuestion ?? "").trim();
      out.push({ evaluationId: e._id, question, research: e.research });
    }
    return out;
  },
});

/**
 * Free: how the library-first version is doing against web search on real answers.
 *   npx convex run --prod library/data:shadowStats
 */
export const shadowStats = internalQuery({
  args: {},
  handler: async (ctx) => {
    const all = await ctx.db.query("caShadowReviews").order("desc").take(800);
    const opus = all.filter((r) => (r.judge ?? "").startsWith("claude"));
    const rows = all.filter((r) => !(r.judge ?? "").startsWith("claude"));
    const judged = rows.filter((r) => !r.identical && r.webOverall !== undefined && r.libraryOverall !== undefined);
    // Does the cheap judge pick the same winner as Opus on the same pairs?
    const pairs = opus
      .map((o) => ({ o, c: judged.find((r) => r.evaluationId === o.evaluationId) }))
      .filter((x): x is { o: (typeof opus)[number]; c: (typeof judged)[number] } => !!x.c);
    const avg = (xs: number[]) => (xs.length ? Number((xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2)) : null);
    return {
      reviewed: rows.length,
      sameAsWeb: rows.filter((r) => r.identical).length,
      judged: judged.length,
      webAvgOverall: avg(judged.map((r) => r.webOverall!)),
      libraryAvgOverall: avg(judged.map((r) => r.libraryOverall!)),
      webAvgAccuracy: avg(judged.map((r) => r.webAccuracy ?? 0)),
      libraryAvgAccuracy: avg(judged.map((r) => r.libraryAccuracy ?? 0)),
      libraryBetter: judged.filter((r) => r.best === "library").length,
      webBetter: judged.filter((r) => r.best === "web").length,
      ties: judged.filter((r) => r.best === "tie").length,
      avgWebSearches: avg(rows.map((r) => r.webSearches)),
      avgWebSearchesIfLibrary: avg(rows.map((r) => r.webSearchesNeeded)),
      latestProblems: judged.slice(0, 5).flatMap((r) => r.libraryProblems ?? []).slice(0, 10),
      opusSpotChecks: pairs.length,
      cheapJudgeAgreesWithOpus: pairs.length ? `${pairs.filter((x) => x.o.best === x.c.best).length} of ${pairs.length}` : "-",
      opusLibraryAvgOverall: avg(opus.filter((r) => r.libraryOverall !== undefined).map((r) => r.libraryOverall!)),
      opusWebAvgOverall: avg(opus.filter((r) => r.webOverall !== undefined).map((r) => r.webOverall!)),
    };
  },
});
