"use node";

/**
 * Final accuracy pass. Claude reads Gemini's finished feedback next to the
 * research findings and the student's own points, and returns small text
 * corrections for:
 *  - facts: a number, name, date, status or cause-and-effect claim that the
 *    findings, the student's text or standard textbooks do not support
 *    (including a finding paraphrased so that its meaning changed);
 *  - contradictions: a line that calls something missing or wrong when the
 *    same feedback credits it as a strength or marks it covered.
 * Corrections are applied as exact text replacements, so nothing else in the
 * feedback changes: no point is removed and no section gets shorter.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Research } from "./research";
import { type Observation, claudeUsage, promptVersion } from "./tracing";

const DEFAULT_FACTCHECK_MODEL = "claude-opus-5-5";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Enum-like fields that must never be rewritten. */
const PROTECTED_KEYS = new Set([
  "severity",
  "status",
  "evidence",
  "level",
  "relevance",
  "needed",
  "check",
  "verdict",
  "you_wrote",
  "date",
]);

export type FactCorrection = {
  kind: "fact" | "contradiction";
  wrong_text: string;
  right_text: string;
  reason: string;
  applied?: number;
};

const SYSTEM_PROMPT = `You are the final accuracy checker for feedback on a UPSC Mains answer. Another model wrote the feedback (JSON). Students trust every word, so a wrong fact or a self-contradiction does real harm.

Find only these two kinds of problems:

1. fact: a number, name, date, status, title or cause-and-effect claim in the feedback that is wrong or unsupported. Check it against, in this order: the research findings given below (the most reliable source for anything recent), the student's own points, and standard textbook knowledge for the subject. Typical problems:
   - a finding's number with its meaning changed (a different measure, period, place or cause than the finding states);
   - a word the finding does not support, such as "record", "first", "highest", or a cause the finding does not give;
   - a status changed (proposed called adopted, announced called in force);
   - a scientific, legal, economic or historical mechanism that is wrong or not standard;
   - a report, body, scheme, law or judgment with a wrong name, year or role.
2. contradiction: a line that says the student missed, lacked or got wrong something which the same feedback credits in strengths or marks covered. Fix the line so it says what the point lacks instead.

Rules:
- Each correction replaces an exact piece of text copied character for character from ONE string value in the feedback (wrong_text) with corrected text (right_text). Keep wrong_text as short as possible while unique: usually a phrase or one sentence.
- Change as few words as possible. Keep the same language level, tone and length. Never delete a whole point, never shorten a section, never change a severity or status label.
- When a finding is involved, the corrected text uses the finding's own facts.
- If you are not sure something is wrong, leave it. Do not rewrite for style, add new advice, or judge marking strictness.
- If nothing is wrong, return an empty list.`;

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    corrections: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["fact", "contradiction"] },
          wrong_text: { type: "string" },
          right_text: { type: "string" },
          reason: { type: "string" },
        },
        required: ["kind", "wrong_text", "right_text", "reason"],
        additionalProperties: false,
      },
    },
  },
  required: ["corrections"],
  additionalProperties: false,
} as const;

function findingsText(research: Research | undefined): string {
  const findings = research?.status === "completed" ? research.findings ?? [] : [];
  if (!findings.length) return "(no research findings for this evaluation)";
  return findings
    .map((f, i) => `${i + 1}. [${f.priority ?? "useful"}; ${f.status ?? "n/a"}; ${f.date ?? "undated"}] ${f.finding}`)
    .join("\n");
}

/** Replace text in every string of the feedback, except protected enum-like fields. */
function applyCorrection(node: unknown, c: FactCorrection, key?: string): { value: unknown; count: number } {
  if (typeof node === "string") {
    if (key && PROTECTED_KEYS.has(key)) return { value: node, count: 0 };
    const parts = node.split(c.wrong_text);
    return parts.length > 1 ? { value: parts.join(c.right_text), count: parts.length - 1 } : { value: node, count: 0 };
  }
  if (Array.isArray(node)) {
    let count = 0;
    const value = node.map((item) => {
      const r = applyCorrection(item, c, key);
      count += r.count;
      return r.value;
    });
    return { value, count };
  }
  if (node && typeof node === "object") {
    let count = 0;
    const value: Record<string, unknown> = {};
    for (const [k, item] of Object.entries(node as Record<string, unknown>)) {
      const r = applyCorrection(item, c, k);
      count += r.count;
      value[k] = r.value;
    }
    return { value, count };
  }
  return { value: node, count: 0 };
}

