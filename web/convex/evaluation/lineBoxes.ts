/**
 * Where each flagged line sits on the student's photo, so the report can show a
 * cropped strip of the real page with a red box on the words ("checked copy").
 *
 * Shared by the locate step (convex/locateLines.ts) and the report UI.
 */

/** One located quote. box is [ymin, xmin, ymax, xmax] on a 0-1000 grid of that page. */
export type LineBox = { quote: string; page: number; box: [number, number, number, number] };

export const LINE_BOX_PROMPT_VERSION = "locate-v2";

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

/**
 * Something the student did NOT write (a missing point, a current-affairs addition,
 * a diagram they could add), with the examiner's "where" so it can get an
 * "Add here" mark on the page.
 */
export type InsertSpot = { key: string; what: string; where: string };

/** Stored under these keys: after a line (anchor = that line or heading) or in blank space on the page. */
export const AFTER_PREFIX = "__after__:";
export const SPACE_PREFIX = "__space__:";
export const insertKey = (what: unknown): string => quoteKey(what).toLowerCase().slice(0, 160);

/** Every point that should be added somewhere, each with its where hint. */
export function collectInserts(feedback: unknown, max = 25): InsertSpot[] {
  if (!isRec(feedback)) return [];
  const out: InsertSpot[] = [];
  const seen = new Set<string>();
  const add = (what: unknown, where: unknown) => {
    const key = insertKey(what);
    if (key.length < 3 || seen.has(key) || out.length >= max) return;
    seen.add(key);
    out.push({ key, what: quoteKey(what), where: quoteKey(where) });
  };
  for (const g of Array.isArray(feedback.answer_vs_ideal) ? feedback.answer_vs_ideal : []) {
    if (!isRec(g)) continue;
    for (const it of Array.isArray(g.items) ? g.items : []) {
      if (!isRec(it) || it.status === "covered") continue;
      if (Array.isArray(it.your_lines) && it.your_lines.length > 0) continue;
      add(it.element, `${typeof g.group === "string" ? g.group : ""}${typeof it.fix === "string" ? ` (fix: ${it.fix})` : ""}`);
    }
  }
  const ca = feedback.current_affairs_feedback;
  if (isRec(ca)) for (const a of Array.isArray(ca.add) ? ca.add : []) if (isRec(a)) add(a.development, a.where);
  const v = feedback.visual_feedback;
  if (isRec(v)) for (const d of Array.isArray(v.could_add) ? v.could_add : []) if (isRec(d)) add(d.what, `${typeof d.visual === "string" ? `a ${d.visual}, ` : ""}${typeof d.where === "string" ? d.where : ""}`);
  return out;
}

export function locatePrompt(quotes: string[], drawing = "", inserts: InsertSpot[] = []): string {
  const draw = drawing
    ? `\n\nAlso find the student's drawing described here and return its page and a box around the whole drawing as "drawing": ${JSON.stringify(drawing)}. If there is no such drawing, return null for drawing.`
    : "";
  const ins = inserts.length
    ? `\n\nLast, below is a numbered list of points the student did NOT write, each with where an examiner said it should go. For each one, return it in "inserts" with its number. Find the heading or line of the student's writing that the "where" names or points to (for example "Part 2 > under 'Changes in snow cover'" means the heading "Changes in snow cover"). Return kind "after_line" with the page and a box around that heading or line; the point will be marked just below it. If it fits better in empty space on the page (for example a diagram in a blank area), return kind "blank_space" with a box around that empty space. Rough placement is fine, but if you can't tell where it goes, return null for box_2d.\n\n${inserts.map((x, i) => `${i + 1}. ${JSON.stringify(x.what)}. Where: ${JSON.stringify(x.where || "not given")}`).join("\n")}`
    : "";
  return locateQuotesPrompt(quotes) + draw + ins;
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
    inserts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          n: { type: "integer" },
          kind: { type: "string", enum: ["after_line", "blank_space"] },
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
