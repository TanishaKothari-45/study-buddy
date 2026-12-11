"use node";

/**
 * Fan-out web search for current-affairs research (RESEARCH_SEARCH_MODE=fanout).
 *
 * Instead of one long conversation that runs every planned query in turn and
 * re-reads all earlier results before each new search, this runs one small
 * Claude call per planned query, all at the same time. Each call reads only a
 * short shared prefix (instructions, cached) plus its own query and results,
 * and returns at most two findings. Code then merges them into the same
 * finding format, order and caps as the single-conversation path.
 */

import Anthropic from "@anthropic-ai/sdk";
import { ANGLE_LABELS } from "./evaluation/currentAffairsTaxonomy";
import {
  type AngleJob,
  type ResearchFinding,
  type ResearchPlan,
  FINDINGS_JSON_FORMAT,
  extractJson,
  findingRules,
  normaliseUrl,
} from "./research";
import { type Observation, WEB_SEARCH_FEE_USD, claudeUsage } from "./tracing";

const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const MAX_RESUMES = 2;
const JOB_ORDER: Record<AngleJob, number> = { fact_check: 0, ideal_gap: 1, extra: 2 };
const PRIORITY_ORDER: Record<string, number> = { "must-use": 0, useful: 1, optional: 2 };
const JOB_LABEL: Record<AngleJob, string> = { fact_check: "FACT-CHECK", ideal_gap: "IDEAL GAP", extra: "EXTRA" };

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** The same for every call of one answer, so it is cached once and re-read cheaply. */
function fanoutSystemPrompt(today: string, maxMustUse: number): string {
  return `You research one planned search for grading a UPSC Mains answer. Today is ${today}.

You get the question, what it really asks, one research angle from the plan, and one search query. Run that query once with the web_search tool. If you are allowed a retry and the search returned nothing useful, you may retry once with different wording. Do not run any other search. Then return at most 2 findings from what you saw; return none if nothing is recent and relevant.

${findingRules(today, maxMustUse)}
When you're done, reply with ONLY this JSON (no prose, no code fence):
${FINDINGS_JSON_FORMAT}`;
}

type Task = {
  job: AngleJob;
  angleLabel: string;
  dimension: string;
  studentLine: string;
  why: string;
  query: string;
  maxUses: number;
};

