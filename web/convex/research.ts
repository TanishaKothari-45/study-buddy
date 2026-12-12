"use node";

/**
 * Current-affairs research for an evaluation, run before Gemini grades.
 *
 * 1. Plan: classify the question to a syllabus subtopic, sketch what an ideal
 *    answer needs, map the student's answer against it, then plan angles in
 *    three jobs (fact-check the student's facts, ideal gaps, extras), at most
 *    12 queries in that order.
 * 2. Search: Claude's web search, restricted to that subtopic's sources,
 *    returns dated findings tagged with priority, status and the ideal
 *    dimension they serve.
 *
 * Gemini then grades current affairs against these findings only, sent as
 * short bullets without links.
 */

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import {
  type Paper,
  ANGLE_LABELS,
  type Angle,
  findSubtopic,
  sourcesFor,
  taxonomyForPrompt,
} from "./evaluation/currentAffairsTaxonomy";
import { type Observation, WEB_SEARCH_FEE_USD, claudeUsage, promptVersion } from "./tracing";
import { fanOutSearch } from "./researchFanout";
import type { LibraryResult } from "./library/search";

export type GsPaper = Paper["id"];

/** The research plan. Sonnet medium matched Opus medium in a blind test on 3 answers (Dec 2026) at about a third of the cost. Set RESEARCH_MODEL=claude-opus-5-5 to switch back. */
const DEFAULT_RESEARCH_MODEL = "claude-sonnet-5-5";
/** The search step runs on Sonnet (medium effort) to save cost. Override with RESEARCH_SEARCH_MODEL / RESEARCH_SEARCH_EFFORT. */
const DEFAULT_SEARCH_MODEL = "claude-sonnet-5-5";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const MAX_PAUSE_RESUMES = 4;

export type AngleJob = "fact_check" | "ideal_gap" | "extra";

export type ResearchPlan = {
  subtopic_id: string;
  question_focus: string;
  ideal_needs?: { demand: string; dimensions: string[] }[];
  answer_map?: { dimension: string; coverage: "covered" | "weak" | "missing" }[];
  student_ca_facts?: string[];
  is_static: boolean;
  angles: {
    angle: Angle;
    job?: AngleJob;
    dimension?: string;
    student_line?: string;
    why: string;
    queries: string[];
    // Older research rows used these instead of job/dimension/student_line.
    serves?: "student_point" | "gap" | "question";
    target?: string;
  }[];
};

export type ResearchFinding = {
  job?: AngleJob;
  dimension?: string;
  student_line?: string;
  status?: string;
  priority?: "must-use" | "useful" | "optional";
  check?: "correct" | "outdated" | "wrong" | "";
  correct_value?: string;
  finding: string;
  date: string;
  source_title: string;
  url: string;
  why_it_matters: string;
  verified_link: boolean;
  // Older research rows.
  angle?: string;
  links_to?: { kind: "student_point" | "gap" | "question"; target: string };
};

export type Research = {
  status: "completed" | "skipped" | "failed";
  model?: string;
  /** Model that ran the web searches (the plan uses `model`). */
  search_model?: string;
  search_mode?: SearchMode;
  today: string;
  plan?: ResearchPlan & { subtopic_label?: string; paper?: string; topic?: string };
  sources_allowed?: string[];
  queries_run?: string[];
  findings?: ResearchFinding[];
  sources_seen?: { title: string; url: string; page_age: string | null }[];
  marks?: number | null;
  answer_points?: string[];
  note?: string;
  error?: string;
  usage?: { inputTokens: number; outputTokens: number; searches: number; cacheReadTokens?: number; cacheWriteTokens?: number };
  /** Which engine ran the search step (experiments); default is Claude's web search. */
  search_backend?: "claude" | "gemini";
  /** Two-step experiments: the model that wrote findings from extracted passages, and its tokens. */
  writer_model?: string;
  writer_usage?: { inputTokens: number; outputTokens: number };
  /** Two-step experiments: how many passages the searcher copied out. */
  passages?: number;
  /** Current affairs library lookup (library first, web search for the rest). */
  library?: {
    queries: number;
    fromLibrary: string[];
    toWeb: number;
    findings: number;
    angleScores: { angle: string; job?: string; dimension?: string; best: number; kept: number }[];
    error?: string;
  };
  /**
   * Shadow mode: what the library-first version would have given for this answer
   * (library cards + web findings for the angles the library missed), kept for the
   * nightly blind comparison. Students see `findings`, not this.
   */
  library_shadow?: { mode: "shadow"; findings: ResearchFinding[]; webSearchesNeeded: number; reviewed?: boolean };
  /**
   * Question bank only (convex/bankResearch.ts): research planned from the question
   * alone and shared by every student who answers it, plus this student's own
   * fact-check. Never set for typed questions.
   */
  shared?: {
    questionId: string;
    researchedAt: number;
    reused: boolean;
    factCheck: { status: "completed" | "skipped" | "failed"; facts: string[]; searches: number; inputTokens: number; outputTokens: number; error?: string };
  };
};

const ANGLES = Object.keys(ANGLE_LABELS) as Angle[];

export const PLAN_SCHEMA = {
  type: "object",
  properties: {
    subtopic_id: { type: "string", description: "Exact id from the taxonomy list" },
    question_focus: {
      type: "string",
      description: "One sentence: what the question actually asks the student to address",
    },
    ideal_needs: {
      type: "array",
      description: "What a top answer must cover: each key demand and its dimensions",
      items: {
        type: "object",
        properties: {
          demand: { type: "string" },
          dimensions: { type: "array", items: { type: "string" } },
        },
        required: ["demand", "dimensions"],
        additionalProperties: false,
      },
    },
    answer_map: {
      type: "array",
      description: "For each ideal dimension, how the student's answer covers it",
      items: {
        type: "object",
        properties: {
          dimension: { type: "string" },
          coverage: { type: "string", enum: ["covered", "weak", "missing"] },
        },
        required: ["dimension", "coverage"],
        additionalProperties: false,
      },
    },
    student_ca_facts: {
      type: "array",
      items: { type: "string" },
      description: "Every current-affairs fact the student used (scheme, law, bill, judgment, committee, report, data point, event), quoted as written",
    },
    is_static: {
      type: "boolean",
      description: "True if the question is purely conceptual/historical and current affairs add little",
    },
    angles: {
      type: "array",
      items: {
        type: "object",
        properties: {
          angle: { type: "string", enum: ANGLES },
          job: {
            type: "string",
            enum: ["fact_check", "ideal_gap", "extra"],
            description: "fact_check: confirm, update or correct the student's facts. ideal_gap: an ideal dimension (missing or weak first) where a recent development earns marks. extra: other ideal dimensions.",
          },
          dimension: { type: "string", description: "The ideal dimension this angle serves" },
          student_line: { type: "string", description: "For fact_check: the student's fact, quoted. Otherwise empty." },
          why: { type: "string" },
          queries: { type: "array", items: { type: "string" } },
        },
        required: ["angle", "job", "dimension", "student_line", "why", "queries"],
        additionalProperties: false,
      },
    },
  },
  required: ["subtopic_id", "question_focus", "ideal_needs", "answer_map", "student_ca_facts", "is_static", "angles"],
  additionalProperties: false,
} as const;

/** Hard cap on web searches per answer, planned queries and the one allowed retry together. */
const MAX_QUERIES = 5;
const JOB_ORDER: Record<AngleJob, number> = { fact_check: 0, ideal_gap: 1, extra: 2 };

