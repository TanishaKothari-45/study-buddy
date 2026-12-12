"use node";

/**
 * Split research, QUESTION BANK ONLY. Typed questions never come here: they keep
 * the normal per-answer research in research.ts, prompts untouched.
 *
 * 1. Shared question research: a plan from the question alone (no student answer)
 *    plus the usual web search. Made the first time any student answers that bank
 *    question, saved in `bankResearch`, reused by every student for
 *    BANK_RESEARCH_TTL_DAYS (default 7), then made again.
 * 2. Per-answer fact-check: picks out the current-affairs facts this student used,
 *    checks each against the shared findings, and searches (at most 3) only for
 *    what they don't settle. No facts, no searches.
 *
 * Gemini then gets the shared findings + this student's fact-checks in the same
 * format as normal research.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  type GsPaper,
  type Research,
  type ResearchFinding,
  type ResearchPlan,
  FINDINGS_JSON_FORMAT,
  PLAN_SCHEMA,
  extractJson,
  findingRules,
  normaliseUrl,
  runResearch,
  todayInIndia,
} from "./research";
import { ANGLE_LABELS, type Angle, sourcesFor, taxonomyForPrompt } from "./evaluation/currentAffairsTaxonomy";
import { type Observation, claudeUsage, promptVersion } from "./tracing";
import type { BankQuestion } from "./questionBank/questions";

const DEFAULT_MODEL = "claude-sonnet-5-5";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** Same cap as normal research (research.ts MAX_QUERIES). */
const MAX_QUERIES = 5;
const MAX_FACT_CHECK_SEARCHES = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const ANGLES = Object.keys(ANGLE_LABELS) as Angle[];

/** Plan schema for shared research: no answer map, no student facts, no fact-check angles. */
const BANK_PLAN_SCHEMA = (() => {
  const s = structuredClone(PLAN_SCHEMA) as unknown as {
    properties: Record<string, unknown> & { angles: { items: { properties: { job: { enum: string[]; description: string } } } } };
    required: string[];
  };
  delete s.properties.answer_map;
  delete s.properties.student_ca_facts;
  s.required = s.required.filter((k) => k !== "answer_map" && k !== "student_ca_facts");
  s.properties.angles.items.properties.job.enum = ["ideal_gap", "extra"];
  s.properties.angles.items.properties.job.description =
    "ideal_gap: an ideal dimension where a recent development would most change marks, the ones a typical answer is most likely to miss first. extra: other ideal dimensions.";
  return s;
})();

export function bankPlanSystemPrompt(today: string, paper?: GsPaper | null) {
  return `You plan current-affairs research for grading UPSC Civil Services Mains answers to one question. Today is ${today}.
This research is shared by every student who answers this question, so plan from the question alone. The research must serve what an IDEAL answer to this question needs.

Work in this order:

1. AREA. Classify the question to exactly one subtopic from the taxonomy below (use its id exactly).${paper ? ` This is a ${paper} question, so the list only has ${paper} subtopics.` : ""}

2. FOCUS. State in one sentence what the question really asks, read from its directive and key terms. Research must serve that focus, not the wider topic.

3. IDEAL NEEDS. Sketch what a top answer must cover: each key demand of the question, and under it the dimensions a top answer would address (one short line each). Match the depth to the marks. Include "why it matters today": the latest event, report, data or judgment that makes this question relevant now.

4. STATIC CHECK. If the question is purely conceptual or historical and recent developments would add little, set is_static and return at most one angle.

5. ANGLES, in two jobs, in this order:
   a. ideal_gap: the ideal dimensions where a recent development would most change marks, the ones a typical answer is most likely to miss first.
      If the question has a recent trigger, the first ideal_gap angle is "why it matters today" (one query).
   b. extra: other ideal dimensions, only if the budget allows.
   Every angle names the ideal dimension it serves, and leaves student_line empty. Drop any angle that serves the wider topic but no ideal dimension.
   (The student's own facts are checked separately, so plan no fact-check angles.)

6. QUERIES. 2 or 3 per angle, at most ${MAX_QUERIES} in total, spent in job order. Within each angle, order the queries by relevance and importance, most important first. Write them in news/search-engine language, not exam language, each aimed at a specific kind of development: a named act or bill, a court ruling, a committee or report, a scheme, a data release or an event. Add year words ("${today.slice(0, 4)}", "${Number(today.slice(0, 4)) - 1}") where it helps recency. Never copy the question text as a query.

Angle types: ${ANGLES.map((a) => `${a} (${ANGLE_LABELS[a]})`).join("; ")}.

Taxonomy (id | path | usual angles):
${taxonomyForPrompt(paper)}`;
}