export async function fanOutSearch(opts: {
  client: Anthropic;
  plan: ResearchPlan;
  question: string;
  marks: number | null;
  focus: string;
  area: string;
  today: string;
  maxFindings: number;
  maxMustUse: number;
  maxSearches: number;
  allowed: string[];
  model: string;
  effort: Effort;
  span?: Observation;
}) {
  // One task per planned query, in job order. Retries come only from searches
  // left over under the cap, given to the earliest (fact-check) tasks first.
  const tasks: Task[] = [];
  for (const a of opts.plan.angles) {
    for (const q of a.queries) {
      tasks.push({
        job: a.job ?? "extra",
        angleLabel: ANGLE_LABELS[a.angle] ?? a.angle,
        dimension: a.dimension ?? "?",
        studentLine: a.student_line ?? "",
        why: a.why,
        query: q,
        maxUses: 1,
      });
    }
  }
  tasks.sort((x, y) => JOB_ORDER[x.job] - JOB_ORDER[y.job]);
  let spare = Math.max(0, opts.maxSearches - tasks.length);
  for (const t of tasks) {
    if (spare <= 0) break;
    t.maxUses = 2;
    spare--;
  }

  let allowed = [...opts.allowed];
  const refused: string[] = [];
  const system = fanoutSystemPrompt(opts.today, opts.maxMustUse);
  const tool = () => ({
    type: "web_search_20260318" as const,
    name: "web_search" as const,
    allowed_domains: allowed,
  });

  // Write the shared prefix (tool + instructions) to the cache once, so the
  // parallel calls below read it instead of each paying to write it.
  let cacheWriteTokens = 0;
  let cacheReadTokens = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  try {
    const warm = await opts.client.beta.messages.create({
      model: opts.model,
      max_tokens: 0,
      output_config: { effort: opts.effort },
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      tools: [{ ...tool(), max_uses: 1 }],
      messages: [{ role: "user", content: "Ready." }],
    });
    cacheWriteTokens += warm.usage.cache_creation_input_tokens ?? 0;
    inputTokens += warm.usage.input_tokens;
  } catch (err) {
    console.warn("Fan-out cache pre-warm failed; continuing without it", err);
  }

  const runTask = async (t: Task, index: number) => {
    const user = `Question${opts.marks ? ` (${opts.marks} marks)` : ""}:\n${opts.question}

Syllabus area: ${opts.area}
What the question is really asking: ${opts.focus}

Angle: ${JOB_LABEL[t.job]} · ${t.angleLabel} · dimension: ${t.dimension}${t.studentLine ? ` · student wrote: "${t.studentLine}"` : ""}. ${t.why}
Query: "${t.query}"
Retry allowed: ${t.maxUses > 1 ? "yes, once" : "no"}`;
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: user }];
    const seen = new Map<string, { title: string; url: string; page_age: string | null }>();
    const queries: string[] = [];
    let searches = 0;
    let containerId: string | undefined;
    let usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

    for (let i = 0; i <= MAX_RESUMES + 2; i++) {
      const gen = opts.span?.child(`research search ${index + 1}${i ? ` (resume ${i})` : ""}`, {
        type: "generation",
        model: opts.model,
        input: i === 0 ? user : `[resumed turn ${i}]`,
        modelParameters: { effort: opts.effort, max_tokens: 8000, max_uses: Math.max(1, t.maxUses - searches), mode: "fanout" },
        metadata: { job: t.job, query: t.query },
      });
      let msg;
      try {
        msg = await opts.client.beta.messages
          .stream({
            model: opts.model,
            max_tokens: 8000,
            betas: [FALLBACK_BETA],
            fallbacks: "default",
            output_config: { effort: opts.effort },
            system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
            ...(containerId ? { container: containerId } : {}),
            tools: [{ ...tool(), max_uses: Math.max(1, t.maxUses - searches) }],
            messages,
          })
          .finalMessage();
      } catch (err) {
        gen?.end({ error: err });
        // Some sites block Anthropic's crawler; drop them and try again.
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
      usage = {
        input: usage.input + msg.usage.input_tokens,
        output: usage.output + msg.usage.output_tokens,
        cacheRead: usage.cacheRead + (msg.usage.cache_read_input_tokens ?? 0),
        cacheWrite: usage.cacheWrite + (msg.usage.cache_creation_input_tokens ?? 0),
      };
      const n = msg.usage.server_tool_use?.web_search_requests ?? 0;
      searches += n;
      if (msg.container?.id) containerId = msg.container.id;
      for (const block of msg.content) {
        if (block.type === "server_tool_use" && block.name === "web_search") {
          const q = (block.input as { query?: string })?.query;
          if (q) queries.push(q);
        }
        if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const r of block.content) {
            if (r.type === "web_search_result") seen.set(normaliseUrl(r.url), { title: r.title, url: r.url, page_age: r.page_age ?? null });
          }
        }
      }
      gen?.end({
        output: msg.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.Beta.BetaTextBlock).text).join(""),
        model: msg.model,
        usage: claudeUsage(msg.usage),
        metadata: { stop_reason: msg.stop_reason, searches: n, search_fee_usd: n * WEB_SEARCH_FEE_USD },
        ...(msg.stop_reason === "refusal" ? { error: "refusal" } : {}),
      });
      if (msg.stop_reason === "refusal") return { findings: [], seen, queries, searches, usage };
      if (msg.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
        continue;
      }
      const lastResult = msg.content.map((b) => b.type).lastIndexOf("web_search_tool_result");
      const text = msg.content
        .slice(lastResult + 1)
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      let findings: Omit<ResearchFinding, "verified_link">[] = [];
      try {
        findings = ((extractJson(text) as { findings?: Omit<ResearchFinding, "verified_link">[] }).findings ?? []).slice(0, 2);
      } catch {
        findings = [];
      }
      // The plan decides the job; keep it even if the model relabels it.
      return { findings: findings.map((f) => ({ ...f, job: t.job })), seen, queries, searches, usage };
    }
    return { findings: [], seen, queries, searches, usage };
  };

  // One failed search shouldn't sink the rest.
  const settled = await Promise.allSettled(tasks.map((t, i) => runTask(t, i)));
  const results = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const failed = settled.filter((r) => r.status === "rejected").length;
  if (results.length === 0) {
    const first = settled.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    throw first?.reason ?? new Error("Every research search failed.");
  }

  const seen = new Map<string, { title: string; url: string; page_age: string | null }>();
  const queriesRun: string[] = [];
  let searches = 0;
  for (const r of results) {
    r.seen.forEach((v, k) => seen.set(k, v));
    queriesRun.push(...r.queries);
    searches += r.searches;
    inputTokens += r.usage.input;
    outputTokens += r.usage.output;
    cacheReadTokens += r.usage.cacheRead;
    cacheWriteTokens += r.usage.cacheWrite;
  }

  // Merge: drop duplicates, fact-checks first, then by priority; keep the
  // must-use cap and the overall cap the single-conversation path uses.
  const unique = new Map<string, Omit<ResearchFinding, "verified_link">>();
  for (const r of results) {
    for (const f of r.findings) {
      const key = `${normaliseUrl(f.url ?? "")}|${(f.finding ?? "").toLowerCase().slice(0, 60)}`;
      const prev = unique.get(key);
      if (!prev || (PRIORITY_ORDER[f.priority ?? "optional"] ?? 2) < (PRIORITY_ORDER[prev.priority ?? "optional"] ?? 2)) {
        unique.set(key, f);
      }
    }
  }
  const sorted = [...unique.values()].sort(
    (a, b) =>
      (a.job === "fact_check" ? -1 : 0) - (b.job === "fact_check" ? -1 : 0) ||
      (PRIORITY_ORDER[a.priority ?? "optional"] ?? 2) - (PRIORITY_ORDER[b.priority ?? "optional"] ?? 2) ||
      JOB_ORDER[a.job ?? "extra"] - JOB_ORDER[b.job ?? "extra"],
  );
  let mustUse = 0;
  const findings: ResearchFinding[] = sorted
    .map((f) => {
      if (f.priority === "must-use") {
        mustUse++;
        if (mustUse > opts.maxMustUse) return { ...f, priority: "useful" as const };
      }
      return f;
    })
    .sort(
      (a, b) =>
        (a.job === "fact_check" ? -1 : 0) - (b.job === "fact_check" ? -1 : 0) ||
        (PRIORITY_ORDER[a.priority ?? "optional"] ?? 2) - (PRIORITY_ORDER[b.priority ?? "optional"] ?? 2),
    )
    .slice(0, opts.maxFindings)
    .map((f) => ({ ...f, verified_link: seen.has(normaliseUrl(f.url ?? "")) }));

  const notes = [
    failed ? `${failed} of ${tasks.length} searches failed.` : "",
    refused.length ? `Sites that block search and were skipped: ${[...new Set(refused)].join(", ")}.` : "",
  ].filter(Boolean);

  return {
    findings,
    queriesRun,
    sourcesSeen: [...seen.values()],
    searches,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    allowed,
    note: notes.join(" ") || undefined,
  };
}