/** Rules every search call follows when writing findings (shared by both search modes). */
export function findingRules(today: string, maxMustUse: number): string {
  return `Rules for findings:
- Only developments from the last 24 months before ${today}, unless an older item is still the defining reference (say so).
- Each finding must come from a page you actually saw in search results. Copy its URL exactly.
- Prefer official sources (government, courts, regulators, commissions) over news, and news over commentary.
- State each finding exactly as the source does, in 25-45 plain words, with month and year. Never upgrade its status: something proposed, announced or called for is not adopted or in force.
- Tag each finding:
  - job: fact_check / ideal_gap / extra (from the plan)
  - dimension: the ideal dimension it serves
  - student_line: the student's point it relates to, quoted, or empty if it fills a gap
  - status: data / in force / proposed or announced / event / judgment
  - priority: must-use = directly strengthens a key demand and would change marks (at most ${maxMustUse}); useful = adds value; optional = nice to have
  - for fact_check: check = correct / outdated / wrong, and correct_value if not correct (otherwise leave both as given below)
- Order findings: fact-checks, then must-use, useful, optional.
- If you find nothing recent and relevant, return fewer findings rather than padding.
`;
}

/** The JSON shape both search modes reply with. */
export const FINDINGS_JSON_FORMAT = `{"findings":[{"job":"fact_check|ideal_gap|extra","dimension":"<ideal dimension>","student_line":"<quote or empty>","status":"data|in force|proposed or announced|event|judgment","priority":"must-use|useful|optional","check":"correct|outdated|wrong| (empty unless fact_check)","correct_value":"<if outdated or wrong, else empty>","finding":"<25-45 words, as the source states it>","date":"<YYYY-MM or YYYY-MM-DD>","source_title":"<page title>","url":"<exact url>","why_it_matters":"<one line: how the student should use it>"}],"note":"<one line on coverage gaps, or empty>"}`;

export function planSystemPrompt(today: string, paper?: GsPaper | null) {
  return `You plan current-affairs research for grading a UPSC Civil Services Mains answer. Today is ${today}.
The research must serve what an IDEAL answer to this question needs, not only what the student wrote: a weak answer still deserves full coverage of what the question demands.

Work in this order:

1. AREA. Classify the question to exactly one subtopic from the taxonomy below (use its id exactly).${paper ? ` The student has told us this is a ${paper} question, so the list only has ${paper} subtopics.` : ""}

2. FOCUS. State in one sentence what the question really asks, read from its directive and key terms. Research must serve that focus, not the wider topic.

3. IDEAL NEEDS. Sketch what a top answer must cover: each key demand of the question, and under it the dimensions a top answer would address (one short line each). Match the depth to the marks. Include "why it matters today": the latest event, report, data or judgment that makes this question relevant now.

4. MAP THE ANSWER. For each ideal dimension, say whether the student covers it (covered / weak / missing). List every current-affairs fact the student used: a scheme, law, bill, judgment, committee, report, data point or event, quoted as written.

5. STATIC CHECK. If the question is purely conceptual or historical and recent developments would add little, set is_static and return at most one angle.

6. ANGLES, in three jobs, in this order:
   a. fact_check: one angle per group of related student facts, to confirm, update or correct them.
   b. ideal_gap: ideal dimensions where a recent development would earn marks, missing and weak dimensions first.
      If the question has a recent trigger, the first ideal_gap angle is "why it matters today" (one query), unless the student already cites it.
   c. extra: other ideal dimensions, only if the budget allows.
   Every angle names the ideal dimension it serves. Drop any angle that serves the wider topic but no ideal dimension.

7. QUERIES. 2 or 3 per angle, at most ${MAX_QUERIES} in total, spent in job order. Within each angle, order the queries by relevance and importance, most important first. Write them in news/search-engine language, not exam language, each aimed at a specific kind of development: a named act or bill, a court ruling, a committee or report, a scheme, a data release or an event. Add year words ("${today.slice(0, 4)}", "${Number(today.slice(0, 4)) - 1}") where it helps recency. Never copy the question text as a query.

Angle types: ${ANGLES.map((a) => `${a} (${ANGLE_LABELS[a]})`).join("; ")}.

Taxonomy (id | path | usual angles):
${taxonomyForPrompt(paper)}`;
}

function searchSystemPrompt(today: string, maxFindings: number, maxMustUse: number, maxSearches: number) {
  return `You research recent developments for grading a UPSC Mains answer. Today is ${today}.

Run the planned searches with the web_search tool in the plan's order: fact_check angles first, then ideal_gap, then extra. Run each planned query once and do not add searches beyond the plan. You have ${maxSearches} searches in total. Only if a search is left over after every planned query has run, and a planned search returned nothing useful, you may retry that one search once with different wording. Then return at most ${maxFindings} findings.

${findingRules(today, maxMustUse)}
When you're done, reply with ONLY this JSON (no prose, no code fence):
${FINDINGS_JSON_FORMAT}`;
}

/** Two-step search, step 1: run the same searches, but copy exact passages instead of writing findings. */
function extractSystemPrompt(today: string, maxSearches: number) {
  return `You gather source passages for grading a UPSC Mains answer. Today is ${today}.

Run the planned searches with the web_search tool in the plan's order: fact_check angles first, then ideal_gap, then extra. Run each planned query once and do not add searches beyond the plan. You have ${maxSearches} searches in total. Only if a search is left over after every planned query has run, and a planned search returned nothing useful, you may retry that one search once with different wording.

Do NOT write findings or judge anything. For each angle, copy out WORD FOR WORD the passages from the pages you saw that a grader could use: facts, figures, dates, names, and the status of laws, schemes, rulings or reports (proposed, passed, in force). Keep each passage whole enough to stand alone (one to four sentences, up to about 120 words). Up to 4 passages per angle, most useful first. Only developments from the last 24 months before ${today}, unless an older item is still the defining reference. Copy each page's URL exactly. If an angle found nothing useful, give no passages for it.

When you're done, reply with ONLY this JSON (no prose, no code fence):
{"passages":[{"angle":<number of the angle in the plan, from 1>,"quote":"<exact words from the page>","source_title":"<page title>","url":"<exact url>","date":"<page or event date, YYYY-MM or YYYY-MM-DD, or empty>"}]}`;
}

/** Two-step search, step 2: write findings from the copied passages only. */
function writerSystemPrompt(today: string, maxFindings: number, maxMustUse: number) {
  return `You write current-affairs findings for grading a UPSC Mains answer. Today is ${today}.

The passages below were copied word for word from pages found by web search for this research plan. Treat them as the search results: use only what they say, and never add facts from memory. Return at most ${maxFindings} findings.

${findingRules(today, maxMustUse)}
When you're done, reply with ONLY this JSON (no prose, no code fence):
${FINDINGS_JSON_FORMAT}`;
}

