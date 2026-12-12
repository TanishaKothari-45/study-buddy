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
- gist: one sentence (under 30 words) saying exactly what this item is about: the specific point, not just the topic. Search matches on it.
- summary: up to 120 words in plain English, written from the whole page. Say what happened, the key provisions or findings with their exact figures, who is responsible, and why it matters for governance, the economy or society. A student should understand it without opening the page.
- key_facts: up to 8 short facts copied exactly from the page: figures with their units and year, names of laws, bodies and schemes, dates. Never round or convert a number.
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
      gist: { type: "string" },
      summary: { type: "string" },
      key_facts: { type: "array", items: { type: "string" } },
      status: { type: "string", enum: [...STATUSES] },
      published_on: { type: "string" },
      track_name: { type: "string" },
      subtopic: { type: "string", enum: ["none", ...allSubtopics().map((s) => s.id)] },
      topic_number: { type: "integer" },
      angle: { type: "string", enum: ANGLES },
    },
    required: ["keep", "skip_reason", "kind", "gist", "summary", "key_facts", "status", "published_on", "track_name", "subtopic", "topic_number", "angle"],
    additionalProperties: false,
  };
}

export const LIBRARY_PROMPT_VERSION = promptVersion(systemPrompt());

export type Page = { url: string; title: string; text: string; publishedOn?: string; sourceName: string };

export type Card = {
  kind: string;
  gist: string;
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
    max_tokens: 2500,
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
  const out = JSON.parse(text) as RawCard & { keep: boolean; skip_reason: string };
  const base = { model: msg.model, inputTokens, outputTokens };
  if (!out.keep) return { keep: false, reason: out.skip_reason || "not useful", ...base };
  const mapped = toCard(out, page.publishedOn);
  if (typeof mapped === "string") return { keep: false, reason: mapped, ...base };
  return { keep: true, card: mapped, ...base };
}

type RawCard = {
  kind: string;
  gist: string;
  summary: string;
  key_facts: string[];
  status: string;
  published_on: string;
  track_name: string;
  subtopic: string;
  topic_number: number;
  angle: string;
};

const isIsoDate = (s: string | undefined) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? "");

/** Model output → card, or the reason it can't be used. */
function toCard(out: RawCard, knownDate?: string, preferKnown = true): Card | string {
  const place = placeSubtopic(out.subtopic);
  if (!place) return `unknown subtopic ${out.subtopic}`;
  if (!out.summary.trim()) return "empty summary";
  const topic = out.topic_number > 0 ? place.domain.topics[out.topic_number - 1] : undefined;
  const own = isIsoDate(out.published_on) ? out.published_on : undefined;
  const known = isIsoDate(knownDate) ? knownDate : undefined;
  const publishedOn = (preferKnown ? known ?? own : own ?? known) ?? new Date().toISOString().slice(0, 10);
  const trackName = out.track_name.trim() || undefined;
  return {
    kind: out.kind,
    gist: (out.gist ?? "").trim(),
    summary: out.summary.trim(),
    keyFacts: out.key_facts.map((f) => f.trim()).filter(Boolean).slice(0, 8),
    status: out.status,
    publishedOn,
    trackName,
    trackKey: trackName ? trackKeyOf(trackName) : undefined,
    paper: place.paper,
    domainId: place.domain.id,
    topicId: topic?.id,
    subtopicId: place.subtopicId,
    angle: out.angle,
  };
}

/**
 * Long documents (a monthly current affairs booklet, an Economic Survey or
 * Budget summary): one call per chunk returns one card per distinct item in it.
 */
export async function writeDocumentCards(
  apiKey: string,
  doc: { title: string; chunk: string; sourceName: string; publishedOn?: string; part: string },
): Promise<{ cards: (Card & { title: string })[]; model: string; inputTokens: number; outputTokens: number }> {
  const model = process.env.LIBRARY_MODEL || DEFAULT_LIBRARY_MODEL;
  const client = new Anthropic({ apiKey });
  const one = cardSchema();
  const { keep: _k, skip_reason: _s, ...props } = one.properties;
  const schema = {
    type: "object",
    properties: {
      cards: {
        type: "array",
        items: {
          type: "object",
          properties: { title: { type: "string" }, ...props },
          required: ["title", ...one.required.filter((r) => r !== "keep" && r !== "skip_reason")],
          additionalProperties: false,
        },
      },
    },
    required: ["cards"],
    additionalProperties: false,
  };
  const msg = await client.messages.create({
    model,
    max_tokens: 16000,
    system: [
      {
        type: "text",
        text: `${systemPrompt()}

LONG DOCUMENTS
This time you get one part of a long document (a monthly current affairs compilation, or a summary of the Economic Survey, Budget or a report). Write ONE card for EACH distinct item in this part that passes the KEEP rules (up to 10), each with a short title naming the item. Skip tables of contents, introductions, quizzes, practice questions and items cut off mid-way. If the part has no such item, return an empty list. When the document gives no date for an item, use the document's date. Write every summary in your own words; copy only the facts (figures, names, dates) exactly.`,
        cache_control: { type: "ephemeral" },
      },
    ],
    output_config: { format: { type: "json_schema", schema } },
    messages: [
      {
        role: "user",
        content: `DOCUMENT: ${doc.title} (${doc.sourceName})\nDOCUMENT DATE: ${doc.publishedOn ?? "not given"}\nPART: ${doc.part}\n\nTEXT:\n${doc.chunk}`,
      },
    ],
  });
  const text = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const out = JSON.parse(text) as { cards: (RawCard & { title: string })[] };
  const cards: (Card & { title: string })[] = [];
  for (const c of out.cards ?? []) {
    const mapped = toCard(c, doc.publishedOn, false);
    if (typeof mapped !== "string" && c.title.trim()) cards.push({ ...mapped, title: c.title.trim() });
  }
  return {
    cards,
    model: msg.model,
    inputTokens: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0),
    outputTokens: msg.usage.output_tokens,
  };
}

/** Text that represents a card in the vector index: short and on the point (long text blurs the match). */
export function embedTextOf(title: string, card: Pick<Card, "gist" | "summary" | "keyFacts" | "trackName">): string {
  const gist = card.gist || card.summary.split(/(?<=\.)\s/).slice(0, 2).join(" ");
  return [title, card.trackName, gist, ...card.keyFacts.slice(0, 3)].filter(Boolean).join("\n");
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
