"use node";

/**
 * Current-affairs research for an evaluation, run before Gemini grades.
 *
 * 1. Plan: classify the question to a syllabus subtopic, work out what the
 *    question is really about, pick the angles that matter, and write
 *    several search queries per angle.
 * 2. Search: Claude's web search, restricted to that subtopic's sources
 *    (plus PIB, PRS, The Hindu, Indian Express), returns 5–7 dated findings
 *    with links from the last ~24 months.
 *
 * Gemini then grades current affairs against these findings only.
 */

import Anthropic from "@anthropic-ai/sdk";
import {
  type Paper,
  ANGLE_LABELS,
  type Angle,
  findSubtopic,
  sourcesFor,
  taxonomyForPrompt,
} from "./evaluation/currentAffairsTaxonomy";

export type GsPaper = Paper["id"];

const DEFAULT_RESEARCH_MODEL = "claude-opus-5-5";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const MAX_PAUSE_RESUMES = 4;

export type ResearchPlan = {
  subtopic_id: string;
  question_focus: string;
  is_static: boolean;
  angles: {
    angle: Angle;
    serves: "student_point" | "gap" | "question";
    target: string;
    why: string;
    queries: string[];
  }[];
};

export type ResearchFinding = {
  angle: string;
  finding: string;
  date: string;
  source_title: string;
  url: string;
  why_it_matters: string;
  links_to?: { kind: "student_point" | "gap" | "question"; target: string };
  verified_link: boolean;
};

export type Research = {
  status: "completed" | "skipped" | "failed";
  model?: string;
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
  usage?: { inputTokens: number; outputTokens: number; searches: number };
};

const ANGLES = Object.keys(ANGLE_LABELS) as Angle[];

const PLAN_SCHEMA = {
  type: "object",
  properties: {
    subtopic_id: { type: "string", description: "Exact id from the taxonomy list" },
    question_focus: {
      type: "string",
      description: "One sentence: what the question actually asks the student to address",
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
          serves: {
            type: "string",
            enum: ["student_point", "gap", "question"],
            description: "student_point: verify or update something the student wrote. gap: something the question demands that the answer lacks. question: a dimension of the question in general.",
          },
          target: {
            type: "string",
            description: "The student's point (short quote or paraphrase) or the specific gap this angle serves",
          },
          why: { type: "string" },
          queries: { type: "array", items: { type: "string" } },
        },
        required: ["angle", "why", "queries"],
        additionalProperties: false,
      },
    },
  },
  required: ["subtopic_id", "question_focus", "is_static", "angles"],
  additionalProperties: false,
} as const;

function planSystemPrompt(today: string, paper?: GsPaper | null) {
  return `You plan current-affairs research for grading a UPSC Civil Services Mains answer. Today is ${today}.

Your job:
1. Classify the question to exactly one subtopic from the taxonomy below (use its id exactly).${paper ? ` The student has told us this is a ${paper} question, so the list only has ${paper} subtopics.` : ""}
2. State the question's real focus. Read the directive and keywords closely: a question on "coordination among security forces" is about coordination mechanisms and friction, not about each force's history. Research must serve that focus.
3. Decide whether the question is static (purely conceptual or historical, where recent developments add little). If static, return at most one angle.
4. Otherwise pick 2 to 5 angles covering the question's dimensions. Use the student's answer to sharpen them: where the student wrote a specific fact, scheme or example, plan a check on it ("student_point"); where the question demands something the answer misses, plan for that ("gap"); other important dimensions of the question are "question". A weak answer still deserves full current-affairs coverage of what the question asks.
5. For each angle write 2 or 3 search queries in news/search-engine language (not exam language), each targeting a specific kind of development: a named bill or act, a court ruling, a committee or report, a scheme, data release, or event. Include year words (e.g. "${today.slice(0, 4)}", "${Number(today.slice(0, 4)) - 1}") where it helps recency. Never copy the question text as a query.

Angles: ${ANGLES.map((a) => `${a} (${ANGLE_LABELS[a]})`).join("; ")}.

Taxonomy (id | path | usual angles):
${taxonomyForPrompt(paper)}`;
}

