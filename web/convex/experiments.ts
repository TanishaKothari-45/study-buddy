"use node";

/**
 * Research-plan model comparison. Not part of the evaluation pipeline.
 *
 * Re-runs only the research PLAN step for the most recent evaluations on
 * several models, then asks Claude Opus to compare the plans blind, and
 * saves a Markdown report in Convex file storage.
 *
 *   npx convex run experiments:comparePlans '{"count": 3}'
 *
 * Costs roughly ₹30 per question (four plans plus the blind comparison).
 *
 * Also: search-architecture comparison (single conversation vs fan-out),
 * see compareSearch below.
 *
 *   npx convex run experiments:compareSearch '{"count": 3}'
 */

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  PLAN_SCHEMA,
  planSystemPrompt,
  planUserMessage,
  runResearch,
  todayInIndia,
  type GsPaper,
  type Research,
  type ResearchPlan,
  type SearchMode,
} from "./research";

export const INR_PER_USD = 88;
/** USD per million tokens (input, output incl. thinking), list prices Dec 2026. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
};

type Variant = { label: string; provider: "anthropic" | "gemini"; model: string; effort?: "low" | "medium" | "high" };

const VARIANTS: Variant[] = [
  { label: "Opus 5.5, medium (current)", provider: "anthropic", model: "claude-opus-5-5", effort: "medium" },
  { label: "Sonnet 5.5, medium", provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" },
  { label: "Sonnet 5.5, low", provider: "anthropic", model: "claude-sonnet-5-5", effort: "low" },
  { label: "Gemini 3.8 Flash", provider: "gemini", model: "gemini-3.8-flash" },
];

type PlanRun = {
  label: string;
  model: string;
  plan: unknown | null;
  error?: string;
  inputTokens: number;
  outputTokens: number;
  inr: number;
  seconds: number;
};

export const cleanKey = (k: string | undefined) => (k ?? "").trim().replace(/^["']|["']$/g, "");

function inr(model: string, input: number, output: number): number {
  const p = PRICES[model];
  if (!p) return 0;
  return ((input * p.input + output * p.output) / 1_000_000) * INR_PER_USD;
}

async function runPlan(
  variant: Variant,
  system: string,
  user: string,
  keys: { anthropic: string; gemini: string },
): Promise<PlanRun> {
  const started = Date.now();
  const base = { label: variant.label, model: variant.model };
  try {
    if (variant.provider === "anthropic") {
      const client = new Anthropic({ apiKey: keys.anthropic });
      const msg = await client.beta.messages
        .stream({
          model: variant.model,
          max_tokens: 8000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: {
            effort: variant.effort ?? "medium",
            format: { type: "json_schema", schema: PLAN_SCHEMA as unknown as Record<string, unknown> },
          },
          system,
          messages: [{ role: "user", content: user }],
        })
        .finalMessage();
      const text = msg.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      const { input_tokens: i, output_tokens: o } = msg.usage;
      return {
        ...base,
        plan: msg.stop_reason === "refusal" ? null : JSON.parse(text),
        error: msg.stop_reason === "refusal" ? "Declined" : undefined,
        inputTokens: i,
        outputTokens: o,
        inr: inr(variant.model, i, o),
        seconds: (Date.now() - started) / 1000,
      };
    }
    const ai = new GoogleGenAI({ apiKey: keys.gemini, httpOptions: { timeout: 300_000 } });
    const res = await ai.models.generateContent({
      model: variant.model,
      contents: [{ role: "user", parts: [{ text: user }] }],
      config: {
        systemInstruction: system,
        responseMimeType: "application/json",
        responseJsonSchema: PLAN_SCHEMA,
      },
    });
    const u = res.usageMetadata;
    const i = u?.promptTokenCount ?? 0;
    const o = (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0);
    return {
      ...base,
      plan: JSON.parse(res.text ?? "null"),
      inputTokens: i,
      outputTokens: o,
      inr: inr(variant.model, i, o),
      seconds: (Date.now() - started) / 1000,
    };
  } catch (err) {
    return {
      ...base,
      plan: null,
      error: err instanceof Error ? err.message.slice(0, 300) : String(err),
      inputTokens: 0,
      outputTokens: 0,
      inr: 0,
      seconds: (Date.now() - started) / 1000,
    };
  }
}

const COMPARE_SCHEMA = {
  type: "object",
  properties: {
    plans: {
      type: "array",
      items: {
        type: "object",
        properties: {
          letter: { type: "string" },
          ideal_needs: { type: "integer", description: "1-10: covers every key demand and the right dimensions for the marks" },
          fact_checks: { type: "integer", description: "1-10: caught every current-affairs fact the student used, quoted accurately, with a fact_check angle" },
          queries: { type: "integer", description: "1-10: specific, searchable, recent, aimed at real developments, in the right job order" },
          priorities: { type: "integer", description: "1-10: missing/weak dimensions first, no off-focus angles, sensible static call" },
          overall: { type: "integer" },
          problems: { type: "array", items: { type: "string" }, description: "Concrete mistakes or omissions, one line each" },
        },
        required: ["letter", "ideal_needs", "fact_checks", "queries", "priorities", "overall", "problems"],
        additionalProperties: false,
      },
    },
    equivalent: { type: "array", items: { type: "string" }, description: "Letters whose plans are good enough to give the same research outcome as the best plan" },
    summary: { type: "string", description: "Two or three plain sentences" },
  },
  required: ["plans", "equivalent", "summary"],
  additionalProperties: false,
} as const;

async function compareBlind(apiKey: string, user: string, runs: PlanRun[]) {
  const letters = ["A", "B", "C", "D", "E"];
  // Shuffle so the reviewer can't tell which model wrote which plan.
  const order = runs.map((_, i) => i).sort(() => Math.random() - 0.5);
  const blocks = order
    .map((idx, pos) => `PLAN ${letters[pos]}:\n${runs[idx].plan ? JSON.stringify(runs[idx].plan, null, 1) : "(failed)"}`)
    .join("\n\n");
  const client = new Anthropic({ apiKey });
  const msg = await client.beta.messages
    .stream({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "high",
        format: { type: "json_schema", schema: COMPARE_SCHEMA as unknown as Record<string, unknown> },
      },
      system:
        "You review research plans written for grading a UPSC Mains answer. Each plan sketches what an ideal answer needs, maps the student's answer, lists the student's current-affairs facts, and plans web-search angles and queries (fact-checks first, then ideal gaps, then extras). Judge each plan on its own merits against the question and the student's points. Be strict and concrete.",
      messages: [{ role: "user", content: `${user}\n\n${blocks}` }],
    })
    .finalMessage();
  const text = msg.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const parsed = JSON.parse(text) as {
    plans: { letter: string; ideal_needs: number; fact_checks: number; queries: number; priorities: number; overall: number; problems: string[] }[];
    equivalent: string[];
    summary: string;
  };
  const byLabel = new Map<string, (typeof parsed.plans)[number]>();
  order.forEach((idx, pos) => {
    const row = parsed.plans.find((p) => p.letter === letters[pos]);
    if (row) byLabel.set(runs[idx].label, row);
  });
  const equivalent = parsed.equivalent
    .map((l) => runs[order[letters.indexOf(l)]]?.label)
    .filter(Boolean) as string[];
  const reviewInr = inr("claude-opus-5-5", msg.usage.input_tokens, msg.usage.output_tokens);
  return { byLabel, equivalent, summary: parsed.summary, reviewInr };
}

export const comparePlans = internalAction({
  args: { count: v.optional(v.number()) },
  handler: async (ctx, { count }) => {
    const keys = { anthropic: cleanKey(process.env.ANTHROPIC_API_KEY), gemini: cleanKey(process.env.GEMINI_API_KEY) };
    if (!keys.anthropic || !keys.gemini) throw new Error("ANTHROPIC_API_KEY and GEMINI_API_KEY must both be set.");

    const items: {
      evaluationId: string;
      question: string;
      marks: number | null;
      gsPaper: string | null;
      answerPoints: string[];
    }[] = await ctx.runQuery(internal.experimentsData.recentForPlanTest, { count: count ?? 3 });
    if (items.length === 0) throw new Error("No completed evaluations with saved research to test on.");
    const today = todayInIndia();

    const totals = new Map<string, { inr: number; seconds: number; overall: number; n: number; equivalent: number }>();
    let reviewInr = 0;
    const lines: string[] = [
      `# Research plan comparison (${today})`,
      "",
      `Each plan below was re-run on the same question and student points. Scores are from a blind review by Claude Opus 5.5 (it did not know which model wrote which plan). ₹ at ${INR_PER_USD} per dollar, list prices.`,
      "",
    ];

    // All questions at once, so the whole run stays well inside Convex's 10-minute limit.
    const results = await Promise.all(
      items.map(async (item) => {
        const system = planSystemPrompt(today, item.gsPaper as GsPaper | null);
        const user = planUserMessage(item.question, item.marks, item.answerPoints);
        const runs = await Promise.all(VARIANTS.map((variant) => runPlan(variant, system, user, keys)));
        let review: Awaited<ReturnType<typeof compareBlind>> | null = null;
        try {
          review = await compareBlind(keys.anthropic, user, runs);
        } catch (err) {
          console.error("Blind review failed", err);
        }
        return { item, runs, review };
      }),
    );

    for (const [n, { item, runs, review }] of results.entries()) {
      if (review) reviewInr += review.reviewInr;
      lines.push(`## Question ${n + 1}`, "", `> ${item.question}`, "", `Marks: ${item.marks ?? "?"} · Paper: ${item.gsPaper ?? "not given"} · Evaluation ${item.evaluationId}`, "");
      lines.push("| Model | Overall | Ideal needs | Fact-checks | Queries | Priorities | Tokens in / out | ₹ | Seconds |", "|---|---|---|---|---|---|---|---|---|");
      for (const r of runs) {
        const s = review?.byLabel.get(r.label);
        lines.push(
          `| ${r.label}${r.error ? ` (failed: ${r.error})` : ""} | ${s?.overall ?? "-"} | ${s?.ideal_needs ?? "-"} | ${s?.fact_checks ?? "-"} | ${s?.queries ?? "-"} | ${s?.priorities ?? "-"} | ${r.inputTokens} / ${r.outputTokens} | ${r.inr.toFixed(2)} | ${r.seconds.toFixed(0)} |`,
        );
        const t = totals.get(r.label) ?? { inr: 0, seconds: 0, overall: 0, n: 0, equivalent: 0 };
        t.inr += r.inr;
        t.seconds += r.seconds;
        if (s) {
          t.overall += s.overall;
          t.n++;
        }
        if (review?.equivalent.includes(r.label)) t.equivalent++;
        totals.set(r.label, t);
      }
      if (review) {
        lines.push("", `**Reviewer:** ${review.summary}`, "", `Good enough to match the best plan: ${review.equivalent.join(", ") || "none"}`, "");
        for (const r of runs) {
          const problems = review.byLabel.get(r.label)?.problems ?? [];
          if (problems.length) lines.push(`- **${r.label}:** ${problems.join(" · ")}`);
        }
      }
      lines.push("", "<details><summary>Full plans</summary>", "");
      for (const r of runs) lines.push(`### ${r.label}`, "", "```json", JSON.stringify(r.plan, null, 2), "```", "");
      lines.push("</details>", "");
    }

    const summary = VARIANTS.map((variant) => {
      const t = totals.get(variant.label)!;
      return {
        model: variant.label,
        avgInr: Number((t.inr / items.length).toFixed(2)),
        avgSeconds: Math.round(t.seconds / items.length),
        avgOverall: t.n ? Number((t.overall / t.n).toFixed(1)) : null,
        matchedBest: `${t.equivalent} of ${items.length}`,
      };
    });
    lines.splice(
      4,
      0,
      "## Summary (average per question)",
      "",
      "| Model | Overall score | Matched the best plan | ₹ per plan | Seconds |",
      "|---|---|---|---|---|",
      ...summary.map((s) => `| ${s.model} | ${s.avgOverall ?? "-"} | ${s.matchedBest} | ${s.avgInr} | ${s.avgSeconds} |`),
      "",
      `Blind review cost ₹${reviewInr.toFixed(2)} in total.`,
      "",
    );

    const storageId = await ctx.storage.store(new Blob([lines.join("\n")], { type: "text/markdown" }));
    const reportUrl = await ctx.storage.getUrl(storageId);
    return { reportUrl, questions: items.length, summary };
  },
});


// ---------------------------------------------------------------------------
// Search architecture: one long conversation ("single") vs one small call per
// query, all at once ("fanout"). Both get the SAME saved plan, so only the
// search step differs. Claude Opus reviews the two finding sets blind.
// ---------------------------------------------------------------------------

/** USD per million tokens and per search for the search model. */
const SEARCH_PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
const SEARCH_FEE_USD = 0.01;

