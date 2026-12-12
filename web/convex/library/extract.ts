"use node";

/**
 * Turns one source page into a library card (or a skip), and embeds text.
 *
 * Card writer: one small Claude call (Haiku by default, LIBRARY_MODEL to
 * change it). It decides keep or skip, writes a 2-3 line plain summary with
 * the exact figures, and tags the card in the library hierarchy
 * (see hierarchy.ts). It may only use what the page says.
 *
 * Embeddings: Gemini (LIBRARY_EMBED_MODEL, default gemini-embedding-001) at
 * 768 dimensions, normalised.
 */
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { allSubtopics } from "../evaluation/currentAffairsTaxonomy";
import { ANGLES, hierarchyForPrompt, placeSubtopic } from "./hierarchy";
import { promptVersion } from "../tracing";

export const DEFAULT_LIBRARY_MODEL = "claude-haiku-5-5";
export const DEFAULT_EMBED_MODEL = "gemini-embedding-001";
export const EMBED_DIMENSIONS = 768;
const MAX_PAGE_CHARS = 9000;

export const KINDS = [
  "bill",
  "act",
  "rules or regulation",
  "scheme or mission",
  "policy",
  "report or index",
  "official data",
  "court judgment",
  "committee or commission",
  "institution",
  "international agreement or summit",
  "event",
  "scientific achievement",
  "other",
] as const;

export const STATUSES = [
  "proposed or draft",
  "introduced",
  "passed",
  "in force",
  "launched",
  "ongoing",
  "released",
  "ruled",
  "signed",
  "held",
  "withdrawn",
  "lapsed",
  "struck down",
  "not applicable",
] as const;

