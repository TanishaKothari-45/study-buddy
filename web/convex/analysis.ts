/**
 * Saved-answer analysis: the small, flat facts we keep about every finished
 * evaluation so later features (progress reports, "your intros vs your last
 * 10", domain strengths) can be built by querying, not by re-reading reports.
 *
 * Two outputs, both derived only from data the pipeline already produced
 * (plus the small tagging call):
 *  1. `evaluations.analysis`: one summary per answer (paper, domain, topic,
 *     directive, marks, word limit, score, line counts).
 *  2. `answerLines`: one row per ideal-structure line the report checked
 *     (intro "Why it matters": missing, body "Economic": weak, ...).
 *
 * Tagging uses web/syllabus.json: paper → domain (40) → topic (172 syllabus
 * lines). Saved first with Gemini's domain pick from the evaluation, then
 * convex/tagging.ts (one small Claude call) sets the domain and topic.
 *
 * Bump ANALYSIS_VERSION when the derivation changes, then run `backfill` to
 * recompute old answers from their saved reports.
 */
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { type Paper, findDomain, SYLLABUS } from "./evaluation/syllabus";

export const ANALYSIS_VERSION = 2;

type LineStatus = "covered" | "weak" | "missing";
type Section = "intro" | "body" | "conclusion" | "other";
type Slot =
  | "start_with"
  | "why_it_matters"
  | "dimension"
  | "for"
  | "against"
  | "judgement"
  | "sum_up"
  | "way_ahead"
  | "other";

export type Analysis = {
  version: number;
  gsPaper?: Paper;
  /** syllabus.json domain key, e.g. "International_Relations". */
  domainId?: string;
  domainLabel?: string;
  /** syllabus.json topic (one syllabus line), id "<domain>.<slug>". */
  topicId?: string;
  topicLabel?: string;
  secondDomainId?: string;
  /** Who set the domain: the tagging call, Gemini's evaluation (domain only), or nobody yet. */
  taggedBy: "tagger" | "evaluator" | "none";
  taggerModel?: string;
  /** Gemini's own domain pick, kept raw. */
  syllabusDomain?: string;
  directive?: string;
  directiveKey?: string;
  marks?: number;
  wordLimit?: number;
  wordsWritten?: number;
  scoreFrom?: number;
  scoreTo?: number;
  outOf?: number;
  /** Midpoint of the score band as a share of the marks (0-1), so 10- and 15-markers compare. */
  scorePct?: number;
  covered: number;
  weak: number;
  missing: number;
  criticalGaps: number;
  factErrors: number;
};

export type AnswerLine = {
  section: Section;
  slot: Slot;
  /** The ideal-line label exactly as the report wrote it ("Economic", "Way ahead"). */
  label: string;
  partIndex: number;
  partTitle: string;
  status: LineStatus;
  severity?: "critical" | "high" | "medium" | "low";
  /** Worst evidence tag on the student's lines under this item. */
  evidence?: "missing" | "incomplete";
  wrongFacts: number;
};

// ---------------------------------------------------------------------------
// DIRECTIVES (same list as the DIRECTIVE_DECODER in the prompt)
// ---------------------------------------------------------------------------
const DIRECTIVES = [
  "critically examine",
  "critically evaluate",
  "critically analyse",
  "analyse critically",
  "discuss critically",
  "critically discuss",
  "critically comment",
  "to what extent",
  "do you agree",
  "agree or disagree",
  "give an account of",
  "account for",
  "show how",
  "bring out",
  "suggest measures",
  "analyse",
  "examine",
  "discuss",
  "evaluate",
  "assess",
  "explain",
  "describe",
  "elucidate",
  "elaborate",
  "substantiate",
  "contrast",
  "compare",
  "outline",
  "identify",
  "state",
  "summarise",
  "suggest",
  "comment",
  "justify",
  "highlight",
  "illustrate",
  "trace",
  "enumerate",
  "why",
  "how",
];