type SearchRun = {
  mode: SearchMode;
  research: Research | null;
  error?: string;
  seconds: number;
  inr: number;
};

function searchPrice(model: string | undefined) {
  const key = Object.keys(SEARCH_PRICES).find((k) => (model ?? "").startsWith(k)) ?? "claude-sonnet-5-5";
  return SEARCH_PRICES[key];
}

export function searchInr(r: Research | null): number {
  if (!r?.usage) return 0;
  const p = searchPrice(r.search_model);
  const u = r.usage;
  let usd =
    (u.inputTokens * p.input + u.outputTokens * p.output + (u.cacheReadTokens ?? 0) * p.cacheRead + (u.cacheWriteTokens ?? 0) * p.cacheWrite) /
      1_000_000 +
    u.searches * SEARCH_FEE_USD;
  if (r.writer_usage) {
    const w = searchPrice(r.writer_model);
    usd += (r.writer_usage.inputTokens * w.input + r.writer_usage.outputTokens * w.output) / 1_000_000;
  }
  return usd * INR_PER_USD;
}

async function runSearchMode(
  mode: SearchMode,
  item: { question: string; marks: number | null; gsPaper: string | null; answerPoints: string[]; storedPlan: unknown },
  apiKey: string,
): Promise<SearchRun> {
  const started = Date.now();
  try {
    const research = await runResearch({
      question: item.question,
      marks: item.marks,
      answerPoints: item.answerPoints,
      gsPaper: item.gsPaper as GsPaper | null,
      apiKey,
      presetPlan: item.storedPlan as ResearchPlan,
      searchMode: mode,
    });
    return { mode, research, seconds: (Date.now() - started) / 1000, inr: searchInr(research) };
  } catch (err) {
    return {
      mode,
      research: null,
      error: err instanceof Error ? err.message.slice(0, 300) : String(err),
      seconds: (Date.now() - started) / 1000,
      inr: 0,
    };
  }
}