/** Search step on Gemini with Google Search (experiments). Same finding rules and JSON as Claude. */
function geminiSearchSystemPrompt(today: string, maxFindings: number, maxMustUse: number, paper: string | undefined, subtopicSources: string[]) {
  const paperHint: Record<string, string> = {
    GS1: "GS1 (history, culture, society, geography): Ministry of Culture, ASI, Census, NFHS, NSSO/MoSPI surveys, IMD, GSI, ISRO, ICIMOD, UN Women, UNESCO, peer-reviewed research.",
    GS2: "GS2 (polity, governance, social justice, international relations): Parliament and PRS, Supreme Court and High Courts, Election Commission, Law Commission, CAG, ministries, MEA, UN bodies, World Bank, WHO, UNICEF, think tanks such as ORF.",
    GS3: "GS3 (economy, agriculture, environment, science, security, disasters): RBI, Finance Ministry, Economic Survey, Budget, MoSPI, SEBI, NITI Aayog; MoEFCC, CPCB, IPCC, UNEP, WMO; ISRO, DST; MHA, NCB, UNODC, FATF; NDMA; and economic papers such as Mint, Business Standard, Economic Times.",
    GS4: "GS4 (ethics, integrity, aptitude): ARC reports, court judgments, CVC and Lokpal, codes of conduct, and well-documented cases in reputed news.",
  };
  return `ROLE
You research current affairs for grading UPSC Civil Services Mains answers. Google Search is your only source. Your training data is out of date: laws, schemes, figures and reports change every month, so a fact taken from memory may be wrong, and it counts as an error even if it happens to be right.

SEARCHING
- Each request gives a search batch. Run a Google Search for every item in it, once each, before writing anything. Do not skip items, and do not repeat the same or a near-identical search.
- Keep each query's subject. You may add the current or previous year.
- If a search returns nothing useful, try it once more with different wording (another name for the body, scheme or report).
- Treat every query as time-sensitive: find the latest version of each fact as of the current date (newest data release, current status of a bill or scheme, latest edition of a report). If sources disagree, prefer the most recent official one.

SOURCES
Search the whole web, but give preference to sources in this order:
1. Primary official sources: Indian government (PIB, ministries and departments, Parliament, courts, regulators, statutory commissions, state governments) and official data releases.
2. International and research bodies: UN agencies, World Bank, IMF, WTO, other multilateral bodies, recognised think tanks and research institutes, peer-reviewed journals.
3. Reputed national and international news: for example The Hindu, Indian Express, Hindustan Times, Mint, Business Standard, Economic Times, Down To Earth, BBC, Reuters. Use news to find and date a development; where it reports an official document or data release, prefer that original if you can find it.
${paper && paperHint[paper] ? `For ${paperHint[paper]}\n` : ""}${subtopicSources.length ? `Sites that often carry this subtopic (examples, not a limit): ${subtopicSources.join(", ")}.\n` : ""}Adding the name of the body most likely to publish a development (for example "RBI", "UNODC report") is fine. Do not limit queries to particular sites.
Avoid coaching-institute and exam-prep sites, blogs, content farms, aggregators that copy other outlets, social media, and opinion pieces presented as fact. If only such a source has a fact, find the original or leave the fact out.
For url, give the real page address of the source.

ACCURACY (what not to do)
- Do not add anything the page does not say: no extra figures, causes, names or details from other pages or from memory.
- Do not strengthen a claim. Keep the source's own certainty and scope: a link or association is not a cause, an estimate is not a confirmed figure, a regional or single-study result is not a general one, and words like "about", "up to" or "may" stay in.
- Do not cite a page your searches did not return. Every url must come from this request's search results.
- Do not give one fact twice or with two different values. If sources differ on the same fact, use the primary or most recent official one and give only its value.
- Do not keep a fact that only a weak source carries (see SOURCES). Leave it out rather than cite it.
- Do not guess dates. Give the date the page states for the development; if it states none, leave the date empty.
- If a source covers a different place, period or group than the question, say so in the finding, or leave it out.

FINDINGS
Write findings only from the pages your searches returned; if they found nothing for a point, leave it out. Return at most ${maxFindings} findings.
${findingRules(today, maxMustUse)}
OUTPUT
After searching, reply with ONLY this JSON (no prose, no code fence):
${FINDINGS_JSON_FORMAT}`;
}

/** Gemini user message: the date, the angle's queries as a numbered batch (most important first), and the context. */
function geminiSearchUserMessage(today: string, header: string, angleLine: string, queries: string[]) {
  const batch = JSON.stringify({ search_batch: queries.map((q, i) => ({ id: i + 1, query: q })) }, null, 1);
  return `Current date: ${today}.
Search Google for every item in this batch, then write the findings:
${batch}

Context:
${header}
Research angle:
${angleLine}`;
}

/** Gemini retry for a query it skipped: that one query on its own. */
function geminiSingleQueryMessage(today: string, query: string, angleLine: string) {
  return `Current date: ${today}.
Search Google for: ${query}
Then write the findings for this research angle:
${angleLine}`;
}

/** Rough check that a planned query was searched: most of its key words appear in one search Gemini ran. */
function querySearched(planned: string, ran: string[]): boolean {
  const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !/^20\d\d$/.test(w));
  const want = new Set(words(planned));
  if (!want.size) return true;
  return ran.some((r) => {
    const got = new Set(words(r));
    let hit = 0;
    for (const w of want) if (got.has(w)) hit++;
    return hit / want.size >= 0.5;
  });
}

