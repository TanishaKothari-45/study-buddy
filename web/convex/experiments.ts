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
 * Costs roughly ₹10 per question (three plans plus the blind comparison).
 */

import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { PLAN_SCHEMA, planSystemPrompt, planUserMessage, todayInIndia, type GsPaper } from "./research";

const INR_PER_USD = 88;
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

const cleanKey = (k: string | undefined) => (k ?? "").trim().replace(/^["']|["']$/g, "");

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