function searchSystemPrompt(today: string, maxFindings: number) {
  return `You research recent developments for grading a UPSC Mains answer. Today is ${today}.

Run the planned searches with the web_search tool (refine a query if it returns nothing useful). Then pick at most {{MAX}} findings that are most useful for an examiner judging THIS answer.

Rules for findings:
- Only developments from the last 24 months before ${today}, unless an older item is still the defining reference (say so in why_it_matters).
- Each finding must come from a page you actually saw in search results. Copy its URL exactly.
- Prefer official sources (government, courts, regulators, commissions) over news, and news over commentary.
- Be concrete: name the act, judgment, committee, report, scheme or figure, with month and year.
- Every finding must be relevant to what the question asks. Say in links_to whether it checks a student's point, fills a gap in the answer, or covers another dimension of the question.
- Order findings by how much they would change marks for this answer.
- If you find nothing recent and relevant, return fewer findings rather than padding.

When you're done, reply with ONLY this JSON (no prose, no code fence):
{"findings":[{"angle":"<angle id>","finding":"<25-45 words, factual>","date":"<YYYY-MM or YYYY-MM-DD>","source_title":"<page title>","url":"<exact url>","why_it_matters":"<one line: how the student should use this in this answer>","links_to":{"kind":"student_point|gap|question","target":"<the student's point, the gap, or the question dimension>"}}],"note":"<one line on coverage gaps, or empty>"}`;
}