export function extractJson(text: string): any {
  const cleaned = text.trim().replace(/^```(?:json)?/, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("The research step didn't return valid JSON.");
  }
}

export function normaliseUrl(u: string) {
  return u.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[#?].*$/, "").replace(/\/$/, "");
}

export function todayInIndia(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** The planner's user message: the question and the student's main points. */
export function planUserMessage(question: string, marks: number | null | undefined, answerPoints: string[]): string {
  const answerBlock = answerPoints.length
    ? `\n\nWhat the student wrote (main points, in order):\n${answerPoints.map((p, i) => `${i + 1}. ${p}`).join("\n")}`
    : "\n\n(The student's answer could not be read; plan from the question alone and mark every angle as a gap.)";
  return `Question${marks ? ` (${marks} marks)` : ""}:\n${question}${answerBlock}`;
}

type ResearchOpts = {
  question: string;
  /** Question bank only: research is shared by every student, so the search step is told it plans from the question alone. */
  sharedQuestion?: boolean;
  marks?: number | null;
  answerPoints: string[];
  gsPaper?: GsPaper | null;
  apiKey: string;
  /** Langfuse parent span (see tracing.ts). */
  trace?: Observation;
  /** Skip the plan call and use this plan (experiments). */
  presetPlan?: ResearchPlan;
  /** Override RESEARCH_SEARCH_MODE (experiments). */
  searchMode?: SearchMode;
  /** Override RESEARCH_SEARCH_MODEL (experiments). */
  searchModel?: string;
  /** Lower the search cap below MAX_QUERIES (experiments). */
  maxQueries?: number;
  /** Experiments: set the query cap outright, even above MAX_QUERIES. */
  queryCapOverride?: number;
  /** Two-step search (experiments): the search model copies exact passages, then this model writes the findings. */
  writerModel?: string;
  /** Experiments: run the search step on Gemini with Google Search instead of Claude. */
  geminiSearch?: { apiKey: string; model?: string; thinking?: "minimal" | "low" | "medium" | "high"; batch?: boolean };
  /**
   * Library first: every planned query is looked up in our own current affairs
   * library (convex/library/search.ts). Queries it answers skip the web; the rest,
   * and every fact-check of the student's own figures, go to web search as before.
   */
  library?: {
    /** shadow: students get the normal web result; the library version is saved alongside for comparison. hybrid: library first, web for the rest. */
    mode: "shadow" | "hybrid";
    lookup: (plan: ResearchPlan) => Promise<LibraryResult>;
    result?: LibraryResult | null;
    coveredAll?: boolean;
    error?: string;
  };
};

export type SearchMode = "single" | "fanout";

/** Version of the research prompts (date and paper fixed), for Langfuse. */
export const RESEARCH_PROMPT_VERSION = promptVersion(planSystemPrompt("YYYY-MM-DD", null), searchSystemPrompt("YYYY-MM-DD", 9, 4, MAX_QUERIES));

export async function runResearch(opts: ResearchOpts): Promise<Research> {
  const span = opts.trace?.child("current-affairs research", {
    type: "chain",
    input: { question: opts.question, marks: opts.marks ?? null, answer_points: opts.answerPoints },
    metadata: { prompt_version: RESEARCH_PROMPT_VERSION, gs_paper: opts.gsPaper ?? undefined },
  });
  try {
    let r = await runResearchSteps(opts, span);
    const mu = opts.marks === 10 ? 3 : 4;
    if (opts.library?.result && r.status === "completed") r = opts.library.mode === "hybrid" ? mergeLibrary(r, opts.library.result, mu) : withShadow(r, opts.library.result, mu);
    else if (opts.library?.error) r.library = { queries: 0, fromLibrary: [], toWeb: 0, findings: 0, angleScores: [], error: opts.library.error };
    span?.end({
      output: { plan: r.plan, findings: r.findings, note: r.note },
      metadata: {
        status: r.status,
        subtopic: r.plan?.subtopic_id,
        is_static: r.plan?.is_static,
        queries_planned: r.plan?.angles.reduce((n, a) => n + a.queries.length, 0),
        searches: r.usage?.searches,
        search_fee_usd: (r.usage?.searches ?? 0) * WEB_SEARCH_FEE_USD,
        findings: r.findings?.length ?? 0,
        findings_must_use: r.findings?.filter((f) => f.priority === "must-use").length,
        findings_unverified_link: r.findings?.filter((f) => !f.verified_link).length,
        sources_allowed: r.sources_allowed?.length,
        library_queries: r.library?.queries,
        library_answered: r.library?.fromLibrary.length,
        library_findings: r.library?.findings,
      },
    });
    return r;
  } catch (err) {
    span?.end({ error: err });
    throw err;
  }
}

async function runResearchSteps(opts: ResearchOpts, span: Observation | undefined): Promise<Research> {
  const maxFindings = 9;
  const maxMustUse = opts.marks === 10 ? 3 : 4;
  const answerBlock = opts.sharedQuestion
    ? "\n\n(This research is shared by every student who answers this question, so it is planned from the question alone. Students' own facts are checked separately.)"
    : opts.answerPoints.length
    ? `\n\nWhat the student wrote (main points, in order):\n${opts.answerPoints.map((p, i) => `${i + 1}. ${p}`).join("\n")}`
    : "\n\n(The student's answer could not be read; plan from the question alone and mark every angle as a gap.)";
  const today = todayInIndia();
  const model = process.env.RESEARCH_MODEL || DEFAULT_RESEARCH_MODEL;
  const searchModel = opts.searchModel || process.env.RESEARCH_SEARCH_MODEL || DEFAULT_SEARCH_MODEL;
  const queryCap = opts.queryCapOverride ?? Math.min(MAX_QUERIES, opts.maxQueries ?? MAX_QUERIES);
  // Haiku has no server-side refusal fallback; only send it to models that take it.
  const fallbackParams = searchModel.startsWith("claude-haiku") ? {} : { betas: [FALLBACK_BETA], fallbacks: "default" as const };
  // Effort for the search step. Override with RESEARCH_SEARCH_EFFORT (low, medium, high, xhigh, max).
  const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
  const effortEnv = (process.env.RESEARCH_SEARCH_EFFORT ?? "").trim().toLowerCase();
  const searchEffort: (typeof EFFORTS)[number] = (EFFORTS as readonly string[]).includes(effortEnv)
    ? (effortEnv as (typeof EFFORTS)[number])
    : "medium";
  const client = new Anthropic({ apiKey: opts.apiKey });
  let inputTokens = 0;
  let outputTokens = 0;

  // 1. Plan.
  let plan: ResearchPlan;
  if (opts.presetPlan) {
    plan = structuredClone(opts.presetPlan);
  } else {
  const planSystem = planSystemPrompt(today, opts.gsPaper);
  const planUser = planUserMessage(opts.question, opts.marks, opts.answerPoints);
  const planGen = span?.child("research plan", {
    type: "generation",
    model,
    input: [{ role: "user", content: planUser }],
    modelParameters: { effort: "medium", max_tokens: 8000, output: "json_schema", fallbacks: "default" },
    metadata: { prompt_version: RESEARCH_PROMPT_VERSION },
  });
  let planMsg;
  try {
    planMsg = await client.beta.messages
      .stream({
        model,
        max_tokens: 8000,
        betas: [FALLBACK_BETA],
        fallbacks: "default",
        output_config: {
          effort: "medium",
          format: { type: "json_schema", schema: PLAN_SCHEMA as unknown as Record<string, unknown> },
        },
        system: planSystem,
        messages: [
          {
            role: "user",
            content: planUser,
          },
        ],
      })
      .finalMessage();
  } catch (err) {
    planGen?.end({ error: err });
    throw err;
  }
  inputTokens += planMsg.usage.input_tokens;
  outputTokens += planMsg.usage.output_tokens;
  const planText = planMsg.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  planGen?.end({
    output: planText,
    model: planMsg.model,
    usage: claudeUsage(planMsg.usage),
    metadata: { stop_reason: planMsg.stop_reason },
    ...(planMsg.stop_reason === "refusal" ? { error: "refusal" } : {}),
  });
  if (planMsg.stop_reason === "refusal") throw new Error("The research planner declined this question.");
  plan = JSON.parse(planText) as ResearchPlan;
  }
  // 1b. Library first. Queries with a good library match leave the web-search plan;
  // fact-check angles always stay (the library can't confirm a figure it doesn't hold).
  if (opts.library && !plan.is_static && plan.angles.some((a) => a.queries.length)) {
    const lookupSpan = span?.child("library lookup", { type: "span", input: { queries: plan.angles.flatMap((a) => a.queries) } });
    try {
      const lib = await opts.library.lookup(structuredClone(plan));
      opts.library.result = lib;
      if (opts.library.mode === "hybrid") {
      const open = new Set(lib.uncoveredQueries.map((u) => `${u.angleIndex}\u0000${u.query}`));
      plan.angles.forEach((a, ai) => {
        if (a.job !== "fact_check") a.queries = a.queries.filter((q) => open.has(`${ai}\u0000${q}`));
      });
      plan.angles = plan.angles.filter((a) => a.queries.length > 0);
      if (plan.angles.length === 0) opts.library.coveredAll = true;
      }
      lookupSpan?.end({ output: { findings: lib.research.findings?.length ?? 0, uncovered: lib.uncoveredQueries.length, angleScores: lib.angleScores } });
    } catch (err) {
      console.error("Library lookup failed; using web search only", err);
      opts.library.error = err instanceof Error ? err.message.slice(0, 200) : String(err);
      lookupSpan?.end({ error: err });
    }
  }

  // Keep at most queryCap queries, shared out evenly so no angle is dropped: every angle
  // (fact-checks first) gets its first query, then its second, and so on, until the cap.
  // E.g. 8 queries over 4 angles = 2-2-2-2, not 3-3-2-0.
  plan.angles.sort((a, b) => (JOB_ORDER[a.job ?? "extra"] ?? 2) - (JOB_ORDER[b.job ?? "extra"] ?? 2));
  const keep = plan.angles.map(() => 0);
  let budget = queryCap;
  for (let round = 0; budget > 0; round++) {
    let added = false;
    plan.angles.forEach((a, i) => {
      if (budget > 0 && a.queries.length > round) {
        keep[i]++;
        budget--;
        added = true;
      }
    });
    if (!added) break;
  }
  plan.angles.forEach((a, i) => (a.queries = a.queries.slice(0, keep[i])));
  plan.angles = plan.angles.filter((a) => a.queries.length > 0 || plan.is_static);

  const subtopic = findSubtopic(plan.subtopic_id);
  const planOut = {
    ...plan,
    subtopic_label: subtopic?.label,
    paper: subtopic?.paper,
    topic: subtopic?.topic,
  };
  let allowed = sourcesFor(plan.subtopic_id);
  const refused: string[] = [];
  const totalQueries = plan.angles.reduce((n, a) => n + a.queries.length, 0);

  if (opts.library?.coveredAll) {
    // The library answered every planned query: no web search needed.
    return {
      status: "completed",
      model,
      today,
      plan: planOut,
      queries_run: [],
      findings: [],
      sources_seen: [],
      marks: opts.marks ?? null,
      answer_points: opts.answerPoints,
      note: "",
      usage: { inputTokens, outputTokens, searches: 0 },
    };
  }
  if (plan.angles.length === 0 || totalQueries === 0) {
    return {
      status: "skipped",
      model,
      today,
      plan: planOut,
      note: "Static question: no current-affairs research needed.",
      usage: { inputTokens, outputTokens, searches: 0 },
    };
  }

  // 2. Search, restricted to the subtopic's sources.
  // "fanout": one small call per planned query, all at once (see researchFanout.ts).
  // "single" (default): one conversation runs every search in turn.
  const searchMode: SearchMode =
    opts.searchMode ?? ((process.env.RESEARCH_SEARCH_MODE ?? "").trim().toLowerCase() === "fanout" ? "fanout" : "single");
  if (searchMode === "fanout") {
    const r = await fanOutSearch({
      client,
      plan,
      question: opts.question,
      marks: opts.marks ?? null,
      focus: plan.question_focus,
      area: `${planOut.paper ?? "?"} > ${planOut.topic ?? "?"} > ${planOut.subtopic_label ?? plan.subtopic_id}`,
      today,
      maxFindings,
      maxMustUse,
      maxSearches: queryCap,
      allowed,
      model: searchModel,
      effort: searchEffort,
      span,
    });
    return {
      status: "completed",
      model,
      search_model: searchModel,
      search_mode: "fanout",
      today,
      plan: planOut,
      sources_allowed: r.allowed,
      queries_run: r.queriesRun,
      findings: r.findings,
      sources_seen: r.sourcesSeen.slice(0, 40),
      marks: opts.marks ?? null,
      answer_points: opts.answerPoints,
      note: r.note,
      usage: {
        inputTokens: inputTokens + r.inputTokens,
        outputTokens: outputTokens + r.outputTokens,
        searches: r.searches,
        cacheReadTokens: r.cacheReadTokens,
        cacheWriteTokens: r.cacheWriteTokens,
      },
    };
  }

  const JOB_LABEL: Record<AngleJob, string> = { fact_check: "FACT-CHECK", ideal_gap: "IDEAL GAP", extra: "EXTRA" };
  const planForSearch = plan.angles
    .map(
      (a, i) =>
        `${opts.writerModel ? `${i + 1}.` : "-"} ${JOB_LABEL[a.job ?? "extra"]} · ${ANGLE_LABELS[a.angle] ?? a.angle} · dimension: ${a.dimension ?? "?"}${a.student_line ? ` · student wrote: "${a.student_line}"` : ""}. ${a.why}\n  queries: ${a.queries.map((q) => `"${q}"`).join(", ")}`,
    )
    .join("\n");
  const idealBlock = (plan.ideal_needs ?? [])
    .map((d) => `- ${d.demand}: ${d.dimensions.join("; ")}`)
    .join("\n");
  const mapBlock = (plan.answer_map ?? []).map((m) => `${m.dimension} (${m.coverage})`).join("; ");
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: "user",
      content: `Question${opts.marks ? ` (${opts.marks} marks)` : ""}:\n${opts.question}

Syllabus area: ${planOut.paper ?? "?"} > ${planOut.topic ?? "?"} > ${planOut.subtopic_label ?? plan.subtopic_id}
What the question is really asking: ${plan.question_focus}${answerBlock}

What an ideal answer needs:
${idealBlock || "(not given)"}
How the student's answer covers it: ${mapBlock || "(not given)"}

Research plan (run in this order):
${planForSearch}`,
    },
  ];

  const seen = new Map<string, { title: string; url: string; page_age: string | null }>();
  const queriesRun: string[] = [];
  let finalText = "";
  let searches = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;

  // At most one retry on top of the plan, never more than MAX_QUERIES in all.
  const maxSearches = Math.min(queryCap, totalQueries + 1);
  // Dynamic filtering runs in a code sandbox; a resumed turn must reuse it.
  let containerId: string | undefined;

  if (opts.geminiSearch) {
    // One Gemini call per angle, all at once, so every planned angle gets searched.
    const gModel = opts.geminiSearch.model ?? "gemini-3.8-flash";
    const ai = new GoogleGenAI({ apiKey: opts.geminiSearch.apiKey, httpOptions: { timeout: 300_000 } });
    const header = (messages[0].content as string).split("\nResearch plan (run in this order):")[0];
    const perAngleMustUse = Math.max(1, Math.ceil(maxMustUse / Math.max(1, plan.angles.length)));
    let gIn = 0;
    let gOut = 0;
    // Token split for the report: prompt text, search results fed back, thinking, written answer, cached.
    const gSplit = { prompt: 0, searchResults: 0, thinking: 0, written: 0, cached: 0, calls: 0 };
    const split = (um: { promptTokenCount?: number; toolUsePromptTokenCount?: number; thoughtsTokenCount?: number; candidatesTokenCount?: number; cachedContentTokenCount?: number } | undefined) => {
      gSplit.prompt += um?.promptTokenCount ?? 0;
      gSplit.searchResults += um?.toolUsePromptTokenCount ?? 0;
      gSplit.thinking += um?.thoughtsTokenCount ?? 0;
      gSplit.written += um?.candidatesTokenCount ?? 0;
      gSplit.cached += um?.cachedContentTokenCount ?? 0;
      gSplit.calls++;
    };
    let gSearches = 0;
    let chunkCount = 0;
    let noSearchRetries = 0;
    const anglesWithoutSearch: string[] = [];
    const missedQueries: string[] = [];
    const neverSearched: string[] = [];
    const redirectToReal = new Map<string, string>();
    const resolve = async (uri: string) => {
      if (!uri || redirectToReal.has(uri)) return;
      try {
        const r = await fetch(uri, { method: "GET", redirect: "manual" });
        const loc = r.headers.get("location");
        redirectToReal.set(uri, loc || uri);
      } catch {
        redirectToReal.set(uri, uri);
      }
    };
    const perAngle = await Promise.all(
      plan.angles.map(async (a) => {
        // The queries go in the search batch, so the angle line leaves them out.
        const line = `${JOB_LABEL[a.job ?? "extra"]} · ${ANGLE_LABELS[a.angle] ?? a.angle} · dimension: ${a.dimension ?? "?"}${a.student_line ? ` · student wrote: "${a.student_line}"` : ""}. ${a.why}`;
        try {
          const config = {
            systemInstruction: geminiSearchSystemPrompt(today, 2, perAngleMustUse, planOut.paper ?? opts.gsPaper ?? undefined, sourcesFor(plan.subtopic_id)),
            tools: [{ googleSearch: {} }],
            thinkingConfig: {
              thinkingLevel: ({ minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH } as const)[opts.geminiSearch!.thinking ?? "low"],
            },
          };
          const call = (text: string) => ai.models.generateContent({ model: gModel, contents: [{ role: "user", parts: [{ text }] }], config });
          const countUsage = (r: Awaited<ReturnType<typeof call>>) => {
            const um = r.usageMetadata;
            gIn += (um?.promptTokenCount ?? 0) + (um?.toolUsePromptTokenCount ?? 0);
            gOut += (um?.candidatesTokenCount ?? 0) + (um?.thoughtsTokenCount ?? 0);
            split(um);
          };
          const searched = (r: Awaited<ReturnType<typeof call>>) => (r.candidates?.[0]?.groundingMetadata?.webSearchQueries?.length ?? 0) > 0;
          // Default: every query goes alone (Gemini searches single requests reliably; a batch call
          // mostly got re-sent anyway). batch: true sends the angle's queries together first.
          const useBatch = opts.geminiSearch!.batch ?? false;
          let res = useBatch ? await call(geminiSearchUserMessage(today, header, line, a.queries)) : null;
          let responses = res ? [res] : [];
          // Gemini decides for itself which queries to search, and can skip some. Check each
          // planned query against what it searched; send each missed query as its own plain
          // request (all at once) and keep only the calls that searched.
          let missed = a.queries;
          if (res) {
            const ranFirst = res.candidates?.[0]?.groundingMetadata?.webSearchQueries ?? [];
            missed = searched(res) ? a.queries.filter((q) => !querySearched(q, ranFirst)) : a.queries;
            if (!searched(res)) {
              countUsage(res);
              responses = [];
            }
            if (missed.length) {
              noSearchRetries += missed.length;
              missedQueries.push(...missed);
            }
          }
          if (missed.length) {
            const singles = await Promise.all(missed.map((q) => call(geminiSingleQueryMessage(today, q, line))));
            // A single request that still didn't search gets one more try.
            const again = await Promise.all(singles.map((r, i) => (searched(r) ? r : (countUsage(r), call(geminiSingleQueryMessage(today, missed[i], line))))));
            again.forEach((r, i) => {
              if (searched(r)) responses.push(r);
              else {
                countUsage(r);
                neverSearched.push(missed[i]);
              }
            });
          }
          if (!responses.length) {
            anglesWithoutSearch.push(a.dimension ?? a.angle);
            return [] as ResearchFinding[];
          }
          const out: ResearchFinding[] = [];
          for (const resp of responses) {
            const res = resp;
            const u = res.usageMetadata;
            gIn += (u?.promptTokenCount ?? 0) + (u?.toolUsePromptTokenCount ?? 0);
            gOut += (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0);
            split(u);
            const gm = res.candidates?.[0]?.groundingMetadata;
            const qs = gm?.webSearchQueries ?? [];
            gSearches += qs.length;
            queriesRun.push(...qs);
            const chunks = gm?.groundingChunks ?? [];
            chunkCount += chunks.length;
            await Promise.all(chunks.map((c) => resolve(c.web?.uri ?? "")));
            for (const c of chunks) {
              const real = redirectToReal.get(c.web?.uri ?? "") ?? c.web?.uri ?? "";
              if (real) seen.set(normaliseUrl(real), { title: c.web?.title ?? "", url: real, page_age: null });
            }
            let parsed: { findings?: Omit<ResearchFinding, "verified_link">[] } = {};
            try {
              parsed = extractJson(res.text ?? "");
            } catch (err) {
              console.error("Gemini angle reply was not JSON", err);
            }
            for (const f of parsed.findings ?? []) {
              let url = f.url ?? "";
              if (url.includes("vertexaisearch") || url.includes("grounding-api-redirect")) {
                await resolve(url);
                url = redirectToReal.get(url) ?? url;
              }
              const job = a.job ?? f.job;
              out.push({ ...f, job, dimension: f.dimension || a.dimension, url, verified_link: seen.has(normaliseUrl(url)) });
            }
          }
          return out;
        } catch (err) {
          console.error("Gemini angle search failed", err);
          return [] as ResearchFinding[];
        }
      }),
    );
    const PRI: Record<string, number> = { "must-use": 0, useful: 1, optional: 2 };
    // Every angle keeps its best finding first; the rest fill up by priority.
    const byPri = (list: ResearchFinding[]) =>
      [...list].sort((x, y) => (PRI[x.priority ?? "optional"] ?? 2) - (PRI[y.priority ?? "optional"] ?? 2));
    const firsts = perAngle.map((l) => byPri(l)[0]).filter((f): f is ResearchFinding => !!f);
    const rest = byPri(perAngle.flatMap((l) => byPri(l).slice(1)));
    const merged = [...firsts, ...rest]
      .slice(0, maxFindings)
      .sort(
        (x, y) =>
          (x.job === "fact_check" ? -1 : 0) - (y.job === "fact_check" ? -1 : 0) ||
          (PRI[x.priority ?? "optional"] ?? 2) - (PRI[y.priority ?? "optional"] ?? 2),
      );
    // Keep the overall must-use cap.
    let mu = 0;
    for (const f of merged) if (f.priority === "must-use" && f.job !== "fact_check" && ++mu > maxMustUse) f.priority = "useful";
    const gFindings = merged;
    return {
      status: "completed",
      model,
      search_model: gModel,
      search_backend: "gemini",
      search_mode: "fanout",
      today,
      plan: planOut,
      sources_allowed: [],
      queries_run: queriesRun,
      findings: gFindings,
      sources_seen: [...seen.values()].slice(0, 40),
      marks: opts.marks ?? null,
      answer_points: opts.answerPoints,
      note: `Tokens over ${gSplit.calls} calls: prompt ${gSplit.prompt}, search results ${gSplit.searchResults}, thinking ${gSplit.thinking}, written ${gSplit.written}, cached ${gSplit.cached}. Gemini v8 (${opts.geminiSearch.batch ? "batch first" : "one query per call"}, thinking ${opts.geminiSearch.thinking ?? "low"}): ${plan.angles.length} angles, ${totalQueries} planned queries, ${gSearches} Google searches (${new Set(queriesRun.map((q) => q.toLowerCase().trim())).size} distinct), ${chunkCount} grounding sources, ${noSearchRetries} planned queries skipped at first and re-sent alone${missedQueries.length ? ` (${missedQueries.join("; ")})` : ""}${neverSearched.length ? `, never searched even alone: ${neverSearched.join("; ")}` : ""}${anglesWithoutSearch.length ? `, dropped (never searched): ${anglesWithoutSearch.join("; ")}` : ""}.`,
      usage: { inputTokens: gIn, outputTokens: gOut, searches: gSearches },
    };
  }

  for (let i = 0; i <= MAX_PAUSE_RESUMES + 2; i++) {
    const searchGen = span?.child(i === 0 ? "research web search" : `research web search (resume ${i})`, {
      type: "generation",
      model: searchModel,
      input: messages[messages.length - 1]?.role === "user" ? messages[messages.length - 1].content : `[resumed turn ${i}]`,
      modelParameters: { effort: searchEffort, max_tokens: 32000, max_uses: Math.max(1, maxSearches - searches), fallbacks: "default" },
      metadata: { prompt_version: RESEARCH_PROMPT_VERSION, allowed_domains: allowed.length, resume: i },
    });
    let msg;
    try {
      msg = await client.beta.messages
      .stream({
        model: searchModel,
        max_tokens: 32000,
        ...fallbackParams,
        // Caches the conversation so far, so a resumed turn (pause_turn) re-reads
        // the earlier search results at the cache price instead of full price.
        cache_control: { type: "ephemeral" },
        output_config: { effort: searchEffort },
        system: opts.writerModel ? extractSystemPrompt(today, maxSearches) : searchSystemPrompt(today, maxFindings, maxMustUse, maxSearches),
        ...(containerId ? { container: containerId } : {}),
        tools: [
          {
            type: "web_search_20260318",
            name: "web_search",
            // On a resumed turn, only the searches still left.
            max_uses: Math.max(1, maxSearches - searches),
            allowed_domains: allowed,
          },
        ],
        messages,
      })
      .finalMessage();
    } catch (err) {
      searchGen?.end({ error: err });
      // Some sites block Anthropic's crawler and the API rejects them in
      // allowed_domains. Drop them and try again.
      const text = err instanceof Error ? err.message : String(err);
      const match = text.match(/domains are not accessible[^[]*\[([^\]]*)\]/);
      if (!match) throw err;
      const blocked = [...match[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2]);
      if (blocked.length === 0) throw err;
      refused.push(...blocked);
      allowed = allowed.filter((d) => !blocked.includes(d));
      if (allowed.length === 0) throw new Error("None of this subtopic's sources can be searched.");
      continue;
    }
    inputTokens += msg.usage.input_tokens;
    outputTokens += msg.usage.output_tokens;
    cacheReadTokens += msg.usage.cache_read_input_tokens ?? 0;
    cacheWriteTokens += msg.usage.cache_creation_input_tokens ?? 0;
    searches += msg.usage.server_tool_use?.web_search_requests ?? 0;
    if (msg.container?.id) containerId = msg.container.id;
    const callQueries = msg.content
      .filter((b) => b.type === "server_tool_use" && b.name === "web_search")
      .map((b) => (b as { input?: { query?: string } }).input?.query)
      .filter((q): q is string => !!q);
    searchGen?.end({
      output: msg.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.Beta.BetaTextBlock).text).join(""),
      model: msg.model,
      usage: claudeUsage(msg.usage),
      metadata: {
        stop_reason: msg.stop_reason,
        searches: msg.usage.server_tool_use?.web_search_requests ?? 0,
        search_fee_usd: (msg.usage.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH_FEE_USD,
        queries: callQueries,
      },
      ...(msg.stop_reason === "refusal" ? { error: "refusal" } : {}),
    });

    for (const block of msg.content) {
      if (block.type === "server_tool_use" && block.name === "web_search") {
        const q = (block.input as { query?: string })?.query;
        if (q) queriesRun.push(q);
      }
      if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
        for (const r of block.content) {
          if (r.type === "web_search_result") {
            seen.set(normaliseUrl(r.url), { title: r.title, url: r.url, page_age: r.page_age ?? null });
          }
        }
      }
    }

    if (msg.stop_reason === "refusal") throw new Error("The research search was declined.");
    if (msg.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
      continue;
    }
    // The JSON comes after the last tool result.
    const lastResult = msg.content.map((b) => b.type).lastIndexOf("web_search_tool_result");
    finalText = msg.content
      .slice(lastResult + 1)
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    break;
  }
  if (!finalText.trim()) throw new Error("The research search didn't finish.");

  let writerUsage: { inputTokens: number; outputTokens: number } | undefined;
  let passageCount: number | undefined;
  if (opts.writerModel) {
    const extracted = extractJson(finalText) as { passages?: { angle?: number; quote?: string; source_title?: string; url?: string; date?: string }[] };
    const passages = (extracted.passages ?? []).filter((p) => p.quote?.trim());
    passageCount = passages.length;
    const passageBlock = passages
      .map((p) => {
        const a = plan.angles[(p.angle ?? 0) - 1];
        return `- [angle ${p.angle ?? "?"}${a ? ` · ${JOB_LABEL[a.job ?? "extra"]} · ${a.dimension ?? "?"}` : ""}] "${p.quote}" (${p.source_title ?? "?"}; ${p.date || "no date"}; ${p.url ?? ""})`;
      })
      .join("\n");
    const writerFallback = opts.writerModel.startsWith("claude-haiku") ? {} : { betas: [FALLBACK_BETA], fallbacks: "default" as const };
    const writerGen = span?.child("research findings writer", {
      type: "generation",
      model: opts.writerModel,
      input: `${passages.length} passages`,
      modelParameters: { effort: searchEffort, max_tokens: 16000 },
      metadata: { prompt_version: RESEARCH_PROMPT_VERSION },
    });
    const wMsg = await client.beta.messages
      .stream({
        model: opts.writerModel,
        max_tokens: 16000,
        ...writerFallback,
        output_config: { effort: searchEffort },
        system: writerSystemPrompt(today, maxFindings, maxMustUse),
        messages: [
          {
            role: "user",
            content: `${messages[0].content as string}\n\nPassages copied from the search results (angle numbers follow the plan's order above):\n${passageBlock || "(none found)"}`,
          },
        ],
      })
      .finalMessage();
    writerUsage = { inputTokens: wMsg.usage.input_tokens + (wMsg.usage.cache_read_input_tokens ?? 0) + (wMsg.usage.cache_creation_input_tokens ?? 0), outputTokens: wMsg.usage.output_tokens };
    writerGen?.end({
      output: wMsg.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.Beta.BetaTextBlock).text).join(""),
      model: wMsg.model,
      usage: claudeUsage(wMsg.usage),
      metadata: { stop_reason: wMsg.stop_reason },
    });
    if (wMsg.stop_reason === "refusal") throw new Error("The findings writer declined.");
    finalText = wMsg.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
  }

  const parsed = extractJson(finalText) as { findings?: Omit<ResearchFinding, "verified_link">[]; note?: string };
  const PRIORITY_ORDER: Record<string, number> = { "must-use": 0, useful: 1, optional: 2 };
  const findings: ResearchFinding[] = (parsed.findings ?? [])
    .slice(0, maxFindings)
    .map((f) => ({ ...f, verified_link: seen.has(normaliseUrl(f.url ?? "")) }))
    .sort(
      (a, b) =>
        (a.job === "fact_check" ? -1 : 0) - (b.job === "fact_check" ? -1 : 0) ||
        (PRIORITY_ORDER[a.priority ?? "optional"] ?? 2) - (PRIORITY_ORDER[b.priority ?? "optional"] ?? 2),
    );

  return {
    status: "completed",
    model,
    search_model: searchModel,
    search_mode: "single",
    today,
    plan: planOut,
    sources_allowed: allowed,
    queries_run: queriesRun,
    findings,
    sources_seen: [...seen.values()].slice(0, 40),
    marks: opts.marks ?? null,
    answer_points: opts.answerPoints,
    note: [parsed.note, refused.length ? `Sites that block search and were skipped: ${refused.join(", ")}.` : ""]
      .filter(Boolean)
      .join(" ") || undefined,
    usage: { inputTokens, outputTokens, searches, cacheReadTokens, cacheWriteTokens },
    ...(opts.writerModel ? { writer_model: opts.writerModel, writer_usage: writerUsage, passages: passageCount } : {}),
  };
}