export const cleanKey = (k: string | undefined) => (k ?? "").trim().replace(/^["']|["']$/g, "");

function systemPrompt(): string {
  return `You build a current affairs library for UPSC Civil Services Mains students. You get one page from an official or research source. Decide whether it belongs in the library and, if it does, write one card.

KEEP an item if a Mains answer could use it:
- a new or amended law, bill, ordinance, rules or regulation
- a scheme, mission or policy: its launch, a change, or its official progress figures
- official data, a survey, an index or a report
- a court judgment, or a committee or commission report
- a new institution or a reform of an existing one
- an international agreement, summit or visit that produced a concrete outcome
- a major disaster, security event, or scientific or space achievement
- a central bank policy decision or a regulation that changes how banks, markets or payments work

SKIP an item if it has no new decision, figure or outcome: greetings, award ceremonies, inaugurations without new facts, speeches that only restate known positions, routine meetings, visits without an outcome, recruitment, tenders, routine auctions and market operations, local events.

WRITING THE CARD (only if you keep it)
- summary: 2-3 short sentences in plain English. Say what happened, the most important exact figures, and why it matters for governance, the economy or society. A student should understand it without opening the page.
- key_facts: up to 5 short facts copied exactly from the page: figures with their units and year, names of laws, bodies and schemes, dates. Never round or convert a number.
- Use ONLY what the page says. Never add facts, figures, background or dates from memory. If the page does not give a figure, leave it out.
- status: the status on the page's date (for example a bill "introduced", a scheme "launched", a report "released", a ruling "ruled"). Use "not applicable" if none fits.
- published_on: the page's release date as YYYY-MM-DD.
- track_name: if the item is about one specific bill, act, scheme, mission, report series, case or agreement, its official name without the news date (for example "Mines and Minerals (Development and Regulation) Amendment Bill, 2026", "PM-KISAN", "Periodic Labour Force Survey"). Later updates on the same thing will use the same name. Otherwise leave it empty.

TAGGING
Below is the library hierarchy: each syllabus domain with its numbered syllabus topics, and the current affairs subtopics that belong to it. Pick the ONE subtopic an examiner would file this under (judge by what the item is about, not by a word it mentions). Then pick topic_number: the number of the best-fitting syllabus topic in THAT subtopic's domain. Then pick the angle: the kind of current affairs this item adds (legislation, judgments, committees, schemes, data_reports, institutions, events, international, discoveries).
If you skip the item, set subtopic to "none", topic_number to 0, and leave the card fields empty.

HIERARCHY
${hierarchyForPrompt()}`;
}

function cardSchema() {
  return {
    type: "object",
    properties: {
      keep: { type: "boolean" },
      skip_reason: { type: "string" },
      kind: { type: "string", enum: [...KINDS] },
      summary: { type: "string" },
      key_facts: { type: "array", items: { type: "string" } },
      status: { type: "string", enum: [...STATUSES] },
      published_on: { type: "string" },
      track_name: { type: "string" },
      subtopic: { type: "string", enum: ["none", ...allSubtopics().map((s) => s.id)] },
      topic_number: { type: "integer" },
      angle: { type: "string", enum: ANGLES },
    },
    required: ["keep", "skip_reason", "kind", "summary", "key_facts", "status", "published_on", "track_name", "subtopic", "topic_number", "angle"],
    additionalProperties: false,
  };
}

export const LIBRARY_PROMPT_VERSION = promptVersion(systemPrompt());

export type Page = { url: string; title: string; text: string; publishedOn?: string; sourceName: string };

export type Card = {
  kind: string;
  summary: string;
  keyFacts: string[];
  status: string;
  publishedOn: string;
  trackName?: string;
  trackKey?: string;
  paper: "GS1" | "GS2" | "GS3" | "GS4";
  domainId: string;
  topicId?: string;
  subtopicId: string;
  angle: string;
};

export type CardResult =
  | { keep: true; card: Card; model: string; inputTokens: number; outputTokens: number }
  | { keep: false; reason: string; model: string; inputTokens: number; outputTokens: number };

/** "The Mines and Minerals (...) Amendment Bill, 2026" → "the mines and minerals ... amendment bill 2026". */
export function trackKeyOf(name: string): string | undefined {
  const k = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return k.length >= 3 ? k : undefined;
}

export async function writeCard(apiKey: string, page: Page): Promise<CardResult> {
  const model = process.env.LIBRARY_MODEL || DEFAULT_LIBRARY_MODEL;
  const client = new Anthropic({ apiKey });
  const body = page.text.length > MAX_PAGE_CHARS ? `${page.text.slice(0, MAX_PAGE_CHARS)}\n[page cut here]` : page.text;
  const msg = await client.messages.create({
    model,
    max_tokens: 1500,
    system: [{ type: "text", text: systemPrompt(), cache_control: { type: "ephemeral" } }],
    output_config: { format: { type: "json_schema", schema: cardSchema() } },
    messages: [
      {
        role: "user",
        content: `SOURCE: ${page.sourceName}\nURL: ${page.url}\nTITLE: ${page.title}\nRELEASE DATE (if known): ${page.publishedOn ?? "not given, read it from the page"}\n\nPAGE TEXT:\n${body}`,
      },
    ],
  });
  const inputTokens =
    msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0);
  const outputTokens = msg.usage.output_tokens;
  const text = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const out = JSON.parse(text) as {
    keep: boolean;
    skip_reason: string;
    kind: string;
    summary: string;
    key_facts: string[];
    status: string;
    published_on: string;
    track_name: string;
    subtopic: string;
    topic_number: number;
    angle: string;
  };
  const base = { model: msg.model, inputTokens, outputTokens };
  if (!out.keep) return { keep: false, reason: out.skip_reason || "not useful", ...base };
  const place = placeSubtopic(out.subtopic);
  if (!place) return { keep: false, reason: `unknown subtopic ${out.subtopic}`, ...base };
  if (!out.summary.trim()) return { keep: false, reason: "empty summary", ...base };
  const topic = out.topic_number > 0 ? place.domain.topics[out.topic_number - 1] : undefined;
  const publishedOn = /^\d{4}-\d{2}-\d{2}$/.test(page.publishedOn ?? "")
    ? (page.publishedOn as string)
    : /^\d{4}-\d{2}-\d{2}$/.test(out.published_on)
      ? out.published_on
      : new Date().toISOString().slice(0, 10);
  const trackName = out.track_name.trim() || undefined;
  return {
    keep: true,
    card: {
      kind: out.kind,
      summary: out.summary.trim(),
      keyFacts: out.key_facts.map((f) => f.trim()).filter(Boolean).slice(0, 5),
      status: out.status,
      publishedOn,
      trackName,
      trackKey: trackName ? trackKeyOf(trackName) : undefined,
      paper: place.paper,
      domainId: place.domain.id,
      topicId: topic?.id,
      subtopicId: place.subtopicId,
      angle: out.angle,
    },
    ...base,
  };
}

/** Text that represents a card in the vector index. */
export function embedTextOf(title: string, card: Pick<Card, "summary" | "keyFacts" | "trackName">): string {
  return [title, card.trackName, card.summary, ...card.keyFacts].filter(Boolean).join("\n");
}

function normalise(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

/** Embed texts for storage ("document") or for searching ("query"). */
export async function embed(geminiKey: string, texts: string[], use: "document" | "query"): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = new GoogleGenAI({ apiKey: geminiKey });
  const model = process.env.LIBRARY_EMBED_MODEL || DEFAULT_EMBED_MODEL;
  const out: number[][] = [];
  // The API takes up to 100 texts per call.
  for (let i = 0; i < texts.length; i += 100) {
    const res = await ai.models.embedContent({
      model,
      contents: texts.slice(i, i + 100),
      config: {
        taskType: use === "document" ? "RETRIEVAL_DOCUMENT" : "RETRIEVAL_QUERY",
        outputDimensionality: EMBED_DIMENSIONS,
      },
    });
    for (const e of res.embeddings ?? []) {
      if (!e.values || e.values.length !== EMBED_DIMENSIONS) throw new Error(`Embedding has ${e.values?.length ?? 0} values, expected ${EMBED_DIMENSIONS}`);
      out.push(normalise(e.values));
    }
  }
  if (out.length !== texts.length) throw new Error(`Got ${out.length} embeddings for ${texts.length} texts`);
  return out;
}
