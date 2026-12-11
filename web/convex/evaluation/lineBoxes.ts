/**
 * Where each flagged line sits on the student's photo, so the report can show a
 * cropped strip of the real page with a red box on the words ("checked copy").
 *
 * Shared by the locate step (convex/locateLines.ts) and the report UI.
 */

/** One located quote. box is [ymin, xmin, ymax, xmax] on a 0-1000 grid of that page. */
export type LineBox = { quote: string; page: number; box: [number, number, number, number] };

export const LINE_BOX_PROMPT_VERSION = "locate-v1";

/** Normalise a quote so the UI can look it up the same way the locate step stored it. */
export function quoteKey(q: unknown): string {
  return typeof q === "string" ? q.replace(/\s+/g, " ").trim() : "";
}

/**
 * The student's line quoted inside a current-affairs "where", e.g.
 * 'next to your line: "Dry soil has less water…"' or "Part 2 > under 'Changes in snow cover'".
 * Returns the longest quoted piece, or "" when the place isn't a quote.
 */
export function quoteFromWhere(where: unknown): string {
  if (typeof where !== "string") return "";
  const found = [...where.matchAll(/["“‘']([^"”’']{3,})["”’']/g)].map((m) => quoteKey(m[1]));
  return found.sort((a, b) => b.length - a.length)[0] ?? "";
}

type Rec = Record<string, unknown>;
const isRec = (x: unknown): x is Rec => typeof x === "object" && x !== null && !Array.isArray(x);

/** Every distinct "you_wrote" quote in the feedback that could get a box. */
export function collectQuotes(feedback: unknown, max = 40): string[] {
  const out = new Set<string>();
  const add = (q: unknown) => {
    const k = quoteKey(q);
    if (k.length >= 3 && out.size < max) out.add(k);
  };
  if (!isRec(feedback)) return [];
  for (const g of Array.isArray(feedback.answer_vs_ideal) ? feedback.answer_vs_ideal : []) {
    if (!isRec(g)) continue;
    for (const it of Array.isArray(g.items) ? g.items : []) {
      if (!isRec(it)) continue;
      for (const l of Array.isArray(it.your_lines) ? it.your_lines : []) if (isRec(l)) add(l.you_wrote);
    }
  }
  for (const f of Array.isArray(feedback.fact_errors) ? feedback.fact_errors : []) if (isRec(f)) add(f.you_wrote);
  for (const p of Array.isArray(feedback.presentation) ? feedback.presentation : []) if (isRec(p)) add(p.you_wrote);
  const ca = feedback.current_affairs_feedback;
  if (isRec(ca)) for (const a of Array.isArray(ca.add) ? ca.add : []) if (isRec(a)) add(quoteFromWhere(a.where));
  return [...out];
}

// A handwritten page has roughly 20-30 lines, so one line is about 35-50 units tall.
// A quote of up to ~15 words covers at most 3 lines; anything much taller is a bad box.
const MAX_BOX_HEIGHT = 220;
const MIN_BOX_SIZE = 8;

/**
 * Keep a box only when it is plausible. A wrong red box hurts trust more than
 * no box, so anything doubtful is dropped and that line falls back to the typed quote.
 */
export function cleanBox(raw: unknown, pageCount: number, maxHeight = MAX_BOX_HEIGHT): { page: number; box: [number, number, number, number] } | null {
  if (!isRec(raw)) return null;
  const page = Number(raw.page);
  const b = raw.box_2d;
  if (!Number.isInteger(page) || page < 1 || page > pageCount) return null;
  if (!Array.isArray(b) || b.length !== 4 || !b.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const [ymin, xmin, ymax, xmax] = b.map((n) => Math.max(0, Math.min(1000, Math.round(n as number))));
  if (ymax - ymin < MIN_BOX_SIZE || xmax - xmin < MIN_BOX_SIZE) return null;
  if (ymax - ymin > maxHeight) return null;
  return { page, box: [ymin, xmin, ymax, xmax] };
}

/** Drop boxes that almost completely overlap a different quote's box on the same page (one of them is wrong). */
export function dropDuplicates(boxes: LineBox[]): LineBox[] {
  const area = (b: LineBox["box"]) => (b[2] - b[0]) * (b[3] - b[1]);
  const bad = new Set<number>();
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], c = boxes[j];
      if (a.page !== c.page) continue;
      const iy = Math.min(a.box[2], c.box[2]) - Math.max(a.box[0], c.box[0]);
      const ix = Math.min(a.box[3], c.box[3]) - Math.max(a.box[1], c.box[1]);
      if (iy <= 0 || ix <= 0) continue;
      if ((iy * ix) / Math.min(area(a.box), area(c.box)) > 0.9) {
        bad.add(i);
        bad.add(j);
      }
    }
  }
  return boxes.filter((_, i) => !bad.has(i));
}

/** Key under which the student's drawing (diagram, map, flowchart) is stored. */
export const DRAWING_KEY = "__drawing__";

/** What the student drew, from the report, when there is something to find on the page. */
export function drawingToFind(feedback: unknown): string {
  if (!isRec(feedback) || !isRec(feedback.visual_feedback)) return "";
  const d = feedback.visual_feedback.you_drew;
  if (!isRec(d) || d.verdict === "none" || typeof d.what !== "string") return "";
  return d.what.trim();
}

export function locatePrompt(quotes: string[], drawing = ""): string {
  const draw = drawing
    ? `\n\nAlso find the student's drawing described here and return its page and a box around the whole drawing as "drawing": ${JSON.stringify(drawing)}. If there is no such drawing, return null for drawing.`
    : "";
  return locateQuotesPrompt(quotes) + draw;
}

function locateQuotesPrompt(quotes: string[]): string {
  return `These are photos of a handwritten answer, in page order (page 1 first). Below is a numbered list of short quotes copied from this answer. For each quote, find where those exact words are written. Return the page number (starting at 1) and a box around just those words as box_2d: [ymin, xmin, ymax, xmax], scaled 0 to 1000 on that page. If the words run over two lines, box both lines. If you can't find the words, return null for box_2d. Never guess a place.

${quotes.map((q, i) => `${i + 1}. "${q}"`).join("\n")}`;
}

export const LOCATE_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          n: { type: "integer" },
          page: { type: "integer" },
          box_2d: { type: "array", items: { type: "number" }, nullable: true },
        },
        required: ["n"],
      },
    },
    drawing: {
      type: "object",
      nullable: true,
      properties: { page: { type: "integer" }, box_2d: { type: "array", items: { type: "number" }, nullable: true } },
    },
  },
  required: ["lines"],
};