/** Site name only, for Gemini (no full links). */
function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Block of text for Gemini's grading prompt: short bullets, no links. */
/**
 * Add library findings to the web findings: same order and must-use cap as the
 * web step, duplicates (same page) dropped, web findings first within a priority.
 */
export function mergeLibrary(r: Research, lib: LibraryResult, maxMustUse: number): Research {
  const web = r.findings ?? [];
  const seen = new Set(web.map((f) => normaliseUrl(f.url)));
  const room = Math.max(3, 12 - web.length);
  const fromLib = (lib.research.findings ?? []).filter((f) => !seen.has(normaliseUrl(f.url))).slice(0, room);
  const merged = [...web, ...fromLib];
  const JOB: Record<string, number> = { fact_check: 0, ideal_gap: 1, extra: 2 };
  const PRI: Record<string, number> = { "must-use": 0, useful: 1, optional: 2 };
  merged.sort((a, b) => (JOB[a.job ?? "extra"] ?? 3) - (JOB[b.job ?? "extra"] ?? 3) || (PRI[a.priority ?? "useful"] ?? 3) - (PRI[b.priority ?? "useful"] ?? 3));
  let mu = 0;
  for (const f of merged) if (f.priority === "must-use" && f.job !== "fact_check" && ++mu > maxMustUse) f.priority = "useful";
  const fromLibraryQueries = lib.research.queries_run ?? [];
  const uncovered = new Set(lib.uncoveredQueries.map((u) => u.query));
  return {
    ...r,
    findings: merged,
    library: {
      queries: fromLibraryQueries.length,
      fromLibrary: fromLibraryQueries.filter((q) => !uncovered.has(q)),
      toWeb: r.usage?.searches ?? 0,
      findings: fromLib.length,
      angleScores: lib.angleScores,
    },
  };
}