const SEARCH_COMPARE_SCHEMA = {
  type: "object",
  properties: {
    sets: {
      type: "array",
      items: {
        type: "object",
        properties: {
          letter: { type: "string" },
          fact_checks: { type: "integer", description: "1-10: every fact-check angle answered with a correct verdict and source; 5 if the plan had none" },
          gap_coverage: { type: "integer", description: "1-10: findings cover the ideal-answer gaps the plan targeted" },
          accuracy: { type: "integer", description: "1-10: findings stated exactly, dated, status not upgraded, official sources preferred, recent" },
          usefulness: { type: "integer", description: "1-10: would actually change or sharpen the grading; no padding or off-focus items" },
          overall: { type: "integer" },
          problems: { type: "array", items: { type: "string" }, description: "Concrete mistakes or omissions, one line each" },
        },
        required: ["letter", "fact_checks", "gap_coverage", "accuracy", "usefulness", "overall", "problems"],
        additionalProperties: false,
      },
    },
    better: { type: "string", description: "A, B, or tie" },
    summary: { type: "string", description: "Two or three plain sentences" },
  },
  required: ["sets", "better", "summary"],
  additionalProperties: false,
} as const;

export function findingsBlock(r: Research | null): string {
  if (!r) return "(failed)";
  const lines = (r.findings ?? []).map(
    (f, i) =>
      `${i + 1}. [${f.job ?? "?"} · ${f.priority ?? "?"}${f.check ? ` · check: ${f.check}${f.correct_value ? ` → ${f.correct_value}` : ""}` : ""}] ${f.finding} (${f.date}; ${f.source_title}; ${f.url}${f.verified_link ? "" : "; link NOT seen in search results"})${f.student_line ? `\n   student wrote: "${f.student_line}"` : ""}\n   why: ${f.why_it_matters}`,
  );
  return lines.length ? lines.join("\n") : "(no findings)";
}

async function compareSearchBlind(apiKey: string, context: string, runs: SearchRun[]) {
  const letters = ["A", "B"];
  const order = Math.random() < 0.5 ? [0, 1] : [1, 0];
  const blocks = order.map((idx, pos) => `FINDINGS ${letters[pos]}:\n${findingsBlock(runs[idx].research)}`).join("\n\n");
  const client = new Anthropic({ apiKey });
  const msg = await client.beta.messages
    .stream({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "high",
        format: { type: "json_schema", schema: SEARCH_COMPARE_SCHEMA as unknown as Record<string, unknown> },
      },
      system:
        "You review two sets of current-affairs findings gathered for grading a UPSC Mains answer. Both came from the same research plan (shown). Judge each set against the plan, the question and the student's points: did it answer the fact-checks, fill the ideal-answer gaps, state facts exactly with dates and good sources, and stay useful for grading? Be strict and concrete. Use your own knowledge to flag claims that look wrong or overstated.",
      messages: [{ role: "user", content: `${context}\n\n${blocks}` }],
    })
    .finalMessage();
  const text = msg.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const parsed = JSON.parse(text) as {
    sets: { letter: string; fact_checks: number; gap_coverage: number; accuracy: number; usefulness: number; overall: number; problems: string[] }[];
    better: string;
    summary: string;
  };
  const byMode = new Map<SearchMode, (typeof parsed.sets)[number]>();
  order.forEach((idx, pos) => {
    const row = parsed.sets.find((p) => p.letter === letters[pos]);
    if (row) byMode.set(runs[idx].mode, row);
  });
  const betterLetter = parsed.better.trim().toUpperCase();
  const better = betterLetter === "A" || betterLetter === "B" ? runs[order[letters.indexOf(betterLetter)]].mode : "tie";
  return { byMode, better, summary: parsed.summary, reviewInr: inr("claude-opus-5-5", msg.usage.input_tokens, msg.usage.output_tokens) };
}

