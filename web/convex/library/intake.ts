"use node";

/**
 * Intake jobs for the current affairs library. Each reads one source, skips
 * pages it has seen, asks the card writer (extract.ts) to keep or skip each new
 * page, embeds kept cards and saves them. Schedules are in convex/crons.ts.
 *
 *   npx convex run library/intake:runPib
 *   npx convex run library/intake:runRbi
 *   npx convex run library/intake:runPrsBills
 *   npx convex run library/intake:backfillPib '{"fromPrid": 2348934, "count": 3000}'
 *   npx convex run library/intake:ingestUrls '{"urls": ["https://..."]}'
 *   npx convex run library/intake:ingestText '{"url": "...", "title": "...", "text": "...", "sourceId": "prs_budget_survey"}'
 *
 * Needs ANTHROPIC_API_KEY and GEMINI_API_KEY on the deployment (both already set).
 */
import { v } from "convex/values";
import { internalAction, type ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { type Page, LIBRARY_PROMPT_VERSION, cleanKey, embed, embedTextOf, writeCard, writeDocumentCards } from "./extract";
import { type SourceTier, sourceById, tierOfHost } from "./sources";

const UA = "Mozilla/5.0 (compatible; StudyBuddyLibrary/1.0)";
const CONCURRENCY = 4;
/** Pages handled per run before the job hands the rest to a fresh run (Convex stops actions at 10 minutes). */
const PER_RUN = 40;

// ---------- small helpers ----------

/** Cards older than this are not kept, unless they are a lasting reference. */
export const KEEP_MONTHS = 24;
export const LASTING_KINDS = new Set(["court judgment", "act", "report or index", "official data", "committee or commission"]);
export function tooOld(publishedOn: string, kind: string): boolean {
  const t = Date.parse(publishedOn);
  if (Number.isNaN(t)) return false;
  return Date.now() - t > KEEP_MONTHS * 30.5 * 86_400_000 && !LASTING_KINDS.has(kind);
}

export async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xml;q=0.9,*/*;q=0.8" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return await res.text();
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&rsquo;|&lsquo;/g, "'")
    .replace(/&rdquo;|&ldquo;/g, '"')
    .replace(/&ndash;|&mdash;/g, "-")
    .replace(/&amp;/g, "&");
}

/** HTML → readable text with line breaks kept. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, "")
      .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const MONTHS: Record<string, string> = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06", JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12" };

/** "12 DEC 2026", "Mon, 23 Nov 2026 18:10:00", "Aug 10, 2026" → "2026-12-12". */
export function toIsoDate(s: string | undefined): string | undefined {
  if (!s) return undefined;
  let m = s.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/);
  if (m && MONTHS[m[2].toUpperCase()]) return `${m[3]}-${MONTHS[m[2].toUpperCase()]}-${m[1].padStart(2, "0")}`;
  m = s.match(/([A-Za-z]{3})[a-z]*\s+(\d{1,2}),\s*(\d{4})/);
  if (m && MONTHS[m[1].toUpperCase()]) return `${m[3]}-${MONTHS[m[1].toUpperCase()]}-${m[2].padStart(2, "0")}`;
  return undefined;
}

export type RssItem = { title: string; link: string; pubDate?: string; description?: string };

export function parseRss(xml: string): RssItem[] {
  const strip = (s: string | undefined) => (s ? s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1").trim() : undefined);
  const tag = (block: string, name: string) => strip(block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]);
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)]
    .map((m) => ({
      title: decodeEntities(tag(m[1], "title") ?? ""),
      link: decodeEntities(tag(m[1], "link") ?? ""),
      pubDate: tag(m[1], "pubDate"),
      description: tag(m[1], "description"),
    }))
    .filter((i) => i.title && i.link);
}