/**
 * Shadow mode: build the library-first version from what already ran, with no
 * extra searches. Angles the library fully answered take library cards; the
 * other angles (and every fact-check) keep the web findings. The library meta
 * is recorded either way.
 */
export function withShadow(r: Research, lib: LibraryResult, maxMustUse: number): Research {
  const planAngles = lib.research.plan?.angles ?? [];
  const open = new Set(lib.uncoveredQueries.map((u) => u.angleIndex));
  const libraryAngles = new Set(
    planAngles
      .map((a, i) => (a.job !== "fact_check" && a.queries.length > 0 && !open.has(i) ? `${a.job ?? "extra"}|${a.dimension ?? ""}` : null))
      .filter((k): k is string => k !== null),
  );
  const webKept = (r.findings ?? []).filter((f) => f.job === "fact_check" || !libraryAngles.has(`${f.job ?? "extra"}|${f.dimension ?? ""}`));
  const hybrid = mergeLibrary({ ...r, findings: structuredClone(webKept) }, lib, maxMustUse);
  const factQueries = planAngles.filter((a) => a.job === "fact_check").reduce((n, a) => n + a.queries.length, 0);
  const openNonFact = lib.uncoveredQueries.filter((u) => planAngles[u.angleIndex]?.job !== "fact_check").length;
  return {
    ...r,
    library: hybrid.library,
    library_shadow: { mode: "shadow", findings: hybrid.findings ?? [], webSearchesNeeded: Math.min(MAX_QUERIES, factQueries + openNonFact) },
  };
}