export const compareSearch = internalAction({
  args: { count: v.optional(v.number()) },
  handler: async (ctx, { count }) => {
    const apiKey = cleanKey(process.env.ANTHROPIC_API_KEY);
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY must be set.");
    const all: {
      evaluationId: string;
      question: string;
      marks: number | null;
      gsPaper: string | null;
      answerPoints: string[];
      storedPlan: unknown;
    }[] = await ctx.runQuery(internal.experimentsData.recentForPlanTest, { count: (count ?? 3) * 3 });
    const items = all
      .filter((i) => {
        const p = i.storedPlan as { angles?: { queries?: string[] }[] } | null;
        return !!p?.angles?.some((a) => a.queries?.length);
      })
      .slice(0, count ?? 3);
    if (items.length === 0) throw new Error("No completed evaluations with a saved research plan to test on.");
    const today = todayInIndia();
    const MODES: SearchMode[] = ["single", "fanout"];
    const LABEL: Record<SearchMode, string> = { single: "Single conversation (current)", fanout: "Fan-out (one call per query)" };

    // Everything at once: both modes for every question run side by side.
    const results = await Promise.all(
      items.map(async (item) => {
        const runs = await Promise.all(MODES.map((m) => runSearchMode(m, item, apiKey)));
        const plan = item.storedPlan as ResearchPlan;
        const context = `${planUserMessage(item.question, item.marks, item.answerPoints)}\n\nRESEARCH PLAN (both sets used this):\n${JSON.stringify(
          { question_focus: plan.question_focus, ideal_needs: plan.ideal_needs, angles: plan.angles },
          null,
          1,
        )}`;
        let review: Awaited<ReturnType<typeof compareSearchBlind>> | null = null;
        try {
          review = await compareSearchBlind(apiKey, context, runs);
        } catch (err) {
          console.error("Blind review failed", err);
        }
        return { item, runs, review };
      }),
    );

    const totals = new Map<SearchMode, { inr: number; seconds: number; overall: number; n: number; wins: number; inTok: number; cacheTok: number; outTok: number; searches: number }>();
    let reviewInr = 0;
    const lines: string[] = [
      `# Search architecture comparison (${today})`,
      "",
      `Both modes got the same saved research plan for each question, so only the search step differs. Scores are from a blind review by Claude Opus 5.5 (it did not know which mode produced which set). ₹ at ${INR_PER_USD} per dollar, list prices, search step only (no plan, no Gemini).`,
      "",
    ];
    for (const [n, { item, runs, review }] of results.entries()) {
      if (review) reviewInr += review.reviewInr;
      lines.push(`## Question ${n + 1}`, "", `> ${item.question}`, "", `Marks: ${item.marks ?? "?"} · Paper: ${item.gsPaper ?? "not given"} · Evaluation ${item.evaluationId}`, "");
      lines.push(
        "| Mode | Overall | Fact-checks | Gap coverage | Accuracy | Usefulness | Findings | Searches | Tokens in / cache read / cache write / out | ₹ | Seconds |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
      );
      for (const r of runs) {
        const s = review?.byMode.get(r.mode);
        const u = r.research?.usage;
        lines.push(
          `| ${LABEL[r.mode]}${r.error ? ` (failed: ${r.error})` : ""} | ${s?.overall ?? "-"} | ${s?.fact_checks ?? "-"} | ${s?.gap_coverage ?? "-"} | ${s?.accuracy ?? "-"} | ${s?.usefulness ?? "-"} | ${r.research?.findings?.length ?? 0} | ${u?.searches ?? 0} | ${u?.inputTokens ?? 0} / ${u?.cacheReadTokens ?? 0} / ${u?.cacheWriteTokens ?? 0} / ${u?.outputTokens ?? 0} | ${r.inr.toFixed(2)} | ${r.seconds.toFixed(0)} |`,
        );
        const t = totals.get(r.mode) ?? { inr: 0, seconds: 0, overall: 0, n: 0, wins: 0, inTok: 0, cacheTok: 0, outTok: 0, searches: 0 };
        t.inr += r.inr;
        t.seconds += r.seconds;
        t.inTok += (u?.inputTokens ?? 0) + (u?.cacheWriteTokens ?? 0);
        t.cacheTok += u?.cacheReadTokens ?? 0;
        t.outTok += u?.outputTokens ?? 0;
        t.searches += u?.searches ?? 0;
        if (s) {
          t.overall += s.overall;
          t.n++;
        }
        if (review?.better === r.mode) t.wins++;
        totals.set(r.mode, t);
      }
      if (review) {
        lines.push("", `**Reviewer:** ${review.summary}`, "", `Better set: ${review.better === "tie" ? "tie" : LABEL[review.better as SearchMode]}`, "");
        for (const r of runs) {
          const problems = review.byMode.get(r.mode)?.problems ?? [];
          if (problems.length) lines.push(`- **${LABEL[r.mode]}:** ${problems.join(" · ")}`);
        }
      }
      lines.push("", "<details><summary>Findings</summary>", "");
      for (const r of runs) lines.push(`### ${LABEL[r.mode]}`, "", "```", findingsBlock(r.research), "```", "", `Queries run: ${(r.research?.queries_run ?? []).join(" | ")}`, "");
      lines.push("</details>", "");
    }

    const k = items.length;
    const summary = MODES.map((m) => {
      const t = totals.get(m)!;
      return {
        mode: LABEL[m],
        avgOverall: t.n ? Number((t.overall / t.n).toFixed(1)) : null,
        wins: `${t.wins} of ${k}`,
        avgInr: Number((t.inr / k).toFixed(2)),
        avgSeconds: Math.round(t.seconds / k),
        avgSearches: Number((t.searches / k).toFixed(1)),
        avgFullPriceInputTokens: Math.round(t.inTok / k),
        avgCacheReadTokens: Math.round(t.cacheTok / k),
        avgOutputTokens: Math.round(t.outTok / k),
      };
    });
    lines.splice(
      4,
      0,
      "## Summary (average per question)",
      "",
      "| Mode | Overall score | Judged better | ₹ search step | Seconds | Searches | Input tokens (full price) | Cache-read tokens | Output tokens |",
      "|---|---|---|---|---|---|---|---|---|",
      ...summary.map(
        (s) => `| ${s.mode} | ${s.avgOverall ?? "-"} | ${s.wins} | ${s.avgInr} | ${s.avgSeconds} | ${s.avgSearches} | ${s.avgFullPriceInputTokens} | ${s.avgCacheReadTokens} | ${s.avgOutputTokens} |`,
      ),
      "",
      `Blind review cost ₹${reviewInr.toFixed(2)} in total.`,
      "",
    );

    const storageId = await ctx.storage.store(new Blob([lines.join("\n")], { type: "text/markdown" }));
    const reportUrl = await ctx.storage.getUrl(storageId);
    return { reportUrl, questions: k, summary };
  },
});


// ---------------------------------------------------------------------------
// Search model, search count and two-step reading: Sonnet with 7 searches
// (current), Haiku 5.5 with 7, Haiku copies passages then Sonnet or Haiku
// writes the findings, and Haiku 5.5 with 4. Same saved plan for every variant; with 4, the
// first 4 planned queries in job order run (fact-checks first). Opus reviews
// the finding sets blind and ranks them.
//
//   npx convex run experiments:compareSearchModels '{"count": 5}'
//   One answer per run (stays under Convex's 10-minute action limit):
//   npx convex run experiments:compareSearchModels '{"count": 1, "skip": 2}'
// ---------------------------------------------------------------------------

type ModelVariant = { key: string; label: string; model: string; maxQueries: number; writerModel?: string };
const MODEL_VARIANTS: ModelVariant[] = [
  { key: "sonnet7", label: "Sonnet 5.5, 7 searches (current)", model: "claude-sonnet-5-5", maxQueries: 7 },
  { key: "haiku7", label: "Haiku 5.5, 7 searches", model: "claude-haiku-5-5", maxQueries: 7 },
  { key: "extract_sonnet", label: "Haiku copies passages, Sonnet writes findings (7)", model: "claude-haiku-5-5", maxQueries: 7, writerModel: "claude-sonnet-5-5" },
  { key: "extract_haiku", label: "Haiku copies passages, Haiku writes findings (7)", model: "claude-haiku-5-5", maxQueries: 7, writerModel: "claude-haiku-5-5" },
  { key: "haiku4", label: "Haiku 5.5, 4 searches", model: "claude-haiku-5-5", maxQueries: 4 },
  { key: "sonnet4", label: "Sonnet 5.5, 4 searches", model: "claude-sonnet-5-5", maxQueries: 4 },
];

