"use node";

/**
 * Weekly source sweep: for each of the 68 current affairs subtopics, a short
 * web search over that subtopic's trusted sites finds what is new, and every
 * new page becomes a card (or a skip) through the same card writer as PIB.
 *
 * One group of subjects runs each day (see WEEKLY_GROUPS and convex/crons.ts).
 * A subtopic's first sweep looks back 12 months, so the library fills itself;
 * after that each sweep covers the days since the last one.
 * Every Sunday, each GS paper also gets a "major reports" sweep if its last
 * one was more than ~3 months ago.
 *
 *   npx convex run library/discovery:runGroup '{"group": "polity_governance"}'
 *   npx convex run library/discovery:sweepSubtopic '{"subtopicId": "economy.banking"}'
 */
import Anthropic from "@anthropic-ai/sdk";
import { v } from "convex/values";
import { internalAction, type ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { ANGLE_LABELS, CORE_SOURCES, TAXONOMY } from "../evaluation/currentAffairsTaxonomy";
import { librarySubtopics } from "./hierarchy";
import { cleanKey } from "./extract";
import { fetchText, htmlToText, log, newTally, pool, processPage, unseen } from "./intake";
import { libraryBudget, tierOfHost } from "./sources";
import { parseRss } from "./intake";

const DEFAULT_DISCOVERY_MODEL = "claude-sonnet-5-5";
const BOOTSTRAP_SEARCHES = 6;
const BOOTSTRAP_SEARCHES_LEAN = 3;
const MAX_PAGES_BOOTSTRAP = 25;
const MAX_PAGES_BOOTSTRAP_LEAN = 12;

/**
 * Static subtopics: no sweeps (their exam content doesn't change month to month).
 * Anything new on them (anniversaries, ASI finds) still arrives through PIB,
 * the headlines job and the Vision monthly booklet.
 */
export const STATIC_SUBTOPICS = new Set(["history.ancient_medieval", "history.modern", "history.post_independence", "history.world"]);
const REPORT_SWEEP_DAYS = 85;

/** Which subjects sweep on which day (crons.ts schedules one group per weekday). */
export const WEEKLY_GROUPS: Record<string, string[]> = {
  gs1: ["art_culture", "history", "society", "geography"],
  polity_governance: ["polity", "governance"],
  ir_ethics: ["ir", "ethics"],
  economy_agriculture: ["economy", "agriculture"],
  environment_disaster: ["environment", "disaster"],
  science_security: ["science_tech", "internal_security"],
};

/**
 * The ~50 sites the sweeps search, per subject (top official, research and
 * reputed news sources). PIB, PRS and RBI are not here: their feeds already
 * bring every release in. Niche reports are left to the Vision monthly booklet
 * and the headlines job. The Hindu and Indian Express block automated readers.
 */
export const EXTRA_SOURCES: Record<string, string[]> = {
  art_culture: ["indiaculture.gov.in", "asi.nic.in", "unesco.org"],
  history: ["indiaculture.gov.in", "asi.nic.in"],
  society: ["mospi.gov.in", "wcd.gov.in", "unfpa.org", "livemint.com"],
  geography: ["mausam.imd.gov.in", "isro.gov.in", "downtoearth.org.in"],
  polity: ["sansad.in", "sci.gov.in", "scobserver.in", "livelaw.in", "eci.gov.in", "prsindia.org"],
  governance: ["niti.gov.in", "cag.gov.in", "mospi.gov.in", "who.int", "livemint.com"],
  ir: ["mea.gov.in", "orfonline.org", "carnegieindia.org", "un.org", "bbc.com", "reuters.com"],
  ethics: ["cvc.gov.in", "darpg.gov.in", "livemint.com"],
  economy: ["rbi.org.in", "finmin.nic.in", "sebi.gov.in", "mospi.gov.in", "imf.org", "worldbank.org", "livemint.com", "business-standard.com", "economictimes.indiatimes.com"],
  agriculture: ["agriwelfare.gov.in", "icar.org.in", "fao.org", "downtoearth.org.in"],
  environment: ["moef.gov.in", "unep.org", "ipcc.ch", "cseindia.org", "ceew.in", "downtoearth.org.in"],
  disaster: ["ndma.gov.in", "mausam.imd.gov.in", "undrr.org", "downtoearth.org.in"],
  science_tech: ["isro.gov.in", "dst.gov.in", "meity.gov.in", "icmr.gov.in", "livemint.com"],
  internal_security: ["mha.gov.in", "nia.gov.in", "unodc.org", "manoharparrikaridsa.org"],
};

function topicOf(subtopicId: string): string {
  return subtopicId.split(".")[0];
}

function sitesFor(subtopicId: string): string[] {
  return EXTRA_SOURCES[topicOf(subtopicId)] ?? [];
}

type Sweep = { label: string; brief: string; sites: string[]; sinceDays: number; maxSearches: number; maxPages: number };

/** Runs a few web searches over the given sites and returns the result pages (not yet seen). */
async function searchForPages(apiKey: string, sweep: Sweep): Promise<{ pages: { url: string; title: string; pageAge?: string }[]; searches: number; inputTokens: number; outputTokens: number; refused: string[] }> {
  const model = process.env.DISCOVERY_MODEL || DEFAULT_DISCOVERY_MODEL;
  const client = new Anthropic({ apiKey });
  const since = new Date(Date.now() - sweep.sinceDays * 86_400_000).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const system = `You find new developments for a current affairs library used by UPSC Civil Services Mains students. Today is ${today}.
Search the web for developments on the area below that were published between ${since} and today. Run up to ${sweep.maxSearches} searches: one per angle, most important angles first. Make each query specific (name the body, law, scheme, report or event type, and the month and year), not generic. Prefer official and research sources. Do not answer from memory and do not summarise: when your searches are done, reply with the single word DONE.`;
  let allowed = sweep.sites;
  const refused: string[] = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const msg = await client.messages.create({
        model,
        max_tokens: 4000,
        output_config: { effort: "low" },
        system,
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: sweep.maxSearches, allowed_domains: allowed }],
        messages: [{ role: "user", content: `AREA: ${sweep.label}\n${sweep.brief}` }],
      } as Anthropic.MessageCreateParamsNonStreaming);
      const pages = new Map<string, { url: string; title: string; pageAge?: string }>();
      for (const block of msg.content as unknown as { type: string; content?: unknown }[]) {
        if (block.type !== "web_search_tool_result" || !Array.isArray(block.content)) continue;
        for (const r of block.content as { type: string; url?: string; title?: string; page_age?: string | null }[]) {
          if (r.type === "web_search_result" && r.url && !pages.has(r.url)) pages.set(r.url, { url: r.url, title: r.title ?? "", pageAge: r.page_age ?? undefined });
        }
      }
      return {
        pages: [...pages.values()],
        searches: msg.usage.server_tool_use?.web_search_requests ?? 0,
        inputTokens: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0),
        outputTokens: msg.usage.output_tokens,
        refused,
      };
    } catch (err) {
      // Some sites block Anthropic's crawler; the API names them. Drop them and retry.
      const text = err instanceof Error ? err.message : String(err);
      const match = text.match(/domains are not accessible[^[]*\[([^\]]*)\]/);
      if (!match) throw err;
      const blocked = [...match[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2]);
      if (blocked.length === 0) throw err;
      refused.push(...blocked);
      allowed = allowed.filter((d) => !blocked.includes(d));
      if (allowed.length === 0) throw new Error("None of the sites can be searched.");
    }
  }
  throw new Error("Too many blocked sites.");
}