export function bankFactCheckSystemPrompt(today: string, maxSearches: number, maxMustUse: number) {
  return `You check the current-affairs facts a student used in a UPSC Mains answer. Today is ${today}.

First, pick out every current-affairs fact in the student's points below: a scheme, law, bill, judgment, committee, report, data point or event, exactly as the student wrote it, even if it looks wrong. If there are none, reply with empty findings straight away and do not search.

For each fact: first look for it in the research findings given. If they settle it, use them and do not search. Otherwise search for it with the web_search tool (at most ${maxSearches} searches in total, official sources first). Group related facts into one search where you can.

Give a verdict for each fact: correct / outdated / wrong, with the correct value if it is not correct, and the source.

${findingRules(today, maxMustUse)}
Every finding here is a fact-check: job = "fact_check", student_line = the student's fact as written, and check + correct_value filled in. Use the URL of the shared finding or of the page you searched.

When you're done, reply with ONLY this JSON (no prose, no code fence):
${FINDINGS_JSON_FORMAT.replace('{"findings":', '{"facts":["<each current-affairs fact the student used, as written>"],"findings":')}`;
}

/** Changes whenever the bank prompts change; cached research made with older prompts is made again. */
export const BANK_RESEARCH_PROMPT_VERSION = promptVersion(bankPlanSystemPrompt("YYYY-MM-DD", null), bankFactCheckSystemPrompt("YYYY-MM-DD", MAX_FACT_CHECK_SEARCHES, 4));

function ttlMs(): number {
  const days = Number(process.env.BANK_RESEARCH_TTL_DAYS);
  return (Number.isFinite(days) && days > 0 ? days : 7) * DAY_MS;
}

const text = (content: Anthropic.Beta.BetaContentBlock[]) =>
  content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");

/** Shared research for one bank question: plan from the question alone, then the normal search step. */
async function makeSharedResearch(q: BankQuestion, apiKey: string, trace: Observation | undefined): Promise<Research> {
  const today = todayInIndia();
  const model = process.env.RESEARCH_MODEL || DEFAULT_MODEL;
  const client = new Anthropic({ apiKey });
  const user = `Question (${q.marks} marks):\n${q.text}`;
  const gen = trace?.child("bank research plan (shared)", {
    type: "generation",
    model,
    input: [{ role: "user", content: user }],
    modelParameters: { effort: "medium", max_tokens: 8000, output: "json_schema" },
    metadata: { prompt_version: BANK_RESEARCH_PROMPT_VERSION, bank_question: q.id },
  });
  let msg;
  try {
    msg = await client.beta.messages
      .stream({
        model,
        max_tokens: 8000,
        betas: [FALLBACK_BETA],
        fallbacks: "default",
        output_config: { effort: "medium", format: { type: "json_schema", schema: BANK_PLAN_SCHEMA as unknown as Record<string, unknown> } },
        system: bankPlanSystemPrompt(today, q.paper),
        messages: [{ role: "user", content: user }],
      })
      .finalMessage();
  } catch (err) {
    gen?.end({ error: err });
    throw err;
  }
  const planText = text(msg.content);
  gen?.end({ output: planText, model: msg.model, usage: claudeUsage(msg.usage), metadata: { stop_reason: msg.stop_reason } });
  if (msg.stop_reason === "refusal") throw new Error("The research planner declined this question.");
  const plan = JSON.parse(planText) as ResearchPlan;
  plan.answer_map = [];
  plan.student_ca_facts = [];
  for (const a of plan.angles) a.student_line = "";

  // The normal search step, unchanged, with this plan.
  const r = await runResearch({
    question: q.text,
    marks: q.marks,
    answerPoints: [],
    gsPaper: q.paper,
    apiKey,
    trace,
    presetPlan: plan,
    sharedQuestion: true,
  });
  r.usage = {
    ...(r.usage ?? { inputTokens: 0, outputTokens: 0, searches: 0 }),
    inputTokens: (r.usage?.inputTokens ?? 0) + msg.usage.input_tokens,
    outputTokens: (r.usage?.outputTokens ?? 0) + msg.usage.output_tokens,
  };
  r.answer_points = [];
  return r;
}

