/**
 * Where the current affairs library gets its items, subject by subject, and
 * how often each source is read.
 *
 * `live: true` sources have an intake job in convex/library/intake.ts and a
 * schedule in convex/crons.ts. The rest are the plan for later phases: they
 * are listed here so the whole source map lives in one place, and switch on
 * one at a time once the first pipeline passes the blind test.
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

  // ---- Phase 2: reference material (loaded once a year, plus updates) ----
  {
    id: "prs_budget_survey",
    name: "PRS summaries of the Union Budget and Economic Survey",
    tier: "research",
    subjects: ["economy"],
    method: "manual",
    url: "https://prsindia.org/budgets/parliament",
    schedule: "every February, after the Budget",
    live: false,
  },
  {
    id: "landmark_judgments",
    name: "Landmark Supreme Court judgments (one-line holding, year, Article)",
    tier: "official",
    subjects: ["polity", "governance", "ethics"],
    method: "manual",
    url: "https://www.sci.gov.in",
    schedule: "once, then new landmark rulings as they come",
    live: false,
  },
  {
    id: "nfhs_reports",
    name: "Big national surveys (NFHS, PLFS, HCES, ISFR, SRS)",
    tier: "official",
    subjects: ["governance", "society", "economy", "environment"],
    method: "manual",
    url: "",
    schedule: "when a new round is released",
    live: false,
  },
  {
    id: "vision_monthly",
    name: "Vision IAS monthly current affairs booklet",
    tier: "coaching",
    subjects: ["polity", "governance", "economy", "ir", "environment", "science_tech", "internal_security", "society", "art_culture", "disaster", "ethics"],
    method: "pdf",
    url: "https://visionias.in/current-affairs/downloads/monthly-current-affairs-workbook",
    schedule: "monthly on the 15th (needs a browser, so it runs as a GitHub Action, not in Convex)",
    live: false,
    note: "Rewritten in our own words; marked coaching; an official card on the same item always wins.",
  },

  // ---- Phase 3: other subjects ----
  { id: "mea", name: "Ministry of External Affairs: bilateral documents and briefings", tier: "official", subjects: ["ir"], method: "listing", url: "https://www.mea.gov.in", schedule: "daily", live: false },
  { id: "moefcc", name: "Environment ministry and its bodies (MoEFCC, CPCB, FSI)", tier: "official", subjects: ["environment"], method: "listing", url: "https://moef.gov.in", schedule: "every 3 days", live: false },
  { id: "ndma", name: "NDMA and IMD (disasters, heatwaves, cyclones)", tier: "official", subjects: ["disaster", "geography"], method: "listing", url: "https://ndma.gov.in", schedule: "every 3 days", live: false },
  { id: "isro_dst", name: "ISRO, DST and DBT", tier: "official", subjects: ["science_tech"], method: "listing", url: "https://www.isro.gov.in", schedule: "every 3 days", live: false },
  { id: "mha", name: "Home ministry (internal security, border management)", tier: "official", subjects: ["internal_security"], method: "listing", url: "https://www.mha.gov.in", schedule: "weekly", live: false },
  { id: "un_reports", name: "Major global reports (UNEP, IPCC, UNDP HDR, World Bank, IMF WEO)", tier: "research", subjects: ["environment", "economy", "ir", "society"], method: "manual", url: "", schedule: "every 3 months: check what came out, load the summaries", live: false },
  { id: "sc_judgments", name: "Supreme Court recent judgments", tier: "official", subjects: ["polity", "governance"], method: "listing", url: "https://www.sci.gov.in", schedule: "every 3 days", live: false },
];

export function sourceById(id: string): SourceDef | undefined {
  return SOURCES.find((s) => s.id === id);
}