/** Search, then fetch and card each new page. */
async function runSweep(ctx: ActionCtx, sourceId: string, sweep: Sweep) {
  const startedAt = Date.now();
  const apiKey = cleanKey(process.env.ANTHROPIC_API_KEY);
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY must be set.");
  const tally = newTally();
  const found = await searchForPages(apiKey, sweep);
  tally.inputTokens += found.inputTokens;
  tally.outputTokens += found.outputTokens;
  if (found.refused.length) tally.errors.push(`blocked sites: ${found.refused.join(", ")}`);
  const fresh = await unseen(ctx, found.pages.map((p) => p.url));
  const todo = found.pages.filter((p) => fresh.has(p.url) && !/\.pdf($|\?)/i.test(p.url)).slice(0, sweep.maxPages);
  await pool(todo, 4, async (p) => {
    try {
      const html = await fetchText(p.url);
      const text = htmlToText(html.match(/<body[\s\S]*<\/body>/i)?.[0] ?? html);
      if (text.length < 400) {
        tally.skipped++;
        await ctx.runMutation(internal.library.data.markSeen, { url: p.url, sourceId, kept: false, reason: "page too short or needs a browser" });
        return;
      }
      const host = new URL(p.url).hostname.replace(/^www\./, "");
      await processPage(ctx, tally, {
        sourceId,
        tier: tierOfHost(p.url),
        page: { url: p.url, title: p.title || host, text, sourceName: host },
      });
    } catch (err) {
      tally.errors.push(`${p.url}: ${err instanceof Error ? err.message.slice(0, 150) : String(err)}`);
    }
  });
  return { ...(await log(ctx, sourceId, startedAt, found.pages.length, todo.length, tally)), searches: found.searches };
}