export function directiveKey(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const s = raw.toLowerCase().replace(/analyze/g, "analyse").replace(/summarize/g, "summarise").replace(/[^a-z ]+/g, " ");
  // Earliest match in the text wins; on a tie, the longer phrase ("critically examine" over "examine").
  let best: { key: string; at: number } | undefined;
  for (const d of DIRECTIVES) {
    const m = new RegExp(`\\b${d}\\b`).exec(s);
    if (!m) continue;
    if (!best || m.index < best.at || (m.index === best.at && d.length > best.key.length)) best = { key: d, at: m.index };
  }
  if (!best) return undefined;
  const aliases: Record<string, string> = {
    "analyse critically": "critically analyse",
    "critically discuss": "discuss critically",
    "agree or disagree": "do you agree",
    "suggest measures": "suggest",
    contrast: "compare",
  };
  return (aliases[best.key] ?? best.key).replace(/ /g, "_");
}

// ---------------------------------------------------------------------------
// IDEAL-LINE ROWS
// ---------------------------------------------------------------------------
function sectionOf(group: string, index: number, count: number): Section {
  const g = group.toLowerCase();
  if (g.includes("other point")) return "other";
  if (g.includes("intro")) return "intro";
  if (g.includes("conclu")) return "conclusion";
  if (/^\s*part\b/.test(g) || g.includes("body")) return "body";
  // Unlabelled groups: first is the intro, last real group the conclusion.
  if (index === 0) return "intro";
  if (index === count - 1) return "conclusion";
  return "body";
}

function slotOf(section: Section, idealLine: string): Slot {
  const l = idealLine.toLowerCase().replace(/[:.]+$/, "").trim();
  if (section === "other") return "other";
  if (l.startsWith("start with") || l.startsWith("starts with")) return "start_with";
  if (l.startsWith("why it matters")) return "why_it_matters";
  if (l.startsWith("sum up") || l.startsWith("sums up")) return "sum_up";
  if (l.startsWith("way ahead") || l.startsWith("way forward")) return "way_ahead";
  if (l === "for" || l.startsWith("for ") || l.startsWith("arguments for")) return "for";
  if (l.startsWith("against") || l.startsWith("limitation")) return "against";
  if (l.startsWith("judgement") || l.startsWith("judgment")) return "judgement";
  return section === "body" ? "dimension" : "other";
}

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown): string | undefined => (typeof x === "string" && x.trim() ? x.trim() : undefined);
const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : undefined);

export function buildAnswerLines(feedback: Record<string, unknown>): AnswerLine[] {
  const groups = Array.isArray(feedback.answer_vs_ideal) ? feedback.answer_vs_ideal.filter(isRec) : [];
  const realGroups = groups.filter((g) => !String(g.group ?? "").toLowerCase().includes("other point"));
  const out: AnswerLine[] = [];
  groups.forEach((g, gi) => {
    const partTitle = str(g.group) ?? "";
    const realIndex = realGroups.indexOf(g);
    const section = sectionOf(partTitle, realIndex === -1 ? gi : realIndex, realGroups.length);
    const items = Array.isArray(g.items) ? g.items.filter(isRec) : [];
    for (const it of items) {
      const status = it.status;
      if (status !== "covered" && status !== "weak" && status !== "missing") continue;
      const label = str(it.ideal_line) ?? str(it.element) ?? "";
      const yourLines = Array.isArray(it.your_lines) ? it.your_lines.filter(isRec) : [];
      const evidence = yourLines.some((l) => l.evidence === "missing")
        ? "missing"
        : yourLines.some((l) => l.evidence === "incomplete")
          ? "incomplete"
          : undefined;
      const sev = it.severity;
      out.push({
        section,
        slot: slotOf(section, label),
        label,
        partIndex: gi,
        partTitle,
        status,
        severity:
          status !== "covered" && (sev === "critical" || sev === "high" || sev === "medium" || sev === "low") ? sev : undefined,
        evidence,
        wrongFacts: yourLines.filter((l) => l.verdict === "wrong fact").length,
      });
    }
  });
  return out;
}

