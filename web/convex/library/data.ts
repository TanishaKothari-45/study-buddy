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
