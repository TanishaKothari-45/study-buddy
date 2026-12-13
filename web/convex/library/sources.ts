/**
 * Where the current affairs library gets its items, subject by subject, and
 * how often each source is read.
 *
 * Every source here is live: intake jobs are in convex/library/intake.ts and
 * discovery.ts, schedules in convex/crons.ts (Vision: a GitHub Action).
 * To add a site for a subject, add it to EXTRA_SOURCES in discovery.ts.
 *
 * Tier decides which card wins when two cover the same thing:
 * official (government, regulators, courts, Parliament) > research
 * (PRS, think tanks, UN bodies) > news > coaching.
 */

export type SourceTier = "official" | "research" | "news" | "coaching";

export type SourceDef = {
  id: string;
  name: string;
  tier: SourceTier;
  /** Subjects (current affairs topic ids) this source mainly serves. */
  subjects: string[];
  /** How the intake reads it. */
  method: "rss" | "listing" | "pdf" | "manual";
  url: string;
  /** Human-readable schedule; the real one is in convex/crons.ts. */
  schedule: string;
  live: boolean;
  note?: string;
};

export const SOURCES: SourceDef[] = [
  // ---- Phase 1: live (polity, governance, economy) ----
  {
    id: "pib",
    name: "Press Information Bureau (English, Delhi)",
    tier: "official",
    subjects: ["polity", "governance", "economy", "agriculture", "science_tech", "environment", "ir", "internal_security", "disaster"],
    method: "rss",
    url: "https://www.pib.gov.in/RssMain.aspx?ModId=6&reg=3&lang=1",
    schedule: "every 2 hours (the feed shows only the latest 20 releases)",
    live: true,
    note: "Most releases are ceremonies or visits; the tagger skips those.",
  },
  {
    id: "prs_bills",
    name: "PRS Legislative Research: Bill Track",
    tier: "research",
    subjects: ["polity", "governance", "economy"],
    method: "listing",
    url: "https://prsindia.org/billtrack",
    schedule: "daily; a bill is re-read whenever its status on the list changes",
    live: true,
    note: "The status timeline (introduced, passed, lapsed) is read straight from the page, not by a model.",
  },
  {
    id: "rbi",
    name: "Reserve Bank of India press releases",
    tier: "official",
    subjects: ["economy"],
    method: "rss",
    url: "https://www.rbi.org.in/pressreleases_rss.xml",
    schedule: "daily",
    live: true,
    note: "Routine auctions and money market notes are dropped by title before any model call.",
  },
  {
    id: "manual",
    name: "Pages added by hand (Economic Survey and Budget summaries, year-end reviews)",
    tier: "official",
    subjects: [],
    method: "manual",
    url: "",
    schedule: "when added: npx convex run library/intake:ingestUrls",
    live: true,
  },

  // ---- Every subject: weekly sweep of trusted sites (library/discovery.ts) ----
  {
    id: "sweep",
    name: "Weekly sweep of each subtopic's trusted sites (68 subtopics, one group of subjects a day)",
    tier: "official",
    subjects: ["art_culture", "history", "society", "geography", "polity", "governance", "ir", "ethics", "economy", "agriculture", "environment", "disaster", "science_tech", "internal_security"],
    method: "listing",
    url: "",
    schedule: "Sun GS1 · Mon polity+governance · Tue IR+ethics · Wed economy+agriculture · Thu environment+disaster · Fri S&T+security (all 3:30 AM IST next day); first sweep of a subtopic looks back 12 months",
    live: true,
    note: "Sites per subtopic: evaluation/currentAffairsTaxonomy.ts plus EXTRA_SOURCES in discovery.ts. Tier is set per page from its site (tierOfHost).",
  },
  {
    id: "reports",
    name: "Major reports, indices, surveys, landmark judgments (per GS paper)",
    tier: "official",
    subjects: [],
    method: "listing",
    url: "",
    schedule: "Saturdays, for each paper whose last report sweep is ~3 months old (first run looks back 12 months)",
    live: true,
  },
  {
    id: "vision_monthly",
    name: "Vision IAS monthly current affairs booklet",
    tier: "coaching",
    subjects: ["polity", "governance", "economy", "ir", "environment", "science_tech", "internal_security", "society", "art_culture", "disaster", "ethics"],
    method: "pdf",
    url: "https://visionias.in/current-affairs/downloads/monthly-current-affairs-workbook",
    schedule: "monthly on the 15th, GitHub Action (needs a browser); needs the CONVEX_DEPLOY_KEY repository secret",
    live: true,
    note: "Rewritten in our own words; marked coaching; an official card on the same item always wins.",
  },
  {
    id: "prs_budget_survey",
    name: "Economic Survey and Union Budget summaries (PRS, PIB highlights)",
    tier: "research",
    subjects: ["economy"],
    method: "manual",
    url: "https://prsindia.org/budgets/parliament",
    schedule: "every February: library/intake:ingestDocument with the summary text (the reports sweep also picks up PIB highlights)",
    live: true,
  },
];

export function sourceById(id: string): SourceDef | undefined {
  return SOURCES.find((s) => s.id === id);
}

