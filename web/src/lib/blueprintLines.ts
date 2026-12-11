/**
 * Turns the evaluator's blueprint text into one line per label, whatever layout
 * Gemini used. Gemini sometimes runs labels and dimensions together on one line
 * ("Start with: … Why it matters: …", "A (…); B (…); C (…)"), so we don't rely on
 * its newlines.
 */

export type BlueprintLine =
  | { kind: "part"; label: string }
  | { kind: "label"; label: string; text: string }
  | { kind: "text"; text: string };

/** Labels that always start their own line. */
const KNOWN_LABELS = [
  "Start with",
  "Why it matters",
  "Sum up",
  "Way ahead",
  "For",
  "Against",
  "Limitations",
  "Judgement",
  "Judgment",
  "Verdict",
  "Needed",
  "Your answer",
  "Missing",
];

const PART_RE = /Part\s+\d+\s*[–—-]/;

/** Split on ";" that are not inside brackets. */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(" || ch === "[") depth++;
    else if ((ch === ")" || ch === "]") && depth > 0) depth--;
    if (ch === ";" && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** "Label: points" or "Label (points)" → a labelled line; otherwise plain text. */
function toLine(raw: string): BlueprintLine {
  const line = raw
    .replace(/^[-•*·]\s*/, "")
    .replace(/^Dimension\s*\(([^)]+)\)\s*:/i, "$1:")
    .replace(/^Dimension\s*[–—-]\s*([^:]+):/i, "$1:")
    .replace(/[;.]\s*$/, (m) => (m.startsWith(".") ? "." : ""))
    .trim();
  const colon = line.match(/^([^:]{1,80}):\s*([\s\S]*)$/);
  if (colon) return { kind: "label", label: colon[1].trim(), text: colon[2].trim() };
  // "Jurisdictional limits (sovereignty, …)" → label + the bracket's contents
  const paren = line.match(/^([^()]{2,60}?)\s*\(([\s\S]*)\)\.?$/);
  if (paren) return { kind: "label", label: paren[1].trim(), text: paren[2].trim() };
  return { kind: "text", text: line };
}

export function blueprintLines(text: string): BlueprintLine[] {
  if (!text) return [];
  let t = text.replace(/\r/g, "");
  // Each Part starts on its own line.
  t = t.replace(new RegExp(`\\s*(${PART_RE.source})`, "g"), "\n$1");
  // Each known label starts on its own line.
  const labels = KNOWN_LABELS.map((l) => l.replace(/ /g, "\\s+")).join("|");
  t = t.replace(new RegExp(`(^|[^\\n])\\s*\\b(${labels})\\s*:`, "g"), "$1\n$2:");

  const out: BlueprintLine[] = [];
  for (const rawLine of t.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    const part = line.match(new RegExp(`^(${PART_RE.source}[^:]*?):\\s*([\\s\\S]*)$`));
    if (part) {
      out.push({ kind: "part", label: part[1].trim() });
      if (part[2].trim()) for (const seg of splitTopLevel(part[2])) out.push(toLine(seg));
      continue;
    }

    const first = toLine(line);
    const isKnown =
      first.kind === "label" && KNOWN_LABELS.some((l) => l.toLowerCase() === first.label.toLowerCase());
    // Known labels (intro, conclusion, For/Against) keep their sentence whole;
    // other lines are dimension lists that may be joined with ";".
    const segs = isKnown ? [line] : splitTopLevel(line);
    if (segs.length > 1 && segs.every((s) => toLine(s).kind === "label")) {
      for (const seg of segs) out.push(toLine(seg));
    } else {
      out.push(first);
    }
  }
  return out;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The ideal structure's lines for one part: Start with / Why it matters, the Part's dimensions, or Sum up / Way ahead. */
export function idealFor(group: string, structure: Record<string, unknown>): { label: string; text: string }[] {
    const g = group.toLowerCase();
    const toRows = (lines: BlueprintLine[]) =>
        lines.flatMap((l) => (l.kind === "label" ? [{ label: l.label, text: l.text }] : l.kind === "text" ? [{ label: "", text: l.text }] : []));
    if (g.includes("intro")) return toRows(blueprintLines(str(structure.introduction)));
    if (g.includes("conclu")) return toRows(blueprintLines(str(structure.conclusion)));
    const n = g.match(/part\s*(\d+)/)?.[1];
    if (!n) return [];
    const lines = blueprintLines(str(structure.body));
    const start = lines.findIndex((l) => l.kind === "part" && new RegExp(`part\s*${n}\b`, "i").test(l.label));
    if (start < 0) return [];
    const end = lines.findIndex((l, i) => i > start && l.kind === "part");
    return toRows(lines.slice(start + 1, end < 0 ? undefined : end));
}