/** This student's fact-check against the shared findings, searching only for what they don't settle. */
async function factCheck(
  shared: Research,
  q: BankQuestion,
  answerPoints: string[],
  apiKey: string,
  trace: Observation | undefined,
): Promise<{ findings: ResearchFinding[]; facts: string[]; searches: number; inputTokens: number; outputTokens: number }> {
  const today = todayInIndia();
  const model = process.env.RESEARCH_SEARCH_MODEL || DEFAULT_MODEL;
  const client = new Anthropic({ apiKey });
  const maxMustUse = q.marks === 10 ? 3 : 4;
  const sharedBlock = (shared.findings ?? [])
    .map((f, i) => `${i + 1}. [${f.dimension || "question"}] ${f.finding} · Status: ${f.status || "n/a"} · ${f.date} · ${f.source_title} · ${f.url}`)
    .join("\n");
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: "user",
      content: `Question (${q.marks} marks):\n${q.text}

What the student wrote (main points, in order):
${answerPoints.map((p, i) => `${i + 1}. ${p}`).join("\n")}

Research findings already made for this question:
${sharedBlock || "(none)"}`,
    },
  ];
  let allowed = sourcesFor(shared.plan?.subtopic_id ?? "");
  const seen = new Set((shared.findings ?? []).map((f) => normaliseUrl(f.url)));
  let inputTokens = 0;
  let outputTokens = 0;
  let searches = 0;
  let finalText = "";
  let containerId: string | undefined;
  for (let i = 0; i < 6; i++) {
    const gen = trace?.child(i === 0 ? "bank fact-check" : `bank fact-check (resume ${i})`, {
      type: "generation",
      model,
      modelParameters: { effort: "medium", max_tokens: 16000, max_uses: Math.max(1, MAX_FACT_CHECK_SEARCHES - searches) },
      metadata: { prompt_version: BANK_RESEARCH_PROMPT_VERSION, bank_question: q.id },
    });
    let msg;
    try {
      msg = await client.beta.messages
        .stream({
          model,
          max_tokens: 16000,
          betas: [FALLBACK_BETA],
          fallbacks: "default",
          cache_control: { type: "ephemeral" },
          output_config: { effort: "medium" },
          system: bankFactCheckSystemPrompt(today, MAX_FACT_CHECK_SEARCHES, maxMustUse),
          ...(containerId ? { container: containerId } : {}),
          tools: [
            {
              type: "web_search_20260318",
              name: "web_search",
              max_uses: Math.max(1, MAX_FACT_CHECK_SEARCHES - searches),
              ...(allowed.length ? { allowed_domains: allowed } : {}),
            },
          ],
          messages,
        })
        .finalMessage();
    } catch (err) {
      gen?.end({ error: err });
      // Same as research.ts: drop sites the API refuses and try again.
      const m = (err instanceof Error ? err.message : String(err)).match(/domains are not accessible[^[]*\[([^\]]*)\]/);
      const blocked = m ? [...m[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map((x) => x[1] ?? x[2]) : [];
      if (!blocked.length) throw err;
      allowed = allowed.filter((d) => !blocked.includes(d));
      continue;
    }
    inputTokens += msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0);
    outputTokens += msg.usage.output_tokens;
    searches += msg.usage.server_tool_use?.web_search_requests ?? 0;
    if (msg.container?.id) containerId = msg.container.id;
    for (const b of msg.content) {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
        for (const r of b.content) if (r.type === "web_search_result") seen.add(normaliseUrl(r.url));
      }
    }
    gen?.end({ output: text(msg.content), model: msg.model, usage: claudeUsage(msg.usage), metadata: { stop_reason: msg.stop_reason, searches } });
    if (msg.stop_reason === "refusal") throw new Error("The fact-check was declined.");
    if (msg.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
      continue;
    }
    const last = msg.content.map((b) => b.type).lastIndexOf("web_search_tool_result");
    finalText = text(msg.content.slice(last + 1));
    break;
  }
  if (!finalText.trim()) throw new Error("The fact-check didn't finish.");
  const parsed = extractJson(finalText) as { facts?: string[]; findings?: Omit<ResearchFinding, "verified_link">[] };
  const findings = (parsed.findings ?? []).map((f) => ({
    ...f,
    job: "fact_check" as const,
    verified_link: seen.has(normaliseUrl(f.url ?? "")),
  }));
  return { findings, facts: parsed.facts ?? [], searches, inputTokens, outputTokens };
}