export function buildAnalysis(
  e: Pick<Doc<"evaluations">, "gsPaper" | "marks" | "result">,
): { analysis: Analysis; lines: AnswerLine[] } {
  const result = isRec(e.result) ? e.result : {};
  const feedback = isRec(result.feedback) ? result.feedback : {};
  const ident = isRec(result.paper_and_subject_identification) ? result.paper_and_subject_identification : {};
  const lines = buildAnswerLines(feedback);

  // Paper: the student's pick wins; Gemini's only for old answers without one.
  const geminiPaper = ident.gs_paper;
  const gsPaper: Paper | undefined =
    e.gsPaper ?? (geminiPaper === "GS1" || geminiPaper === "GS2" || geminiPaper === "GS3" || geminiPaper === "GS4" ? geminiPaper : undefined);

  // Domain: Gemini's pick from the evaluation until the tagging call replaces it.
  const syllabusDomain = str(ident.primary_domain) ?? str(ident.subject_domain);
  const geminiDomain = findDomain(syllabusDomain, gsPaper);
  const secondDomain = findDomain(str(ident.secondary_domain), gsPaper);

  const verdict = isRec(feedback.verdict) ? feedback.verdict : {};
  const score = isRec(verdict.score) ? verdict.score : {};
  const scoreFrom = num(score.from);
  const scoreTo = num(score.to) ?? scoreFrom;
  const outOf = num(score.out_of) ?? num(result.marks) ?? e.marks;
  const scorePct =
    scoreFrom !== undefined && scoreTo !== undefined && outOf ? Math.round(((scoreFrom + scoreTo) / 2 / outOf) * 1000) / 1000 : undefined;

  const directiveAlign = isRec(feedback.directive_alignment) ? feedback.directive_alignment : {};
  const directive = str(directiveAlign.directive_identified);
  const factErrors = Array.isArray(feedback.fact_errors) ? feedback.fact_errors.length : 0;

  const counted = lines.filter((l) => l.section !== "other");
  const analysis: Analysis = {
    version: ANALYSIS_VERSION,
    gsPaper,
    domainId: geminiDomain?.id,
    domainLabel: geminiDomain?.label,
    secondDomainId: secondDomain && secondDomain.id !== geminiDomain?.id ? secondDomain.id : undefined,
    taggedBy: geminiDomain ? "evaluator" : "none",
    syllabusDomain,
    directive,
    directiveKey: directiveKey(directive),
    marks: num(result.marks) ?? e.marks,
    wordLimit: num(result.word_count),
    wordsWritten: num(result.words_written),
    scoreFrom,
    scoreTo,
    outOf,
    scorePct,
    covered: counted.filter((l) => l.status === "covered").length,
    weak: counted.filter((l) => l.status === "weak").length,
    missing: counted.filter((l) => l.status === "missing").length,
    criticalGaps: counted.filter((l) => l.severity === "critical").length,
    factErrors,
  };
  // Convex doesn't accept `undefined` inside a stored object: leave unknown fields out.
  for (const k of Object.keys(analysis) as (keyof Analysis)[]) if (analysis[k] === undefined) delete analysis[k];
  return { analysis, lines };
}