const mustUse = (r: Research | null) => r?.findings?.filter((f) => f.priority === "must-use").length ?? 0;

type ModelRun = { variant: ModelVariant; research: Research | null; error?: string; seconds: number; inr: number };

const MULTI_COMPARE_SCHEMA = {
  type: "object",
  properties: {
    sets: {
      type: "array",
      items: {
        type: "object",
        properties: {
          letter: { type: "string" },
          fact_checks: { type: "integer", description: "1-10: every fact-check angle answered with a correct verdict and source; 5 if the plan had none" },
          gap_coverage: { type: "integer", description: "1-10: findings cover the ideal-answer gaps the plan targeted" },
          accuracy: { type: "integer", description: "1-10: findings stated exactly, dated, status not upgraded, official sources preferred, recent" },
          usefulness: { type: "integer", description: "1-10: would actually change or sharpen the grading; no padding or off-focus items" },
          overall: { type: "integer" },
          problems: { type: "array", items: { type: "string" }, description: "Concrete mistakes or omissions, one line each" },
        },
        required: ["letter", "fact_checks", "gap_coverage", "accuracy", "usefulness", "overall", "problems"],
        additionalProperties: false,
      },
    },
    best: { type: "string", description: "Letter of the best set, or tie" },
    summary: { type: "string", description: "Two or three plain sentences" },
  },
  required: ["sets", "best", "summary"],
  additionalProperties: false,
} as const;

async function compareModelsBlind(apiKey: string, context: string, runs: ModelRun[]) {
  const letters = runs.map((_, i) => String.fromCharCode(65 + i));
  const order = runs.map((_, i) => i).sort(() => Math.random() - 0.5);
  const blocks = order.map((idx, pos) => `FINDINGS ${letters[pos]}:\n${findingsBlock(runs[idx].research)}`).join("\n\n");
  const client = new Anthropic({ apiKey });
  const msg = await client.beta.messages
    .stream({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "high",
        format: { type: "json_schema", schema: MULTI_COMPARE_SCHEMA as unknown as Record<string, unknown> },
      },
      system:
        "You review several sets of current-affairs findings gathered for grading a UPSC Mains answer. All came from the same research plan (shown), though some sets were allowed fewer searches. Judge each set against the plan, the question and the student's points: did it answer the fact-checks, fill the ideal-answer gaps, state facts exactly with dates and good sources, and stay useful for grading? Be strict and concrete. Use your own knowledge to flag claims that look wrong or overstated.",
      messages: [{ role: "user", content: `${context}\n\n${blocks}` }],
    })
    .finalMessage();
  const text = msg.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const parsed = JSON.parse(text) as {
    sets: { letter: string; fact_checks: number; gap_coverage: number; accuracy: number; usefulness: number; overall: number; problems: string[] }[];
    best: string;
    summary: string;
  };
  const byKey = new Map<string, (typeof parsed.sets)[number]>();
  order.forEach((idx, pos) => {
    const row = parsed.sets.find((p) => p.letter.trim().toUpperCase() === letters[pos]);
    if (row) byKey.set(runs[idx].variant.key, row);
  });
  const pos = letters.indexOf(parsed.best.trim().toUpperCase());
  const best = pos >= 0 ? runs[order[pos]].variant.key : "tie";
  return { byKey, best, summary: parsed.summary, reviewInr: inr("claude-opus-5-5", msg.usage.input_tokens, msg.usage.output_tokens) };
}