/**
 * Research for an answer to a bank question: the shared research (made now if
 * missing or stale) plus this student's fact-check. Throws on failure; the caller
 * falls back to normal research.
 */
export async function runBankResearch(
  ctx: ActionCtx,
  opts: { question: BankQuestion; answerPoints: string[]; apiKey: string; trace?: Observation },
): Promise<Research> {
  const span = opts.trace?.child("bank question research (split)", {
    type: "chain",
    input: { bank_question: opts.question.id, answer_points: opts.answerPoints },
    metadata: { prompt_version: BANK_RESEARCH_PROMPT_VERSION },
  });
  try {
    const cached = await ctx.runQuery(internal.questionBank.researchCache.latest, { questionId: opts.question.id });
    const fresh = cached && cached.promptVersion === BANK_RESEARCH_PROMPT_VERSION && Date.now() - cached.createdAt < ttlMs();
    let shared: Research;
    let researchedAt: number;
    if (fresh) {
      shared = cached.research as Research;
      researchedAt = cached.createdAt;
    } else {
      shared = await makeSharedResearch(opts.question, opts.apiKey, span);
      researchedAt = Date.now();
      // Only keep research that worked; a failed run is made again next time.
      if (shared.status !== "failed" && shared.plan) {
        await ctx.runMutation(internal.questionBank.researchCache.save, {
          questionId: opts.question.id,
          research: shared,
          promptVersion: BANK_RESEARCH_PROMPT_VERSION,
        });
      }
    }

    // The fact-check only runs when the student's points were read.
    let fc: Awaited<ReturnType<typeof factCheck>> | null = null;
    let fcStatus: "completed" | "skipped" | "failed" = "skipped";
    let fcError: string | undefined;
    if (opts.answerPoints.length && shared.status !== "skipped") {
      try {
        fc = await factCheck(shared, opts.question, opts.answerPoints, opts.apiKey, span);
        fcStatus = "completed";
      } catch (err) {
        // A failed fact-check still leaves the shared research usable.
        console.error("Bank fact-check failed", err);
        fcStatus = "failed";
        fcError = (err instanceof Error ? err.message : String(err)).slice(0, 200);
      }
    }

    const r: Research = {
      ...shared,
      findings: [...(fc?.findings ?? []), ...(shared.findings ?? [])],
      answer_points: opts.answerPoints,
      // This answer's own spend: the fact-check, plus the shared research only if it was made now.
      usage: {
        inputTokens: (fresh ? 0 : (shared.usage?.inputTokens ?? 0)) + (fc?.inputTokens ?? 0),
        outputTokens: (fresh ? 0 : (shared.usage?.outputTokens ?? 0)) + (fc?.outputTokens ?? 0),
        searches: (fresh ? 0 : (shared.usage?.searches ?? 0)) + (fc?.searches ?? 0),
      },
      shared: {
        questionId: opts.question.id,
        researchedAt,
        reused: !!fresh,
        factCheck: {
          status: fcStatus,
          facts: fc?.facts ?? [],
          searches: fc?.searches ?? 0,
          inputTokens: fc?.inputTokens ?? 0,
          outputTokens: fc?.outputTokens ?? 0,
          ...(fcError ? { error: fcError } : {}),
        },
      },
    };
    span?.end({
      output: { findings: r.findings?.length ?? 0, facts: fc?.facts ?? [] },
      metadata: { reused: !!fresh, fact_check: fcStatus, fact_check_searches: fc?.searches ?? 0, searches: r.usage?.searches },
    });
    return r;
  } catch (err) {
    span?.end({ error: err });
    throw err;
  }
}