/** Recompute and store the analysis + ideal-line rows for one evaluation. Keeps earlier tagger tags. */
export async function saveAnalysis(ctx: MutationCtx, evaluationId: Id<"evaluations">): Promise<void> {
  const e = await ctx.db.get(evaluationId);
  if (e === null) return;
  const old = await ctx.db
    .query("answerLines")
    .withIndex("by_evaluation", (q) => q.eq("evaluationId", evaluationId))
    .collect();
  for (const row of old) await ctx.db.delete(row._id);
  if (e.status !== "completed" || !isRec(e.result)) {
    if (e.analysis !== undefined) await ctx.db.patch(evaluationId, { analysis: undefined });
    return;
  }
  const { analysis, lines } = buildAnalysis(e);
  const prev = e.analysis;
  if (prev?.taggedBy === "tagger" && prev.domainId && prev.gsPaper === analysis.gsPaper) {
    for (const k of ["domainId", "domainLabel", "topicId", "topicLabel", "secondDomainId", "taggedBy", "taggerModel"] as const) {
      if (prev[k] !== undefined) (analysis as Record<string, unknown>)[k] = prev[k];
    }
  }
  await ctx.db.patch(evaluationId, { analysis });
  for (const l of lines) {
    await ctx.db.insert("answerLines", {
      userId: e.userId,
      evaluationId,
      createdAt: e.createdAt,
      ...(analysis.gsPaper ? { gsPaper: analysis.gsPaper } : {}),
      ...(analysis.domainId ? { domainId: analysis.domainId } : {}),
      ...(analysis.topicId ? { topicId: analysis.topicId } : {}),
      section: l.section,
      slot: l.slot,
      label: l.label,
      partIndex: l.partIndex,
      partTitle: l.partTitle,
      status: l.status,
      ...(l.severity ? { severity: l.severity } : {}),
      ...(l.evidence ? { evidence: l.evidence } : {}),
      wrongFacts: l.wrongFacts,
    });
  }
}

/** Store the tagging call's domain + topic (convex/tagging.ts) on the answer and its line rows. */
export const setTags = internalMutation({
  args: {
    evaluationId: v.id("evaluations"),
    domainId: v.string(),
    topicId: v.optional(v.string()),
    secondDomainId: v.optional(v.string()),
    taggerModel: v.string(),
  },
  handler: async (ctx, { evaluationId, domainId, topicId, secondDomainId, taggerModel }) => {
    const e = await ctx.db.get(evaluationId);
    if (e === null || e.analysis === undefined) return;
    const domain = SYLLABUS.find((d) => d.id === domainId);
    if (!domain) return;
    const topic = domain.topics.find((t) => t.id === topicId);
    const analysis: Analysis = { ...e.analysis, domainId, domainLabel: domain.label, taggedBy: "tagger", taggerModel };
    delete analysis.topicId;
    delete analysis.topicLabel;
    delete analysis.secondDomainId;
    if (topic) {
      analysis.topicId = topic.id;
      analysis.topicLabel = topic.label;
    }
    if (secondDomainId) analysis.secondDomainId = secondDomainId;
    await ctx.db.patch(evaluationId, { analysis });
    const rows = await ctx.db
      .query("answerLines")
      .withIndex("by_evaluation", (q) => q.eq("evaluationId", evaluationId))
      .collect();
    for (const r of rows) await ctx.db.patch(r._id, { domainId, topicId: topic?.id });
  },
});

/**
 * Fill in (or recompute) the analysis for saved answers, 50 at a time, and tag
 * the ones the tagging call hasn't seen yet (spaced out to stay under rate limits).
 * Run once after deploying: `npx convex run analysis:backfill` (add `--prod` for prod).
 * Pass `{"force": true}` after bumping ANALYSIS_VERSION to recompute everything.
 */
export const backfill = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), force: v.optional(v.boolean()) },
  handler: async (ctx, { cursor, force }) => {
    const page = await ctx.db
      .query("evaluations")
      .withIndex("by_status", (q) => q.eq("status", "completed"))
      .paginate({ cursor: cursor ?? null, numItems: 50 });
    let updated = 0;
    let tagging = 0;
    for (const e of page.page) {
      if (force || e.analysis?.version !== ANALYSIS_VERSION) {
        await saveAnalysis(ctx, e._id);
        updated++;
      }
      const after = await ctx.db.get(e._id);
      if (after?.analysis && after.analysis.taggedBy !== "tagger") {
        await ctx.scheduler.runAfter(tagging * 300, internal.tagging.run, { evaluationId: e._id });
        tagging++;
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(tagging * 300 + 1000, internal.analysis.backfill, { cursor: page.continueCursor, force });
    }
    return { updated, tagging, more: !page.isDone };
  },
});