/** One subtopic's sweep. 12 months back the first time, then since the last sweep. */
export const sweepSubtopic = internalAction({
  args: { subtopicId: v.string(), queue: v.optional(v.array(v.string())) },
  handler: async (ctx, { subtopicId, queue }) => {
    const st = librarySubtopics().find((s) => s.id === subtopicId);
    let result: unknown = null;
    if (st) {
      const key = `sweep:${subtopicId}`;
      const last = await ctx.runQuery(internal.library.data.getState, { key });
      const first = !last;
      const sinceDays = first ? libraryBudget().firstSweepDays : Math.min(35, Math.ceil((Date.now() - last.at) / 86_400_000) + 2);
      const budget = libraryBudget();
      const lean = budget.name !== "full";
      try {
        result = await runSweep(ctx, "sweep", {
          label: `${st.paper} > ${st.topic} > ${st.label}`,
          brief: `Angles to cover (most important first): ${st.angles.map((a) => ANGLE_LABELS[a]).join("; ")}.`,
          sites: sitesFor(subtopicId),
          sinceDays,
          maxSearches: first ? (lean ? BOOTSTRAP_SEARCHES_LEAN : BOOTSTRAP_SEARCHES) : budget.sweepSearches,
          maxPages: first ? (lean ? MAX_PAGES_BOOTSTRAP_LEAN : MAX_PAGES_BOOTSTRAP) : budget.sweepPages,
        });
        await ctx.runMutation(internal.library.data.setState, { key });
      } catch (err) {
        console.error(`Sweep of ${subtopicId} failed`, err);
      }
    }
    // Next subtopic in its own run, so no single run nears Convex's 10-minute limit.
    if (queue && queue.length) await ctx.scheduler.runAfter(0, internal.library.discovery.sweepSubtopic, { subtopicId: queue[0], queue: queue.slice(1) });
    return result;
  },
});

/** Start the sweep for one weekday group (all its subtopics, one after another). */
export const runGroup = internalAction({
  args: { group: v.string() },
  handler: async (ctx, { group }) => {
    const topics = WEEKLY_GROUPS[group];
    if (!topics) throw new Error(`Unknown group ${group}. Groups: ${Object.keys(WEEKLY_GROUPS).join(", ")}`);
    // How often each group is swept depends on LIBRARY_BUDGET (see sources.ts).
    const budget = libraryBudget();
    if (budget.sweepEveryWeeks === null) return { group, skipped: `sweeps are off (budget ${budget.name})` };
    const week = Math.floor(Date.now() / (7 * 86_400_000));
    const dueWeek = week % budget.sweepEveryWeeks === 0;
    let ids = librarySubtopics()
      .filter((s) => topics.includes(topicOf(s.id)) && !STATIC_SUBTOPICS.has(s.id))
      .map((s) => s.id);
    if (!dueWeek && !budget.firstSweepCatchUp) return { group, skipped: `runs every ${budget.sweepEveryWeeks} weeks (budget ${budget.name})` };
    if (!dueWeek) {
      // Off-week: only subtopics never swept yet (their first 12-month fill shouldn't wait).
      const never: string[] = [];
      for (const id of ids) if (!(await ctx.runQuery(internal.library.data.getState, { key: `sweep:${id}` }))) never.push(id);
      ids = never;
      if (ids.length === 0) return { group, skipped: `runs every ${budget.sweepEveryWeeks} weeks (budget ${budget.name})` };
    }
    if (ids.length) await ctx.scheduler.runAfter(0, internal.library.discovery.sweepSubtopic, { subtopicId: ids[0], queue: ids.slice(1) });
    return { group, subtopics: ids.length };
  },
});

/**
 * Major reports, indices and surveys for one GS paper (the big ones UPSC
 * answers cite). Runs from the Sunday cron when the last one is ~3 months old.
 */