export const compareSearchModels = internalAction({
  args: { count: v.optional(v.number()), skip: v.optional(v.number()), arms: v.optional(v.array(v.string())) },
  handler: async (ctx, { count, skip, arms }) => {
    const VARIANTS = arms?.length ? MODEL_VARIANTS.filter((m) => arms.includes(m.key)) : MODEL_VARIANTS.filter((m) => m.key !== "sonnet4");
    if (VARIANTS.length === 0) throw new Error(`No arms match. Use: ${MODEL_VARIANTS.map((m) => m.key).join(", ")}`);
    const apiKey = cleanKey(process.env.ANTHROPIC_API_KEY);
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY must be set.");
    const n = count ?? 5;
    const all: {
      evaluationId: string;
      question: string;
      marks: number | null;
      gsPaper: string | null;
      answerPoints: string[];
      storedPlan: unknown;
    }[] = await ctx.runQuery(internal.experimentsData.recentForPlanTest, { count: (n + (skip ?? 0)) * 3 });
    const items = all
      .filter((i) => {
        const p = i.storedPlan as { angles?: { queries?: string[] }[] } | null;
        return !!p?.angles?.some((a) => a.queries?.length);
      })
      .slice(skip ?? 0, (skip ?? 0) + n);
    if (items.length === 0) throw new Error("No completed evaluations with a saved research plan to test on.");
    const today = todayInIndia();

    const results = await Promise.all(
      items.map(async (item) => {
        const runs: ModelRun[] = await Promise.all(
          VARIANTS.map(async (variant) => {
            const started = Date.now();
            try {
              const research = await runResearch({
                question: item.question,
                marks: item.marks,
                answerPoints: item.answerPoints,
                gsPaper: item.gsPaper as GsPaper | null,
                apiKey,
                presetPlan: item.storedPlan as ResearchPlan,
                searchMode: "single",
                searchModel: variant.model,
                queryCapOverride: variant.maxQueries,
                writerModel: variant.writerModel,
              });
              return { variant, research, seconds: (Date.now() - started) / 1000, inr: searchInr(research) };
            } catch (err) {
              return { variant, research: null, error: err instanceof Error ? err.message.slice(0, 300) : String(err), seconds: (Date.now() - started) / 1000, inr: 0 };
            }
          }),
        );
        const plan = item.storedPlan as ResearchPlan;
        const context = `${planUserMessage(item.question, item.marks, item.answerPoints)}\n\nRESEARCH PLAN (every set used this; sets with fewer searches ran the first queries in order):\n${JSON.stringify(
          { question_focus: plan.question_focus, ideal_needs: plan.ideal_needs, angles: plan.angles },
          null,
          1,
        )}`;
        let review: Awaited<ReturnType<typeof compareModelsBlind>> | null = null;
        try {
          review = await compareModelsBlind(apiKey, context, runs);
        } catch (err) {
          console.error("Blind review failed", err);
        }
        return { item, runs, review };
      }),
    );

    type Tot = { inr: number; seconds: number; overall: number; n: number; wins: number; searches: number; findings: number; mustUse: number; failures: number };
    const totals = new Map<string, Tot>();
    let reviewInr = 0;
    const lines: string[] = [
      `# Search model and search count comparison (${today})`,
      "",
      `Every variant got the same saved research plan for each question, so only the search step differs. With 4 searches, the first 4 planned queries ran (fact-checks first). Scores are from a blind review by Claude Opus 5.5 (it did not know which variant produced which set). ₹ at ${INR_PER_USD} per dollar, list prices, search step only (no plan, no Gemini).`,
      "",
    ];
    for (const [qi, { item, runs, review }] of results.entries()) {
      if (review) reviewInr += review.reviewInr;
      lines.push(`## Question ${qi + 1}`, "", `> ${item.question}`, "", `Marks: ${item.marks ?? "?"} · Paper: ${item.gsPaper ?? "not given"} · Evaluation ${item.evaluationId}`, "");
      lines.push(
        "| Variant | Overall | Fact-checks | Gap coverage | Accuracy | Usefulness | Findings (must-use) | Searches | Tokens in / cache read / cache write / out (+ writer in/out) | ₹ | Seconds |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
      );
      for (const r of runs) {
        const s = review?.byKey.get(r.variant.key);
        const u = r.research?.usage;
        lines.push(
          `| ${r.variant.label}${r.error ? ` (failed: ${r.error})` : ""} | ${s?.overall ?? "-"} | ${s?.fact_checks ?? "-"} | ${s?.gap_coverage ?? "-"} | ${s?.accuracy ?? "-"} | ${s?.usefulness ?? "-"} | ${r.research?.findings?.length ?? 0} (${mustUse(r.research)}) | ${u?.searches ?? 0} | ${u?.inputTokens ?? 0} / ${u?.cacheReadTokens ?? 0} / ${u?.cacheWriteTokens ?? 0} / ${u?.outputTokens ?? 0}${r.research?.writer_usage ? ` (+ ${r.research.writer_usage.inputTokens} / ${r.research.writer_usage.outputTokens}; ${r.research.passages ?? 0} passages)` : ""} | ${r.inr.toFixed(2)} | ${r.seconds.toFixed(0)} |`,
        );
        const t = totals.get(r.variant.key) ?? { inr: 0, seconds: 0, overall: 0, n: 0, wins: 0, searches: 0, findings: 0, mustUse: 0, failures: 0 };
        t.mustUse += mustUse(r.research);
        t.inr += r.inr;
        t.seconds += r.seconds;
        t.searches += u?.searches ?? 0;
        t.findings += r.research?.findings?.length ?? 0;
        if (r.error) t.failures++;
        if (s) {
          t.overall += s.overall;
          t.n++;
        }
        if (review?.best === r.variant.key) t.wins++;
        totals.set(r.variant.key, t);
      }
      if (review) {
        const bestLabel = VARIANTS.find((m) => m.key === review.best)?.label ?? "tie";
        lines.push("", `**Reviewer:** ${review.summary}`, "", `Best set: ${bestLabel}`, "");
        for (const r of runs) {
          const problems = review.byKey.get(r.variant.key)?.problems ?? [];
          if (problems.length) lines.push(`- **${r.variant.label}:** ${problems.join(" · ")}`);
        }
      }
      lines.push("", "<details><summary>Findings</summary>", "");
      for (const r of runs) lines.push(`### ${r.variant.label}`, "", "```", findingsBlock(r.research), "```", "", `Queries run: ${(r.research?.queries_run ?? []).join(" | ")}`, "");
      lines.push("</details>", "");
    }

    const k = items.length;
    const summary = VARIANTS.map((m) => {
      const t = totals.get(m.key)!;
      return {
        variant: m.label,
        avgOverall: t.n ? Number((t.overall / t.n).toFixed(1)) : null,
        best: `${t.wins} of ${k}`,
        avgInr: Number((t.inr / k).toFixed(2)),
        avgSeconds: Math.round(t.seconds / k),
        avgSearches: Number((t.searches / k).toFixed(1)),
        avgFindings: Number((t.findings / k).toFixed(1)),
        avgMustUse: Number((t.mustUse / k).toFixed(1)),
        failures: t.failures,
      };
    });
    lines.splice(
      4,
      0,
      "## Summary (average per question)",
      "",
      "| Variant | Overall score | Judged best | ₹ search step | Seconds | Searches | Findings | Must-use | Failures |",
      "|---|---|---|---|---|---|---|---|---|",
      ...summary.map((s) => `| ${s.variant} | ${s.avgOverall ?? "-"} | ${s.best} | ${s.avgInr} | ${s.avgSeconds} | ${s.avgSearches} | ${s.avgFindings} | ${s.avgMustUse} | ${s.failures} |`),
      "",
      `Blind review cost ₹${reviewInr.toFixed(2)} in total.`,
      "",
    );

    const storageId = await ctx.storage.store(new Blob([lines.join("\n")], { type: "text/markdown" }));
    const reportUrl = await ctx.storage.getUrl(storageId);
    return { reportUrl, questions: k, summary };
  },
});


// ---------------------------------------------------------------------------
// Search step on Gemini Flash with Google Search vs the Sonnet research already
// saved on each evaluation. Gemini gets the SAME saved Sonnet plan (angles,
// queries, student facts), so only the search step differs. Opus reviews the
// two finding sets blind.
//
//   npx convex run experiments:compareGeminiSearch '{"count": 3}'
// ---------------------------------------------------------------------------

/** Gemini 3.8 Flash list price from 1 Jan 2027 (USD per 1M), and Google Search grounding after the 5,000 free searches a month. */
const GEMINI_JAN = { input: 1.5, output: 7.5 };
const GEMINI_SEARCH_USD = 0.014;

const PAIR_SCHEMA = {
  type: "object",
  properties: {
    sets: MULTI_COMPARE_SCHEMA_SETS(),
    best: { type: "string", description: "A, B, or tie" },
    summary: { type: "string", description: "Two or three plain sentences" },
  },
  required: ["sets", "best", "summary"],
  additionalProperties: false,
};

function MULTI_COMPARE_SCHEMA_SETS() {
  return SEARCH_COMPARE_SCHEMA.properties.sets;
}

const BLIND_PAIR_SYSTEM =
  "You review two sets of current-affairs findings gathered for grading a UPSC Mains answer. Both came from the same research plan (shown). Judge each set against the plan, the question and the student's points: did it answer the fact-checks, fill the ideal-answer gaps, state facts exactly with dates and good sources (official and reputed sources over coaching or exam-prep sites), and stay useful for grading? Be strict and concrete. Use your own knowledge to flag claims that look wrong or overstated.";

