"use node";

import { v } from "convex/values";
import { GoogleGenAI } from "@google/genai";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  type LineBox,
  LINE_BOX_PROMPT_VERSION,
  LOCATE_RESPONSE_SCHEMA,
  AFTER_PREFIX,
  SPACE_PREFIX,
  cleanBox,
  collectInserts,
  collectQuotes,
  DRAWING_KEY,
  drawingToFind,
  dropDuplicates,
  locatePrompt,
} from "./evaluation/lineBoxes";
import { evaluationTraceSeed, geminiUsage, startTracer } from "./tracing";

const DEFAULT_MODEL = "gemini-3.8-flash";
// Inline image limit per request is ~20 MB; phone photos are compressed well below this.
const MAX_TOTAL_BYTES = 18 * 1024 * 1024;

/**
 * "Find the lines": after grading, ask Gemini where each flagged quote sits on
 * the photo, so the report can show a cropped strip of the page with a red box.
 * Runs in the background; the report never waits for it. Photos only: PDFs and
 * any line that can't be placed fall back to the typed quote.
 */
export const run = internalAction({
  args: { evaluationId: v.id("evaluations") },
  handler: async (ctx, { evaluationId }): Promise<void> => {
    const evaluation = await ctx.runQuery(internal.evaluations.getForRun, { evaluationId });
    if (evaluation === null || evaluation.status !== "completed" || !evaluation.result) return;
    const save = async (lineBoxStatus: "completed" | "skipped" | "failed", lineBoxes?: LineBox[], lineBoxNote?: string): Promise<void> => {
      await ctx.runMutation(internal.evaluations.setLineBoxes, { evaluationId, lineBoxStatus, lineBoxes, lineBoxNote });
    };

    const feedback = (evaluation.result as { feedback?: unknown }).feedback;
    const quotes = collectQuotes(feedback);
    const drawing = drawingToFind(feedback);
    const inserts = collectInserts(feedback);
    if (quotes.length === 0 && !drawing && inserts.length === 0) return save("skipped", undefined, "No quoted lines to place.");
    if (!evaluation.files.every((f) => f.contentType.startsWith("image/"))) {
      return save("skipped", undefined, "Answer was uploaded as a PDF; photo strips need photos.");
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return save("skipped", undefined, "GEMINI_API_KEY isn't set.");

    const tracer = startTracer({
      traceSeed: evaluationTraceSeed(evaluation),
      name: "evaluation",
      userId: evaluation.userId,
      sessionId: evaluation.batchId ?? evaluationId,
      tags: ["located"],
      metadata: { evaluation_id: evaluationId },
    });
    const model = process.env.LOCATE_MODEL || process.env.GEMINI_MODEL_PRO || DEFAULT_MODEL;
    const prompt = locatePrompt(quotes, drawing, inserts);
    const gen = tracer.start("find lines on photo", {
      type: "generation",
      model,
      input: { quotes, inserts, pages: evaluation.files.length },
      metadata: { prompt_version: LINE_BOX_PROMPT_VERSION, quotes: quotes.length },
    });
    try {
      const parts: ({ text: string } | { inlineData: { data: string; mimeType: string } })[] = [];
      let total = 0;
      for (const [i, f] of evaluation.files.entries()) {
        const blob = await ctx.storage.get(f.storageId);
        if (blob === null) throw new Error(`${f.name} is missing from storage.`);
        const buf = Buffer.from(await blob.arrayBuffer());
        total += buf.byteLength;
        if (total > MAX_TOTAL_BYTES) throw new Error("Photos are too large to send inline.");
        parts.push({ text: `Page ${i + 1}:` }, { inlineData: { data: buf.toString("base64"), mimeType: f.contentType } });
      }
      parts.push({ text: prompt });

      const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 180_000 } });
      const res = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: { responseMimeType: "application/json", responseJsonSchema: LOCATE_RESPONSE_SCHEMA, temperature: 0 },
      });
      const parsed = JSON.parse(res.text ?? "{}") as { lines?: unknown[]; drawing?: unknown; inserts?: unknown[] };
      const found: LineBox[] = [];
      for (const raw of parsed.lines ?? []) {
        const n = Number((raw as { n?: unknown })?.n);
        const quote = quotes[n - 1];
        const clean = quote ? cleanBox(raw, evaluation.files.length) : null;
        if (quote && clean && !found.some((b) => b.quote === quote)) found.push({ quote, ...clean });
      }
      const kept = dropDuplicates(found);
      const quotesKept = kept.length;
      // A drawing can be tall; only check it is on a real page and inside it.
      const drew = drawing ? cleanBox(parsed.drawing, evaluation.files.length, 1000) : null;
      if (drew) kept.push({ quote: DRAWING_KEY, ...drew });
      // "Add here" spots: the line or heading to add below, or a blank area (which can be tall).
      let spots = 0;
      for (const raw of parsed.inserts ?? []) {
        const r = raw as { n?: unknown; kind?: unknown };
        const spot = inserts[Number(r?.n) - 1];
        const blank = r?.kind === "blank_space";
        const clean = spot ? cleanBox(raw, evaluation.files.length, blank ? 1000 : 220) : null;
        const key = spot ? (blank ? SPACE_PREFIX : AFTER_PREFIX) + spot.key : "";
        if (clean && !kept.some((b) => b.quote.endsWith(`:${spot.key}`))) {
          kept.push({ quote: key, ...clean });
          spots++;
        }
      }
      gen.end({
        output: parsed,
        usage: geminiUsage(res.usageMetadata),
        model: res.modelVersion,
        metadata: { quotes: quotes.length, placed: quotesKept, dropped: found.length - quotesKept, drawing: Boolean(drew), inserts: inserts.length, spots },
      });
      await save("completed", kept, `${quotesKept} of ${quotes.length} lines and ${spots} of ${inserts.length} add-here spots placed.`);
    } catch (err) {
      console.error(`Evaluation ${evaluationId}: finding lines failed`, err);
      gen.end({ error: err });
      await save("failed", undefined, err instanceof Error ? err.message.slice(0, 300) : String(err));
    } finally {
      await tracer.flush();
    }
  },
});