/** PIB release page → title, date and body text. English Delhi releases only. */
export function parsePibPage(html: string): { title: string; text: string; publishedOn?: string; english: boolean; delhi: boolean } | null {
  const start = html.indexOf("MinistryNameSubhead");
  if (start < 0) return null;
  const text = htmlToText(html.slice(html.lastIndexOf("<", start)));
  const posted = text.match(/Posted On:\s*([0-9]{1,2}\s+[A-Za-z]{3}\s+[0-9]{4})[^\n]*?by PIB ([A-Za-z ]+)/);
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  // Line 0 is the ministry, line 1 the headline.
  const title = lines[1] ?? "";
  const cut = text.search(/\n\s*(\*{3,}|\(Release ID:|Release ID:)/);
  const body = (cut > 0 ? text.slice(0, cut) : text).slice(0, 20000);
  const sample = body.slice(0, 2000);
  const latin = (sample.match(/[A-Za-z]/g) ?? []).length;
  return {
    title,
    text: body,
    publishedOn: toIsoDate(posted?.[1]),
    english: latin > sample.length * 0.4,
    delhi: (posted?.[2] ?? "").trim().toLowerCase() === "delhi",
  };
}

export type PrsListRow = { url: string; title: string; status: string };

/** PRS bill track list page → bills with their list status, newest first. */
export function parsePrsList(html: string): PrsListRow[] {
  const rows: PrsListRow[] = [];
  for (const m of html.matchAll(/<div class="views-row">([\s\S]*?)(?=<div class="views-row">|<\/div>\s*<\/div>\s*<\/div>\s*<\/div>\s*$)/g)) {
    const link = m[1].match(/href="\/billtrack\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/);
    const status = m[1].match(/class="status-[a-z-]+">\s*([^<]+?)\s*</);
    if (!link) continue;
    rows.push({ url: `https://prsindia.org/billtrack/${link[1]}`, title: htmlToText(link[2]), status: status?.[1] ?? "" });
  }
  return rows;
}

/** PRS bill page → status timeline and the note text. */
export function parsePrsBill(html: string): { timeline: string[]; ministry?: string; text: string; lastDate?: string } {
  const statuses = [...html.matchAll(/field-name-field-own-status field-type[\s\S]*?field-item[^>]*>\s*([^<]+?)\s*<\/div>[\s\S]*?field-name-field-own-status-title[\s\S]*?field-item[^>]*>\s*([^<]+?)\s*<\/div>[\s\S]*?date-display-single">([^<]+)</g)].map(
    (m) => `${m[1].trim()} ${m[2].trim()} on ${m[3].trim()}`,
  );
  const mi = html.indexOf("Ministry:");
  const ministry = mi >= 0 ? htmlToText(html.slice(mi, mi + 600)).replace(/^Ministry:\s*/, "").split("\n")[0]?.trim() || undefined : undefined;
  const bodyStart = html.indexOf("field-name-body");
  const text = bodyStart > 0 ? htmlToText(html.slice(html.lastIndexOf("<", bodyStart))).slice(0, 15000) : "";
  const lastDate = toIsoDate(statuses[statuses.length - 1]?.split(" on ").pop());
  return { timeline: statuses, ministry, text, lastDate };
}

/** Run `fn` over `items`, at most `limit` at a time. */
export async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export type Tally = { kept: number; skipped: number; updated: number; errors: string[]; inputTokens: number; outputTokens: number };
export const newTally = (): Tally => ({ kept: 0, skipped: 0, updated: 0, errors: [], inputTokens: 0, outputTokens: 0 });

function keys() {
  const anthropic = cleanKey(process.env.ANTHROPIC_API_KEY);
  const gemini = cleanKey(process.env.GEMINI_API_KEY);
  if (!anthropic || !gemini) throw new Error("ANTHROPIC_API_KEY and GEMINI_API_KEY must be set on the Convex deployment.");
  return { anthropic, gemini };
}

/** Card writer → embedding → save. Marks the URL seen either way. */
export async function processPage(
  ctx: ActionCtx,
  tally: Tally,
  opts: { sourceId: string; tier: SourceTier; page: Page; listStatus?: string; replaces?: Id<"caItems">[] },
): Promise<void> {
  const { anthropic, gemini } = keys();
  try {
    const r = await writeCard(anthropic, opts.page);
    tally.inputTokens += r.inputTokens;
    tally.outputTokens += r.outputTokens;
    if (!r.keep) {
      tally.skipped++;
      await ctx.runMutation(internal.library.data.markSeen, { url: opts.page.url, sourceId: opts.sourceId, kept: false, reason: r.reason.slice(0, 200) });
      return;
    }
    if (tooOld(r.card.publishedOn, r.card.kind)) {
      tally.skipped++;
      await ctx.runMutation(internal.library.data.markSeen, { url: opts.page.url, sourceId: opts.sourceId, kept: false, reason: `older than ${KEEP_MONTHS} months` });
      return;
    }
    const [embedding] = await embed(gemini, [embedTextOf(opts.page.title, r.card)], "document");
    await ctx.runMutation(internal.library.data.insertItem, {
      sourceId: opts.sourceId,
      sourceTier: opts.tier,
      url: opts.page.url,
      title: opts.page.title.slice(0, 400),
      publishedOn: r.card.publishedOn,
      kind: r.card.kind,
      gist: r.card.gist || undefined,
      summary: r.card.summary,
      keyFacts: r.card.keyFacts,
      status: r.card.status,
      trackKey: r.card.trackKey,
      trackName: r.card.trackName,
      paper: r.card.paper,
      domainId: r.card.domainId,
      topicId: r.card.topicId,
      subtopicId: r.card.subtopicId,
      angle: r.card.angle,
      listStatus: opts.listStatus,
      embedding,
      model: r.model,
      promptVersion: LIBRARY_PROMPT_VERSION,
      replaces: opts.replaces,
    });
    if (opts.replaces?.length) tally.updated++;
    else tally.kept++;
    await ctx.runMutation(internal.library.data.markSeen, { url: opts.page.url, sourceId: opts.sourceId, kept: true });
  } catch (err) {
    tally.errors.push(`${opts.page.url}: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`);
  }
}

export async function unseen(ctx: ActionCtx, urls: string[]): Promise<Set<string>> {
  const seen = new Set<string>(await ctx.runQuery(internal.library.data.seenUrls, { urls }));
  return new Set(urls.filter((u) => !seen.has(u)));
}

export async function log(ctx: ActionCtx, sourceId: string, startedAt: number, listed: number, newItems: number, t: Tally) {
  await ctx.runMutation(internal.library.data.logRun, { sourceId, startedAt, listed, newItems, ...t });
  return { listed, new: newItems, kept: t.kept, skipped: t.skipped, updated: t.updated, errors: t.errors };
}

/** Canonical PIB release URL for a PRID. */
const pibUrl = (prid: string | number) => `https://www.pib.gov.in/PressReleasePage.aspx?PRID=${prid}`;

async function pibPages(ids: string[]): Promise<{ prid: string; page: Page | null; reason?: string }[]> {
  return await pool(ids, 8, async (prid) => {
    try {
      const parsed = parsePibPage(await fetchText(pibUrl(prid)));
      if (!parsed || !parsed.title) return { prid, page: null, reason: "no release on page" };
      if (!parsed.english || !parsed.delhi) return { prid, page: null, reason: "not an English Delhi release" };
      return { prid, page: { url: pibUrl(prid), title: parsed.title, text: parsed.text, publishedOn: parsed.publishedOn, sourceName: "Press Information Bureau" } };
    } catch (err) {
      return { prid, page: null, reason: err instanceof Error ? err.message.slice(0, 120) : "fetch failed" };
    }
  });
}

// ---------- jobs ----------

/** PIB English (Delhi) releases from the RSS feed. Runs every 2 hours. */
export const runPib = internalAction({
  args: {},
  handler: async (ctx) => {
    const startedAt = Date.now();
    const src = sourceById("pib")!;
    const items = parseRss(await fetchText(src.url));
    const prids = items.map((i) => i.link.match(/PRID=(\d+)/i)?.[1]).filter((x): x is string => !!x);
    const fresh = await unseen(ctx, prids.map(pibUrl));
    const todo = prids.filter((p) => fresh.has(pibUrl(p)));
    const tally = newTally();
    const pages = await pibPages(todo);
    for (const p of pages) if (!p.page) await ctx.runMutation(internal.library.data.markSeen, { url: pibUrl(p.prid), sourceId: "pib", kept: false, reason: p.reason });
    await pool(pages.filter((p) => p.page), CONCURRENCY, (p) => processPage(ctx, tally, { sourceId: "pib", tier: src.tier, page: p.page! }));
    return await log(ctx, "pib", startedAt, prids.length, todo.length, tally);
  },
});

/**
 * Walk PIB release ids downwards to fill the library with past months.
 * Handles 150 ids per run and schedules the next run until `count` ids are done.
 */
export const backfillPib = internalAction({
  args: { fromPrid: v.number(), count: v.number(), auto: v.optional(v.boolean()) },
  handler: async (ctx, { fromPrid, count, auto }) => {
    const startedAt = Date.now();
    const step = Math.min(150, count);
    const ids = Array.from({ length: step }, (_, i) => String(fromPrid - i));
    const fresh = await unseen(ctx, ids.map(pibUrl));
    const todo = ids.filter((p) => fresh.has(pibUrl(p)));
    const tally = newTally();
    const pages = await pibPages(todo);
    for (const p of pages) if (!p.page) await ctx.runMutation(internal.library.data.markSeen, { url: pibUrl(p.prid), sourceId: "pib", kept: false, reason: p.reason });
    await pool(pages.filter((p) => p.page), CONCURRENCY, (p) => processPage(ctx, tally, { sourceId: "pib", tier: "official", page: p.page! }));
    // Automatic backfill stops for good once it reaches releases older than the window.
    const cutoff = new Date(Date.now() - BACKFILL_MONTHS * 30.5 * 86_400_000).toISOString().slice(0, 10);
    const reachedEnd = pages.some((p) => p.page?.publishedOn && p.page.publishedOn < cutoff);
    if (auto && reachedEnd) await ctx.runMutation(internal.library.data.setState, { key: "pib_backfill", num: -1 });
    else if (count > step) await ctx.scheduler.runAfter(0, internal.library.intake.backfillPib, { fromPrid: fromPrid - step, count: count - step, auto });
    return await log(ctx, "pib_backfill", startedAt, ids.length, pages.filter((p) => p.page).length, tally);
  },
});

/** How far back the automatic PIB backfill goes. */
const BACKFILL_MONTHS = 12;
/** Release ids walked per night by the automatic backfill. */
const BACKFILL_PER_NIGHT = 1500;

/**
 * Nightly: fills past PIB releases, 1,500 ids a night, going back from the
 * newest release the live feed has seen, until it reaches 12 months back.
 */
export const autoBackfillPib = internalAction({
  args: {},
  handler: async (ctx): Promise<{ done?: boolean; waiting?: string; from?: number }> => {
    const state: { at: number; num?: number } | null = await ctx.runQuery(internal.library.data.getState, { key: "pib_backfill" });
    if (state?.num === -1) return { done: true };
    const start: number = state?.num ?? (await ctx.runQuery(internal.library.data.maxPibPrid, {}));
    if (!start) return { waiting: "no PIB release seen yet" };
    await ctx.runMutation(internal.library.data.setState, { key: "pib_backfill", num: start - BACKFILL_PER_NIGHT });
    await ctx.scheduler.runAfter(0, internal.library.intake.backfillPib, { fromPrid: start, count: BACKFILL_PER_NIGHT, auto: true });
    return { from: start };
  },
});

const RBI_ROUTINE =
  /money market operations|auction|result of|redemption price|weekly statistical|reference rate|treasury bills|dated securities|state government securities|cut-off|underwriting|lending and deposit rates|penalty on|imposes monetary penalty|cancels? (the )?certificate of registration|directions under section 35a|surrender(s|ed)? (of )?(the )?certificate/i;

/** RBI press releases (the RSS item already has the full text). Daily. */
export const runRbi = internalAction({
  args: {},
  handler: async (ctx) => {
    const startedAt = Date.now();
    const src = sourceById("rbi")!;
    const items = parseRss(await fetchText(src.url));
    const fresh = await unseen(ctx, items.map((i) => i.link));
    const todo = items.filter((i) => fresh.has(i.link));
    const tally = newTally();
    const real: RssItem[] = [];
    for (const i of todo) {
      if (RBI_ROUTINE.test(i.title)) {
        tally.skipped++;
        await ctx.runMutation(internal.library.data.markSeen, { url: i.link, sourceId: "rbi", kept: false, reason: "routine market notice" });
      } else real.push(i);
    }
    await pool(real, CONCURRENCY, (i) =>
      processPage(ctx, tally, {
        sourceId: "rbi",
        tier: src.tier,
        page: { url: i.link, title: i.title, text: htmlToText(i.description ?? ""), publishedOn: toIsoDate(i.pubDate), sourceName: "Reserve Bank of India" },
      }),
    );
    return await log(ctx, "rbi", startedAt, items.length, todo.length, tally);
  },
});

/**
 * PRS Bill Track. New bills from the last two calendar years get a card; a
 * bill whose status on the list changed gets a fresh card that replaces the
 * old one, so a "passed" bill is never shown as "introduced". Daily.
 */
export const runPrsBills = internalAction({
  args: { sinceYear: v.optional(v.number()) },
  handler: async (ctx, { sinceYear }) => {
    const startedAt = Date.now();
    const src = sourceById("prs_bills")!;
    const minYear = sinceYear ?? new Date().getFullYear() - 2;
    const rows = parsePrsList(await fetchText(src.url)).filter((r) => {
      const y = Number(r.url.match(/-(\d{4})$/)?.[1] ?? 0);
      return y >= minYear;
    });
    const cards = await ctx.runQuery(internal.library.data.prsCards, {});
    const byUrl = new Map<string, { _id: Id<"caItems">; listStatus?: string }[]>();
    for (const c of cards) byUrl.set(c.url, [...(byUrl.get(c.url) ?? []), c]);
    const fresh = await unseen(ctx, rows.map((r) => r.url));
    const work = rows
      .map((r) => {
        const existing = byUrl.get(r.url) ?? [];
        if (existing.length && existing.every((c) => c.listStatus === r.status)) return null;
        // Seen and skipped earlier, status unchanged since: nothing to do.
        if (!existing.length && !fresh.has(r.url)) return null;
        return { row: r, replaces: existing.map((c) => c._id) };
      })
      .filter((x): x is { row: PrsListRow; replaces: Id<"caItems">[] } => x !== null);
    const batch = work.slice(0, PER_RUN);
    const tally = newTally();
    await pool(batch, CONCURRENCY, async ({ row, replaces }) => {
      try {
        const bill = parsePrsBill(await fetchText(row.url));
        const header = [
          `Bill: ${row.title}`,
          bill.ministry ? `Ministry: ${bill.ministry}` : "",
          `Status on PRS list: ${row.status}`,
          bill.timeline.length ? `Timeline: ${bill.timeline.join("; ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        await processPage(ctx, tally, {
          sourceId: "prs_bills",
          tier: src.tier,
          page: { url: row.url, title: row.title, text: `${header}\n\n${bill.text}`, publishedOn: bill.lastDate, sourceName: "PRS Legislative Research" },
          listStatus: row.status,
          replaces: replaces.length ? replaces : undefined,
        });
      } catch (err) {
        tally.errors.push(`${row.url}: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`);
      }
    });
    if (work.length > batch.length) await ctx.scheduler.runAfter(0, internal.library.intake.runPrsBills, { sinceYear: minYear });
    return await log(ctx, "prs_bills", startedAt, rows.length, batch.length, tally);
  },
});

/** Add specific web pages by hand (year-end reviews, summaries). */
export const ingestUrls = internalAction({
  args: { urls: v.array(v.string()), sourceId: v.optional(v.string()), force: v.optional(v.boolean()) },
  handler: async (ctx, { urls, sourceId, force }) => {
    const startedAt = Date.now();
    const sid = sourceId ?? "manual";
    // Known sources have a fixed tier; anything else (e.g. research_findings) is tiered by host.
    const fixedTier = sourceById(sid)?.tier;
    const fresh = force ? new Set(urls) : await unseen(ctx, urls);
    const tally = newTally();
    await pool(
      urls.filter((u) => fresh.has(u)),
      CONCURRENCY,
      async (url) => {
        try {
          const html = await fetchText(url);
          const pib = parsePibPage(html);
          const title = pib?.title || htmlToText(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? url);
          const text = pib?.text || htmlToText(html.match(/<body[\s\S]*<\/body>/i)?.[0] ?? html);
          await processPage(ctx, tally, { sourceId: sid, tier: fixedTier ?? tierOfHost(url), page: { url, title, text, publishedOn: pib?.publishedOn, sourceName: sourceById(sid)?.name ?? new URL(url).hostname } });
        } catch (err) {
          tally.errors.push(`${url}: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`);
        }
      },
    );
    return await log(ctx, sid, startedAt, urls.length, fresh.size, tally);
  },
});

/** Add text you already have (for example copied from a PDF summary). */
export const ingestText = internalAction({
  args: { url: v.string(), title: v.string(), text: v.string(), publishedOn: v.optional(v.string()), sourceId: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const startedAt = Date.now();
    const sid = a.sourceId ?? "manual";
    const src = sourceById(sid);
    const tally = newTally();
    await processPage(ctx, tally, { sourceId: sid, tier: src?.tier ?? "official", page: { url: a.url, title: a.title, text: a.text, publishedOn: a.publishedOn, sourceName: src?.name ?? "added by hand" } });
    return await log(ctx, sid, startedAt, 1, 1, tally);
  },
});

/** Split long text into parts of about `size` characters at paragraph breaks. */
export function chunkText(text: string, size = 7000): string[] {
  const paras = text.split(/\n+/);
  const out: string[] = [];
  let cur = "";
  for (const p of paras) {
    if (cur.length + p.length + 1 > size && cur.length > 0) {
      out.push(cur);
      cur = "";
    }
    if (p.length > size) {
      for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size));
    } else cur += (cur ? "\n" : "") + p;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/**
 * A long document (Vision monthly booklet, Economic Survey or Budget summary,
 * a report summary): split into parts, one card per item in each part.
 * Runs 4 parts per action and hands the rest to the next run.
 */
export const ingestDocument = internalAction({
  args: { url: v.string(), title: v.string(), text: v.string(), sourceId: v.string(), publishedOn: v.optional(v.string()), force: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    if (!a.force && (await unseen(ctx, [a.url])).size === 0) return { skipped: "document already ingested" };
    const chunks = chunkText(a.text);
    await ctx.runMutation(internal.library.data.markSeen, { url: a.url, sourceId: a.sourceId, kept: true });
    await ctx.scheduler.runAfter(0, internal.library.intake.ingestDocumentParts, { url: a.url, title: a.title, chunks, from: 0, sourceId: a.sourceId, publishedOn: a.publishedOn });
    return { parts: chunks.length };
  },
});

export const ingestDocumentParts = internalAction({
  args: { url: v.string(), title: v.string(), chunks: v.array(v.string()), from: v.number(), sourceId: v.string(), publishedOn: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const startedAt = Date.now();
    const { anthropic, gemini } = keys();
    const src = sourceById(a.sourceId);
    const tier = src?.tier ?? tierOfHost(a.url);
    const tally = newTally();
    const parts = a.chunks.slice(a.from, a.from + 4);
    await pool(parts.map((chunk, i) => ({ chunk, idx: a.from + i })), 4, async ({ chunk, idx }) => {
      try {
        const r = await writeDocumentCards(anthropic, { title: a.title, chunk, sourceName: src?.name ?? a.title, publishedOn: a.publishedOn, part: `${idx + 1} of ${a.chunks.length}` });
        tally.inputTokens += r.inputTokens;
        tally.outputTokens += r.outputTokens;
        const cards = r.cards.filter((c) => !tooOld(c.publishedOn, c.kind));
        tally.skipped += r.cards.length - cards.length;
        const vectors = await embed(gemini, cards.map((c) => embedTextOf(c.title, c)), "document");
        for (const [j, c] of cards.entries()) {
          await ctx.runMutation(internal.library.data.insertItem, {
            sourceId: a.sourceId,
            sourceTier: tier,
            url: `${a.url}#part-${idx + 1}-${j + 1}`,
            title: c.title.slice(0, 400),
            publishedOn: c.publishedOn,
            kind: c.kind,
            gist: c.gist || undefined,
            summary: c.summary,
            keyFacts: c.keyFacts,
            status: c.status,
            trackKey: c.trackKey,
            trackName: c.trackName,
            paper: c.paper,
            domainId: c.domainId,
            topicId: c.topicId,
            subtopicId: c.subtopicId,
            angle: c.angle,
            embedding: vectors[j],
            model: r.model,
            promptVersion: LIBRARY_PROMPT_VERSION,
          });
          tally.kept++;
        }
      } catch (err) {
        tally.errors.push(`part ${idx + 1}: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`);
      }
    });
    const next = a.from + parts.length;
    if (next < a.chunks.length) await ctx.scheduler.runAfter(0, internal.library.intake.ingestDocumentParts, { ...a, from: next });
    return await log(ctx, a.sourceId, startedAt, a.chunks.length, parts.length, tally);
  },
});