export function researchForGradingPrompt(r: Research): string {
  if (r.status === "skipped") {
    return `**CURRENT AFFAIRS RESEARCH**: A research step judged this question static (${r.plan?.question_focus ?? ""}). Set current_affairs_feedback.relevance to "not needed" or "good to have" accordingly and do not penalise missing current affairs. Do NOT search the web.`;
  }
  const all = r.findings ?? [];
  const meta = (f: ResearchFinding) => [f.date, siteOf(f.url)].filter(Boolean).join(", ");
  const checks = all
    .filter((f) => f.job === "fact_check")
    .map(
      (f) =>
        `- "${f.student_line || f.dimension || ""}": ${f.check || "checked"}.${f.correct_value ? ` Correct: ${f.correct_value}.` : ""} ${f.finding} (${meta(f)})`,
    );
  const ids = findingIds(r);
  const byPriority = (p: string) =>
    all
      .filter((f) => f.job !== "fact_check" && (f.priority ?? "useful") === p)
      .map(
        (f) =>
          `- ${ids.get(f)} [${f.dimension || "question"}] ${f.finding} · Status: ${f.status || "n/a"} · ${meta(f)}` +
          (p === "must-use"
            ? r.shared
              ? "\n  Fits: decide from the student's answer which point this supports, or whether it is a gap."
              : `\n  Fits: ${f.student_line ? `"${f.student_line}"` : "gap: nothing in the answer"}`
            : ""),
      );
  // The research planner's outline of what an ideal answer needs, as a cross-check for the blueprint.
  const idealOutline = r.plan?.ideal_needs?.length
    ? `\nWHAT AN IDEAL ANSWER NEEDS (outline from the research step; build your own blueprint, but do not contradict this outline's science, facts or cause-and-effect)\n${r.plan.ideal_needs
        .map((n) => `- ${n.demand}\n${n.dimensions.map((d) => `  • ${d}`).join("\n")}`)
        .join("\n")}\n`
    : "";
  const section = (title: string, lines: string[]) => (lines.length ? `\n${title}\n${lines.join("\n")}\n` : "");
  const body =
    section("FACT-CHECKS OF THE STUDENT'S CURRENT-AFFAIRS FACTS", checks) +
    section("MUST-USE (the strongest evidence for this question)", byPriority("must-use")) +
    section("USEFUL", byPriority("useful")) +
    section("OPTIONAL", byPriority("optional"));
  return `**CURRENT AFFAIRS RESEARCH (already done for you; today is ${r.today})**
Area: ${r.plan?.paper} > ${r.plan?.topic} > ${r.plan?.subtopic_label}
Question focus: ${r.plan?.question_focus}
${idealOutline}${body || "\n(no findings)\n"}
How to use this research:
- Do NOT search the web. Use only these findings and the student's own text.
- Report every fact-check: credit correct facts, correct outdated or wrong ones (in fact_errors if wrong).
- In current_affairs_feedback: list every fact-check under you_used; every MUST-USE and USEFUL finding the answer lacks under add; OPTIONAL ones under more. A finding may also appear as a fix in the answer review.
- For each add item, how_to_link shows how the development supports the point it goes with.
- Only MUST-USE findings can raise an item's severity for missing evidence, and only up to high. Missing evidence alone never makes an item critical, unless that evidence is itself what the question asks for (for example, it asks for data, examples, the current status or recent developments). Critical stays for a key demand that is missing, wrong, or answered with a different idea.
- A finding about a lasting body, standard or framework (for example a convention, regulator or law) can also be a mark booster in the verdict.
- Keep each finding's status exactly as given; never call a proposal adopted, and never add claims the finding does not make.
- Copy every number with what it measures, what it is credited to and its date, exactly as the finding states it. A rate of total change is not the share of one cause. Never add "record", "first", "highest", "worst" or a cause that the finding does not state. If you are unsure, quote the finding's own words.
- Each MUST-USE finding the answer lacks goes in current_affairs_feedback.add at "must have" (never lower).
- These findings replace Steps 1 to 2.5 and any instruction to search: do not list findings of your own, and do not use recent facts from memory that are not here.
- If you leave a MUST-USE finding unused, say where it should go.
- Each finding has a number (F1, F2…). Whenever you use a finding, in a fix option or in current_affairs_feedback, put its number in "uses". Every MUST-USE and USEFUL finding must be used at least once.
- A finding can be an option on more than one fix only if it truly fits each; it still goes once in current_affairs_feedback.`;
}