function extractJson(text: string): any {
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

function normaliseUrl(u: string) {
  return u.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[#?].*$/, "").replace(/\/$/, "");
}

export function todayInIndia(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export async function runResearch(opts: {
  question: string;
  marks?: number | null;
  answerPoints: string[];
  gsPaper?: GsPaper | null;
  apiKey: string;
}): Promise<Research> {
  const maxFindings = 7;
  const answerBlock = opts.answerPoints.length
    ? `\n\nWhat the student wrote (main points, in order):\n${opts.answerPoints.map((p, i) => `${i + 1}. ${p}`).join("\n")}`
    : "\n\n(The student's answer could not be read; plan from the question alone and mark every angle as a gap.)";
  const today = todayInIndia();
  const model = process.env.RESEARCH_MODEL || DEFAULT_RESEARCH_MODEL;
  const client = new Anthropic({ apiKey: opts.apiKey });
  let inputTokens = 0;
  let outputTokens = 0;

  // 1. Plan.
  const planMsg = await client.beta.messages
    .stream({
      model,
      max_tokens: 8000,
      betas: [FALLBACK_BETA],
      fallbacks: "default",
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: PLAN_SCHEMA as unknown as Record<string, unknown> },
      },
      system: planSystemPrompt(today, opts.gsPaper),
      messages: [
        {
          role: "user",
          content: `Question${opts.marks ? ` (${opts.marks} marks)` : ""}:\n${opts.question}${answerBlock}`,
        },
      ],
    })
    .finalMessage();
  inputTokens += planMsg.usage.input_tokens;
  outputTokens += planMsg.usage.output_tokens;
  if (planMsg.stop_reason === "refusal") throw new Error("The research planner declined this question.");
  const planText = planMsg.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const plan = JSON.parse(planText) as ResearchPlan;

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
  const planForSearch = plan.angles
    .map(
      (a) =>
        `- ${a.angle} (${ANGLE_LABELS[a.angle] ?? a.angle}), serves ${a.serves === "gap" ? "gap" : "student point"}: "${a.target}". ${a.why}\n  queries: ${a.queries.map((q) => `"${q}"`).join(", ")}`,
    )
    .join("\n");
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: "user",
      content: `Question${opts.marks ? ` (${opts.marks} marks)` : ""}:\n${opts.question}

Syllabus area: ${planOut.paper ?? "?"} > ${planOut.topic ?? "?"} > ${planOut.subtopic_label ?? plan.subtopic_id}
What the question is really asking: ${plan.question_focus}${answerBlock}

Research plan:
${planForSearch}`,
    },
  ];

  const seen = new Map<string, { title: string; url: string; page_age: string | null }>();
  const queriesRun: string[] = [];
  let finalText = "";
  let searches = 0;

  for (let i = 0; i <= MAX_PAUSE_RESUMES + 2; i++) {
    let msg;
    try {
      msg = await client.beta.messages
      .stream({
        model,
        max_tokens: 16000,
        betas: [FALLBACK_BETA],
        fallbacks: "default",
        output_config: { effort: "medium" },
        system: searchSystemPrompt(today, maxFindings).replace("{{MAX}}", String(maxFindings)),
        tools: [
          {
            type: "web_search_20260318",
            name: "web_search",
            max_uses: Math.min(14, totalQueries + 3),
            allowed_domains: allowed,
          },
        ],
        messages,
      })
      .finalMessage();
    } catch (err) {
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
    searches += msg.usage.server_tool_use?.web_search_requests ?? 0;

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

  const parsed = extractJson(finalText) as { findings?: Omit<ResearchFinding, "verified_link">[]; note?: string };
  const findings: ResearchFinding[] = (parsed.findings ?? []).slice(0, maxFindings).map((f) => ({
    ...f,
    verified_link: seen.has(normaliseUrl(f.url ?? "")),
  }));

  return {
    status: "completed",
    model,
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
    usage: { inputTokens, outputTokens, searches },
  };
}

/** Block of text for Gemini's grading prompt. */
export function researchForGradingPrompt(r: Research): string {
  if (r.status === "skipped") {
    return `**CURRENT AFFAIRS RESEARCH**: A research step judged this question static (${r.plan?.question_focus ?? ""}). Set current_affairs_feedback.relevance_expected to "no" or "partial" accordingly and do not penalise missing current affairs. Do NOT search the web.`;
  }
  const findings = (r.findings ?? [])
    .map(
      (f, i) =>
        `${i + 1}. [${f.angle}, ${f.date}] ${f.finding} (Source: ${f.source_title}, ${f.url})${f.links_to?.target ? `\n   ${f.links_to?.kind === "gap" ? "Fills gap" : f.links_to?.kind === "student_point" ? "Relates to the student's point" : "Question dimension"}: ${f.links_to.target}` : ""}`,
    )
    .join("\n");
  return `**CURRENT AFFAIRS RESEARCH (already done for you, today is ${r.today})**:
Syllabus area: ${r.plan?.paper} > ${r.plan?.topic} > ${r.plan?.subtopic_label}
Question focus: ${r.plan?.question_focus}

Findings from official and standard sources:
${findings || "(none found)"}

Instructions for this research:
- Skip STEP 1, STEP 2 and STEP 2.5 of the system prompt. Do NOT search the web.
- In "intermediate_steps", set "research_findings" to short versions of the findings above and leave "topics" and "search_queries" empty.
- Judge current_affairs_feedback ONLY against these findings and the student's own text. Do not introduce other recent developments from memory.
- Use each finding for what it's tagged with: credit or correct the student's point, or suggest it for the gap or dimension, saying where in the answer it fits.
- "how_to_fix" may only name developments listed above.`;
}

export function researchForJudge(r: Research | undefined | null): string | null {
  if (!r || r.status !== "completed" || !r.findings?.length) return null;
  return r.findings
    .map(
      (f, i) =>
        `${i + 1}. [${f.angle}, ${f.date}] ${f.finding} (${f.url}${f.verified_link ? "" : ", link NOT seen in search results"})${f.links_to?.target ? `; ${f.links_to.kind}: ${f.links_to.target}` : ""}`,
    )
    .join("\n");
}