const COACHING = ["visionias.in", "drishtiias.com", "insightsonindia.com", "iasbaba.com", "forumias.com", "nextias.com", "byjus.com", "testbook.com", "jagranjosh.com", "adda247.com", "civilsdaily.com", "shankariasparliament.com", "vajiramandravi.com", "studyiq.com", "pwonlyias.com"];
const RESEARCH = ["prsindia.org", "asercentre.org", "adrindia.org", "accountabilityindia.in", "orfonline.org", "idsa.in", "manoharparrikaridsa.org", "carnegieindia.org", "cseindia.org", "ceew.in", "teriin.org", "icrier.org", "nipfp.org.in", "brookings.edu", "iea.org", "icimod.org", "scobserver.in", "gatewayhouse.in"];
const NEWS = ["downtoearth.org.in", "livelaw.in", "barandbench.com", "thehindu.com", "indianexpress.com", "livemint.com", "business-standard.com", "economictimes.indiatimes.com", "bbc.com", "reuters.com", "theprint.in", "newsonair.gov.in", "ddnews.gov.in"];

/** Source tier for a page, from its host. */
export function tierOfHost(urlOrHost: string): SourceTier {
  let host = urlOrHost;
  try {
    host = new URL(urlOrHost).hostname;
  } catch {
    // already a host
  }
  host = host.toLowerCase().replace(/^www\./, "");
  const is = (list: string[]) => list.some((d) => host === d || host.endsWith(`.${d}`));
  if (is(COACHING)) return "coaching";
  if (is(NEWS)) return "news";
  if (is(RESEARCH)) return "research";
  if (/\.(gov\.in|nic\.in|gov|int)$/.test(host) || /(^|\.)(un\.org|unep\.org|ipcc\.ch|worldbank\.org|imf\.org|wto\.org|fao\.org|unesco\.org|undp\.org|oecd\.org|wmo\.int|who\.int|rbi\.org\.in|sebi\.gov\.in|sansad\.in|eci\.gov\.in|isro\.gov\.in)$/.test(host))
    return "official";
  return "news";
}

/**
 * One switch for what the library spends (LIBRARY_BUDGET env, default "lean"):
 * - minimal: fixed feeds only (PIB, PRS, RBI, Vision); no Sonnet searching. ~₹800/month.
 * - lean (fills slowly: first sweeps on the normal 4-week turn, 3 months back; PIB history 6 months, 400 ids a night): + headlines traced to official sites every other day (4 searches), a
 *   sweep of every non-static subtopic every 4 weeks (2 searches each, top ~50
 *   sites), 3 judged answers a night, Opus spot-check of 2 every other week.
 *   ~₹1.2-1.5k/month.
 * - full: weekly sweeps (3 searches), daily headlines (8), 20 reviews a night. ~₹4-5k/month.
 * LIBRARY_SWEEP_EVERY_WEEKS and LIBRARY_REVIEWS_PER_NIGHT override the budget's values.
 */
export type Budget = "minimal" | "lean" | "full";
export type BudgetSettings = {
  sweepEveryWeeks: number | null;
  sweepSearches: number;
  sweepPages: number;
  headlines: boolean;
  headlinesEveryDays: number;
  headlineSearches: number;
  reviewsPerNight: number;
  spotChecks: number;
  spotCheckEveryWeeks: number;
  reportSweeps: boolean;
  /** First fill: how far back a subtopic's first sweep looks, and whether never-swept subtopics jump the 4-week queue. */
  firstSweepDays: number;
  firstSweepCatchUp: boolean;
  /** PIB history: release ids checked a night, and how many months back to go. */
  pibBackfillPerNight: number;
  pibBackfillMonths: number;
};
export function libraryBudget(): { name: Budget } & BudgetSettings {
  const raw = (process.env.LIBRARY_BUDGET ?? "lean").trim().toLowerCase();
  const name: Budget = raw === "minimal" || raw === "full" ? raw : "lean";
  const lean: BudgetSettings = {
    sweepEveryWeeks: 4,
    sweepSearches: 2,
    sweepPages: 10,
    headlines: true,
    headlinesEveryDays: 2,
    headlineSearches: 4,
    reviewsPerNight: 3,
    spotChecks: 2,
    spotCheckEveryWeeks: 2,
    reportSweeps: true,
    // Fill slowly while there are few users: the first sweep of a subtopic waits for its
    // normal 4-weekly turn and looks back 3 months; past PIB releases trickle in.
    firstSweepDays: 90,
    firstSweepCatchUp: false,
    pibBackfillPerNight: 400,
    pibBackfillMonths: 6,
  };
  const base: BudgetSettings =
    name === "minimal"
      ? { ...lean, sweepEveryWeeks: null, headlines: false, reportSweeps: false }
      : name === "full"
        ? { sweepEveryWeeks: 1, sweepSearches: 3, sweepPages: 15, headlines: true, headlinesEveryDays: 1, headlineSearches: 8, reviewsPerNight: 20, spotChecks: 3, spotCheckEveryWeeks: 1, reportSweeps: true, firstSweepDays: 365, firstSweepCatchUp: true, pibBackfillPerNight: 1500, pibBackfillMonths: 12 }
        : lean;
  const every = Number(process.env.LIBRARY_SWEEP_EVERY_WEEKS);
  const reviews = Number(process.env.LIBRARY_REVIEWS_PER_NIGHT);
  return {
    name,
    ...base,
    sweepEveryWeeks: every > 0 ? every : base.sweepEveryWeeks,
    reviewsPerNight: reviews > 0 ? reviews : base.reviewsPerNight,
  };
}