/** F1, F2… for every non-fact-check finding, in research order. Same numbers in the prompt and the safety net. */
function findingIds(r: Research): Map<ResearchFinding, string> {
  const ids = new Map<ResearchFinding, string>();
  (r.findings ?? []).filter((f) => f.job !== "fact_check").forEach((f, i) => ids.set(f, `F${i + 1}`));
  return ids;
}

/**
 * Safety net: every MUST-USE and USEFUL finding must reach the student. Gemini is told
 * to tag each finding it uses ("uses": ["F3"]); any that no item names is added to
 * current_affairs_feedback.add here, using the research step's own placement and
 * "why it matters" line. Returns the ids that were added.
 */
export function addMissedFindings(feedback: Record<string, unknown>, r: Research | undefined): string[] {
  if (!r || r.status !== "completed" || !r.findings?.length) return [];
  const used = new Set<string>();
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") {
      for (const [k, v] of Object.entries(x)) {
        if (k === "uses" && Array.isArray(v)) v.forEach((u) => typeof u === "string" && used.add(u.trim().toUpperCase()));
        else walk(v);
      }
    }
  };
  walk(feedback);
  const added: string[] = [];
  const ca = (feedback.current_affairs_feedback && typeof feedback.current_affairs_feedback === "object"
    ? feedback.current_affairs_feedback
    : (feedback.current_affairs_feedback = {})) as Record<string, unknown>;
  const add = Array.isArray(ca.add) ? (ca.add as unknown[]) : (ca.add = []) as unknown[];
  for (const [f, id] of findingIds(r)) {
    const p = f.priority ?? "useful";
    if (p === "optional" || used.has(id)) continue;
    add.push({
      level: p === "must-use" ? "must have" : "good to have",
      development: f.finding,
      date: f.date,
      where: f.student_line ? `next to your line: "${f.student_line}"` : f.dimension || "",
      how_to_link: f.why_it_matters,
      why: "",
      uses: [id],
      auto_added: true,
    });
    added.push(id);
  }
  return added;
}

export function researchForJudge(r: Research | undefined | null): string | null {
  if (!r || r.status !== "completed" || !r.findings?.length) return null;
  return r.findings
    .map(
      (f, i) =>
        `${i + 1}. [${f.job ?? f.angle ?? ""}${f.priority ? `, ${f.priority}` : ""}${f.status ? `, ${f.status}` : ""}, ${f.date}] ${f.finding} (${f.url}${f.verified_link ? "" : ", link NOT seen in search results"})${f.check ? `; fact-check: ${f.check}${f.correct_value ? ` (correct: ${f.correct_value})` : ""}` : ""}${f.dimension ? `; dimension: ${f.dimension}` : ""}${f.student_line ? `; student wrote: "${f.student_line}"` : ""}${f.links_to?.target ? `; ${f.links_to.kind}: ${f.links_to.target}` : ""}`,
    )
    .join("\n");
}