export const sweepReports = internalAction({
  args: { paper: v.string(), force: v.optional(v.boolean()), queue: v.optional(v.array(v.string())) },
  handler: async (ctx, { paper, force, queue }) => {
    const p = TAXONOMY.find((x) => x.id === paper);
    let result: unknown = null;
    if (p) {
      const key = `reports:${paper}`;
      const last = await ctx.runQuery(internal.library.data.getState, { key });
      const due = force || !last || Date.now() - last.at > REPORT_SWEEP_DAYS * 86_400_000;
      if (due) {
        const sites = [...new Set(p.topics.flatMap((t) => EXTRA_SOURCES[t.id] ?? []))];
        try {
          result = await runSweep(ctx, "reports", {
            label: `${p.id}: ${p.label}`,
            brief: `Find the major reports, indices, surveys and official data released in this period that a UPSC Mains answer on these subjects would cite (${p.topics.map((t) => t.label).join(", ")}): national surveys, ministry and regulator reports, international reports and indices (UN bodies, World Bank, IMF, WHO, IPCC and similar), and landmark committee reports and court judgments. One search per subject.`,
            sites: sites.slice(0, 60),
            sinceDays: last ? 100 : libraryBudget().firstSweepDays,
            maxSearches: 8,
            maxPages: 30,
          });
          await ctx.runMutation(internal.library.data.setState, { key });
        } catch (err) {
          console.error(`Reports sweep for ${paper} failed`, err);
        }
      }
    }
    if (queue && queue.length) await ctx.scheduler.runAfter(0, internal.library.discovery.sweepReports, { paper: queue[0], queue: queue.slice(1), force });
    return result;
  },
});

export const sweepAllReports = internalAction({
  args: { force: v.optional(v.boolean()) },
  handler: async (ctx, { force }) => {
    if (!force && !libraryBudget().reportSweeps) return;
    await ctx.scheduler.runAfter(0, internal.library.discovery.sweepReports, { paper: "GS1", queue: ["GS2", "GS3", "GS4"], force });
  },
});

/**
 * Public news headlines (RSS) used only to spot what is in the news. For the
 * most UPSC-relevant headlines, the search runs on official and research sites
 * only, and cards are written from the pages found there; a headline with no
 * official page gives no card. News article text is never read or stored.
 */
export const HEADLINE_FEEDS = [
  "https://www.thehindu.com/news/national/feeder/default.rss",
  "https://www.thehindu.com/business/Economy/feeder/default.rss",
  "https://www.thehindu.com/sci-tech/energy-and-environment/feeder/default.rss",
  "https://indianexpress.com/section/india/feed/",
  "https://indianexpress.com/section/explained/feed/",
];

export const runHeadlines = internalAction({
  args: {},
  handler: async (ctx) => {
    const budget = libraryBudget();
    if (!budget.headlines) return { skipped: "headlines are off for this budget" };
    const day = Math.floor(Date.now() / 86_400_000);
    if (day % budget.headlinesEveryDays !== 0) return { skipped: `headlines run every ${budget.headlinesEveryDays} days (budget ${budget.name})` };
    const titles: string[] = [];
    const errors: string[] = [];
    for (const url of HEADLINE_FEEDS) {
      try {
        for (const item of parseRss(await fetchText(url)).slice(0, 25)) titles.push(item.title);
      } catch (err) {
        errors.push(`${url}: ${err instanceof Error ? err.message.slice(0, 100) : String(err)}`);
      }
    }
    if (titles.length === 0) return { errors };
    const sites = [
      ...new Set([...CORE_SOURCES, ...Object.values(EXTRA_SOURCES).flat()].filter((d) => {
        const t = tierOfHost(d);
        return t === "official" || t === "research";
      })),
    ].slice(0, 100);
    const result = await runSweep(ctx, "headlines", {
      label: "Today's news, traced to official sources",
      brief: `Headlines from the last day (for spotting topics only):\n${[...new Set(titles)].map((t) => `- ${t}`).join("\n")}\n\nPick the headlines a UPSC Mains answer could use (policy, law, scheme, data, report, judgment, institution, international agreement, major event; skip crime, politics-as-usual, celebrity and local news). For each one you pick, search for the ORIGINAL official or research source (the press release, bill, judgment, report or data page), not another news story. One search per headline, most important first.`,
      sites,
      sinceDays: budget.headlinesEveryDays + 2,
      maxSearches: budget.headlineSearches,
      maxPages: budget.headlineSearches * 2,
    });
    return { ...result, feedErrors: errors };
  },
});