/**
 * Returns the corrected feedback and the corrections that were applied.
 * Never throws: on any failure the feedback comes back unchanged.
 */
export async function factCheckFeedback<T>(opts: {
  feedback: T;
  question: string;
  answerPoints: string[];
  research: Research | undefined;
  apiKey: string;
  /** Langfuse parent span (see tracing.ts). */
  trace?: Observation;
}): Promise<{ feedback: T; corrections: FactCorrection[]; error?: string }> {
  let gen: Observation | undefined;
  try {
    const client = new Anthropic({ apiKey: opts.apiKey });
    const model = process.env.FACTCHECK_MODEL || DEFAULT_FACTCHECK_MODEL;
    const userText = `QUESTION:
${opts.question || "(not available)"}

THE STUDENT'S MAIN POINTS (as read from the page):
${opts.answerPoints.length ? opts.answerPoints.map((p) => `- ${p}`).join("\n") : "(not available; use the quotes in the feedback)"}

RESEARCH FINDINGS (checked sources; quote these exactly):
${findingsText(opts.research)}

FEEDBACK TO CHECK (JSON):
${JSON.stringify(opts.feedback, null, 1)}`;
    gen = opts.trace?.child("fact check (Claude)", {
      type: "generation",
      model,
      input: [{ role: "user", content: userText }],
      modelParameters: { effort: "medium", max_tokens: 12000, output: "json_schema", fallbacks: "default" },
      metadata: { prompt_version: FACTCHECK_PROMPT_VERSION },
    });

    const message = await client.beta.messages
      .stream({
        model,
        max_tokens: 12000,
        betas: [FALLBACK_BETA],
        fallbacks: "default",
        output_config: {
          effort: "medium",
          format: { type: "json_schema", schema: OUTPUT_SCHEMA as unknown as Record<string, unknown> },
        },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userText }],
      })
      .finalMessage();
    const text0 = message.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    gen?.end({
      output: text0,
      model: message.model,
      usage: claudeUsage(message.usage),
      metadata: { stop_reason: message.stop_reason },
      ...(message.stop_reason === "refusal" || message.stop_reason === "max_tokens" ? { error: `stopped: ${message.stop_reason}` } : {}),
    });
    if (message.stop_reason === "refusal" || message.stop_reason === "max_tokens") {
      return { feedback: opts.feedback, corrections: [], error: `Fact check stopped: ${message.stop_reason}` };
    }
    const text = message.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    const parsed = JSON.parse(text) as { corrections?: FactCorrection[] };

    let feedback: unknown = opts.feedback;
    const applied: FactCorrection[] = [];
    for (const c of parsed.corrections ?? []) {
      // Skip empty or tiny matches that could hit unrelated text.
      if (!c.wrong_text || c.wrong_text.trim().length < 6 || c.wrong_text === c.right_text) continue;
      const r = applyCorrection(feedback, c);
      if (r.count > 0) {
        feedback = r.value;
        applied.push({ ...c, applied: r.count });
      }
    }
    gen?.setMetadata({ corrections_proposed: parsed.corrections?.length ?? 0, corrections_applied: applied.length });
    return { feedback: feedback as T, corrections: applied };
  } catch (err) {
    gen?.end({ error: err });
    console.warn("Fact check failed; keeping the feedback unchanged", err);
    return { feedback: opts.feedback, corrections: [], error: err instanceof Error ? err.message : String(err) };
  }
}

const FACTCHECK_PROMPT_VERSION = promptVersion(SYSTEM_PROMPT);