/** Same blind comparison, judged by a Gemini model (cheaper; used for the nightly library reviews). */
async function blindPairGemini(geminiKey: string, model: string, context: string, first: Research | null, second: Research | null) {
  const ai = new GoogleGenAI({ apiKey: geminiKey });
  const res = await ai.models.generateContent({
    model,
    contents: `${context}\n\nFINDINGS A:\n${findingsBlock(first)}\n\nFINDINGS B:\n${findingsBlock(second)}`,
    config: { systemInstruction: BLIND_PAIR_SYSTEM, responseMimeType: "application/json", responseJsonSchema: PAIR_SCHEMA },
  });
  const usage = res.usageMetadata;
  const price = model.includes("flash") ? GEMINI_JAN : { input: 2, output: 12 };
  const inr = (((usage?.promptTokenCount ?? 0) * price.input + ((usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0)) * price.output) / 1_000_000) * INR_PER_USD;
  return { text: res.text ?? "", inr };
}

export async function blindPair(apiKey: string, context: string, a: Research | null, b: Research | null, judge?: { model: string; geminiKey: string }) {
  const swap = Math.random() < 0.5;
  const [first, second] = swap ? [b, a] : [a, b];
  if (judge && judge.model.startsWith("gemini")) {
    const g = await blindPairGemini(judge.geminiKey, judge.model, context, first, second);
    return readPair(g.text, swap, g.inr);
  }
  const client = new Anthropic({ apiKey });
  const msg = await client.beta.messages
    .stream({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "high",
        format: { type: "json_schema", schema: PAIR_SCHEMA as unknown as Record<string, unknown> },
      },
      system: BLIND_PAIR_SYSTEM,
      messages: [{ role: "user", content: `${context}\n\nFINDINGS A:\n${findingsBlock(first)}\n\nFINDINGS B:\n${findingsBlock(second)}` }],
    })
    .finalMessage();
  const text = msg.content
    .filter((x): x is Anthropic.Beta.BetaTextBlock => x.type === "text")
    .map((x) => x.text)
    .join("");
  return readPair(text, swap, inr("claude-opus-5-5", msg.usage.input_tokens, msg.usage.output_tokens));
}

function readPair(text: string, swap: boolean, reviewInr: number) {
  const parsed = JSON.parse(text) as {
    sets: { letter: string; fact_checks: number; gap_coverage: number; accuracy: number; usefulness: number; overall: number; problems: string[] }[];
    best: string;
    summary: string;
  };
  const rowA = parsed.sets.find((p) => p.letter.trim().toUpperCase() === "A");
  const rowB = parsed.sets.find((p) => p.letter.trim().toUpperCase() === "B");
  const sonnet = swap ? rowB : rowA;
  const gemini = swap ? rowA : rowB;
  const bestLetter = parsed.best.trim().toUpperCase();
  const best = bestLetter === "A" ? (swap ? "gemini" : "sonnet") : bestLetter === "B" ? (swap ? "sonnet" : "gemini") : "tie";
  return { sonnet, gemini, best, summary: parsed.summary, reviewInr };
}

export const compareGeminiSearch = internalAction({
  args: { count: v.optional(v.number()), skip: v.optional(v.number()), freshSonnet: v.optional(v.boolean()), queries: v.optional(v.number()), thinking: v.optional(v.union(v.literal("minimal"), v.literal("low"), v.literal("medium"), v.literal("high"))), batch: v.optional(v.boolean()) },
  handler: async (ctx, { count, skip, freshSonnet, queries, thinking, batch }) => {
    // Default: run Sonnet again now on the same plan and cap, instead of the saved (older, sometimes 12-search) research.
    const fresh = freshSonnet ?? true;
    const apiKey = cleanKey(process.env.ANTHROPIC_API_KEY);
    const geminiKey = cleanKey(process.env.GEMINI_API_KEY);
    if (!apiKey || !geminiKey) throw new Error("ANTHROPIC_API_KEY and GEMINI_API_KEY must be set.");
    const n = count ?? 3;
    const all: {
      evaluationId: string;
      question: string;
      marks: number | null;
      gsPaper: string | null;
      answerPoints: string[];
      storedPlan: unknown;
      storedResearch: unknown;
    }[] = await ctx.runQuery(internal.experimentsData.recentForPlanTest, { count: (n + (skip ?? 0)) * 3 });
    const items = all
      .filter((i) => {
        const p = i.storedPlan as { angles?: { queries?: string[] }[] } | null;
        const r = i.storedResearch as Research | null;
        return !!p?.angles?.some((a) => a.queries?.length) && !!r?.findings?.length;
      })
      .slice(skip ?? 0, (skip ?? 0) + n);
    if (items.length === 0) throw new Error("No completed evaluations with saved Sonnet research to compare against.");
    const today = todayInIndia();

    const results = await Promise.all(
      items.map(async (item) => {
        const started = Date.now();
        let gemini: Research | null = null;
        let error: string | undefined;
        const base = {
          question: item.question,
          marks: item.marks,
          answerPoints: item.answerPoints,
          gsPaper: item.gsPaper as GsPaper | null,
          apiKey,
          queryCapOverride: queries,
        };
        // Each run gets its own copy of the plan (runResearch trims it to the search cap in place).
        const [g, s] = await Promise.all([
          runResearch({ ...base, presetPlan: structuredClone(item.storedPlan) as ResearchPlan, geminiSearch: { apiKey: geminiKey, thinking, batch } }).catch((err) => {
            error = err instanceof Error ? err.message.slice(0, 300) : String(err);
            return null;
          }),
          fresh
            ? runResearch({ ...base, presetPlan: structuredClone(item.storedPlan) as ResearchPlan }).catch((err) => {
                console.error("Fresh Sonnet run failed; using the saved research", err);
                return null;
              })
            : Promise.resolve(null),
        ]);
        gemini = g;
        const sonnet = (s ?? item.storedResearch) as Research;
        const seconds = (Date.now() - started) / 1000;
        // Both runs used the same trimmed plan; show the reviewer that one.
        const plan = (gemini?.plan ?? sonnet.plan ?? item.storedPlan) as ResearchPlan;
        const context = `${planUserMessage(item.question, item.marks, item.answerPoints)}\n\nRESEARCH PLAN (both sets used this):\n${JSON.stringify(
          { question_focus: plan.question_focus, ideal_needs: plan.ideal_needs, angles: plan.angles },
          null,
          1,
        )}`;
        let review: Awaited<ReturnType<typeof blindPair>> | null = null;
        try {
          review = await blindPair(apiKey, context, sonnet, gemini);
        } catch (err) {
          console.error("Blind review failed", err);
        }
        return { item, sonnet, gemini, error, seconds, review };
      }),
    );

    const mustUse = (r: Research | null) => r?.findings?.filter((f) => f.priority === "must-use").length ?? 0;
    const geminiTokensInr = (r: Research | null) =>
      r?.usage ? ((r.usage.inputTokens * GEMINI_JAN.input + r.usage.outputTokens * GEMINI_JAN.output) / 1_000_000) * INR_PER_USD : 0;
    const geminiSearchInr = (r: Research | null) => (r?.usage?.searches ?? 0) * GEMINI_SEARCH_USD * INR_PER_USD;

    const lines: string[] = [
      `# Search step: Sonnet (saved) vs Gemini Flash + Google Search (${today})`,
      "",
      `Gemini got the same saved Sonnet plan for each answer, so only the search step differs. ${fresh ? "Sonnet was run again now on the same plan with the same search cap, so both had the same queries." : "The Sonnet findings are the ones saved with the evaluation."} Scores are from a blind review by Claude Opus 5.5. ₹ at ${INR_PER_USD} per dollar. ${fresh ? "Sonnet ₹ is the search step only (the plan was reused)." : "Sonnet ₹ includes its ₹2-ish plan call (saved together)."} Gemini ₹ uses the price from 1 Jan 2027; Google searches are free for the first 5,000 a month, then $14 per 1,000 (shown separately).`,
      "",
    ];
    const tot = { sOverall: 0, gOverall: 0, n: 0, sWins: 0, gWins: 0, sInr: 0, gTok: 0, gSearchInr: 0, gSearches: 0, sF: 0, gF: 0, sM: 0, gM: 0, gUnverified: 0 };
    let reviewInr = 0;
    for (const [qi, r] of results.entries()) {
      if (r.review) reviewInr += r.review.reviewInr;
      const sInr = searchInr(r.sonnet);
      tot.sInr += sInr;
      tot.gTok += geminiTokensInr(r.gemini);
      tot.gSearchInr += geminiSearchInr(r.gemini);
      tot.gSearches += r.gemini?.usage?.searches ?? 0;
      tot.sF += r.sonnet.findings?.length ?? 0;
      tot.gF += r.gemini?.findings?.length ?? 0;
      tot.sM += mustUse(r.sonnet);
      tot.gM += mustUse(r.gemini);
      tot.gUnverified += r.gemini?.findings?.filter((f) => !f.verified_link).length ?? 0;
      if (r.review?.sonnet && r.review?.gemini) {
        tot.sOverall += r.review.sonnet.overall;
        tot.gOverall += r.review.gemini.overall;
        tot.n++;
      }
      if (r.review?.best === "sonnet") tot.sWins++;
      if (r.review?.best === "gemini") tot.gWins++;
      lines.push(`## Answer ${qi + 1}`, "", `> ${r.item.question}`, "", `Marks: ${r.item.marks ?? "?"} · Paper: ${r.item.gsPaper ?? "not given"} · Evaluation ${r.item.evaluationId}`, "");
      lines.push(
        "| Search step | Overall | Fact-checks | Gap coverage | Accuracy | Usefulness | Findings (must-use) | Searches | ₹ |",
        "|---|---|---|---|---|---|---|---|---|",
      );
      const row = (label: string, s: { overall: number; fact_checks: number; gap_coverage: number; accuracy: number; usefulness: number } | undefined, res: Research | null, money: string) =>
        `| ${label} | ${s?.overall ?? "-"} | ${s?.fact_checks ?? "-"} | ${s?.gap_coverage ?? "-"} | ${s?.accuracy ?? "-"} | ${s?.usefulness ?? "-"} | ${res?.findings?.length ?? 0} (${mustUse(res)}) | ${res?.usage?.searches ?? 0} | ${money} |`;
      lines.push(row(`Sonnet (${fresh ? "fresh" : "saved"}, ${r.sonnet.search_model ?? r.sonnet.model ?? "?"})`, r.review?.sonnet, r.sonnet, sInr.toFixed(2)));
      lines.push(
        row(
          `Gemini Flash + Google Search${r.error ? ` (failed: ${r.error})` : ""}`,
          r.review?.gemini,
          r.gemini,
          `${geminiTokensInr(r.gemini).toFixed(2)} tokens + ${geminiSearchInr(r.gemini).toFixed(2)} searches after free tier`,
        ),
      );
      if (r.review) {
        lines.push("", `**Reviewer:** ${r.review.summary}`, "", `Better set: ${r.review.best}`, "");
        if (r.review.sonnet?.problems.length) lines.push(`- **Sonnet:** ${r.review.sonnet.problems.join(" · ")}`);
        if (r.review.gemini?.problems.length) lines.push(`- **Gemini:** ${r.review.gemini.problems.join(" · ")}`);
      }
      lines.push(
        "",
        "<details><summary>Findings</summary>",
        "",
        `### Sonnet (${fresh ? "fresh" : "saved"})`,
        "",
        "```",
        findingsBlock(r.sonnet),
        "```",
        "",
        "### Gemini Flash + Google Search",
        "",
        "```",
        findingsBlock(r.gemini),
        "```",
        "",
        `Sonnet's searches: ${(r.sonnet?.queries_run ?? []).join(" | ")}`,
        "",
        `Gemini's searches: ${(r.gemini?.queries_run ?? []).join(" | ")}`,
        "",
        `Gemini note: ${r.gemini?.note ?? ""}`,
        "",
        `Gemini's sources: ${(r.gemini?.sources_seen ?? []).map((x) => x.title).join(", ")}`,
        "",
        "</details>",
        "",
      );
    }
    const k = items.length;
    const summary = {
      answers: k,
      sonnet: {
        avgOverall: tot.n ? Number((tot.sOverall / tot.n).toFixed(1)) : null,
        judgedBetter: `${tot.sWins} of ${k}`,
        avgInr: Number((tot.sInr / k).toFixed(2)),
        avgFindings: Number((tot.sF / k).toFixed(1)),
        avgMustUse: Number((tot.sM / k).toFixed(1)),
      },
      gemini: {
        avgOverall: tot.n ? Number((tot.gOverall / tot.n).toFixed(1)) : null,
        judgedBetter: `${tot.gWins} of ${k}`,
        avgInrTokens: Number((tot.gTok / k).toFixed(2)),
        avgInrSearchesAfterFreeTier: Number((tot.gSearchInr / k).toFixed(2)),
        avgSearches: Number((tot.gSearches / k).toFixed(1)),
        avgFindings: Number((tot.gF / k).toFixed(1)),
        avgMustUse: Number((tot.gM / k).toFixed(1)),
        findingsWithUnseenSource: tot.gUnverified,
        failures: results.filter((r) => r.error).length,
      },
      blindReviewInr: Number(reviewInr.toFixed(2)),
    };
    lines.splice(4, 0, "## Summary", "", "```", JSON.stringify(summary, null, 1), "```", "");
    const storageId = await ctx.storage.store(new Blob([lines.join("\n")], { type: "text/markdown" }));
    const reportUrl = await ctx.storage.getUrl(storageId);
    return { reportUrl, summary };
  },
});
