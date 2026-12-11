"use node";

import { v } from "convex/values";
import { GoogleGenAI, FileState, createPartFromUri, type File as GeminiFile } from "@google/genai";
import { PDFDocument } from "pdf-lib";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { friendlyGeminiError } from "./evaluation/prompts";
import { geminiUsage, startTracer } from "./tracing";

const DEFAULT_MODEL = "gemini-3.8-flash";
const MAX_ANSWERS = 20;

type Detected = { question_number: number; question: string; marks?: number; start_page: number; end_page: number };

/**
 * Find each answer on a multi-answer sheet (one PDF, or photos where each
 * photo is a page), split the pages per answer, and start an evaluation for
 * each. Port of evaluate_batch_answers_task's detection step.
 */
export const detect = internalAction({
  args: { batchId: v.id("batches") },
  handler: async (ctx, { batchId }) => {
    const batch = await ctx.runQuery(internal.batches.getForRun, { batchId });
    if (batch === null || batch.status !== "detecting") return;

    // Langfuse: one trace for finding the answers; each answer's evaluation shares the batch as its session.
    const tracer = startTracer({
      traceSeed: `batch:${batchId}:${batch.createdAt}`,
      name: "batch detection",
      userId: batch.userId,
      sessionId: batchId,
      tags: ["mode:batch", batch.gsPaper ? `gs:${batch.gsPaper}` : undefined, batch.defaultMarks ? `marks:${batch.defaultMarks}` : undefined].filter(
        (t): t is string => !!t,
      ),
      metadata: { batch_id: batchId },
    });
    const root = tracer.root({
      type: "chain",
      input: { files: batch.files.map((f) => ({ name: f.name, type: f.contentType, bytes: f.size })) },
      metadata: { files: batch.files.length },
    });
    try {
      await findAnswers(root, batch);
    } finally {
      root.end({});
      await tracer.flush();
    }

    async function findAnswers(root: ReturnType<typeof tracer.root>, batch: Doc<"batches">) {

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        await ctx.runMutation(internal.batches.fail, { batchId, error: "GEMINI_API_KEY isn't set on the Convex deployment." });
        return;
      }
      const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 300_000 } });
      const model = process.env.GEMINI_MODEL_PRO || DEFAULT_MODEL;
      const uploaded: GeminiFile[] = [];

      try {
        const isPdf = batch.files[0].contentType === "application/pdf";
        const blobs: ArrayBuffer[] = [];
        for (const f of batch.files) {
          const blob = await ctx.storage.get(f.storageId);
          if (blob === null) throw new Error(`${f.name} is missing from storage.`);
          const buf = await blob.arrayBuffer();
          blobs.push(buf);
          let file = await ai.files.upload({
            file: new Blob([buf], { type: f.contentType }),
            config: { mimeType: f.contentType, displayName: f.name },
          });
          for (let i = 0; i < 60 && file.state === FileState.PROCESSING; i++) {
            await new Promise((r) => setTimeout(r, 1000));
            file = await ai.files.get({ name: file.name! });
          }
          if (file.state === FileState.FAILED) throw new Error(`Gemini could not read ${f.name}.`);
          uploaded.push(file);
        }

        const pdfDoc = isPdf ? await PDFDocument.load(blobs[0], { ignoreEncryption: true }) : null;
        const pageCount = pdfDoc ? pdfDoc.getPageCount() : batch.files.length;

        const parts = uploaded.flatMap((f, i) =>
          isPdf ? [createPartFromUri(f.uri!, f.mimeType!)] : [{ text: `Page ${i + 1}:` }, createPartFromUri(f.uri!, f.mimeType!)],
        );
        const gen = root.child("find answers on sheet", {
          type: "generation",
          model,
          input: { pages: pageCount },
          modelParameters: { response: "json_schema" },
        });
        let response;
        try {
          response = await ai.models.generateContent({
            model,
            contents: [
              {
                role: "user",
                parts: [
                  ...parts,
                  {
                    text: `This answer sheet has ${pageCount} page${pageCount === 1 ? "" : "s"} (numbered from 1${isPdf ? " in PDF order" : " as labelled"}) and contains several handwritten UPSC Mains answers.

    Find every separate answer. For each one return:
    - question_number: as written (Q1, 2., etc.), or its order if none is written
    - question: the full question text, word for word (empty string if it isn't visible)
    - marks: 10 or 15 if shown ("10 marks", "(15)", "150 words" = 10, "250 words" = 15)
    - start_page and end_page: the pages the answer covers. If two answers share a page, both include that page.

    Do not merge answers and do not evaluate them.`,
                  },
                ],
              },
            ],
            config: {
              responseMimeType: "application/json",
              responseJsonSchema: {
                type: "object",
                properties: {
                  answers: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        question_number: { type: "integer" },
                        question: { type: "string" },
                        marks: { type: "integer" },
                        start_page: { type: "integer" },
                        end_page: { type: "integer" },
                      },
                      required: ["question_number", "question", "start_page", "end_page"],
                    },
                  },
                },
                required: ["answers"],
              },
            },
          });
        } catch (err) {
          gen.end({ error: err });
          throw err;
        }
        gen.end({ output: response.text, usage: geminiUsage(response.usageMetadata), model: response.modelVersion, metadata: { pages: pageCount } });
        const detected = ((JSON.parse(response.text ?? "{}") as { answers?: Detected[] }).answers ?? []).slice(0, MAX_ANSWERS);
        if (detected.length === 0) throw new Error("We couldn't find any answers on this sheet.");

        const answers = [];
        for (const [i, d] of detected.entries()) {
          const start = Math.max(1, Math.min(d.start_page || 1, pageCount));
          const end = Math.max(start, Math.min(d.end_page || start, pageCount));
          let files: { storageId: Id<"_storage">; name: string; contentType: string; size: number }[];
          if (pdfDoc) {
            const part = await PDFDocument.create();
            const pages = await part.copyPages(pdfDoc, Array.from({ length: end - start + 1 }, (_, k) => start - 1 + k));
            pages.forEach((p) => part.addPage(p));
            const bytes = await part.save();
            const storageId = await ctx.storage.store(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
            files = [{ storageId, name: `answer-${i + 1}.pdf`, contentType: "application/pdf", size: bytes.byteLength }];
          } else {
            files = batch.files.slice(start - 1, end);
          }
          answers.push({
            questionNumber: d.question_number || i + 1,
            question: (d.question ?? "").trim(),
            marks: d.marks === 10 || d.marks === 15 ? d.marks : undefined,
            startPage: start,
            endPage: end,
            files,
          });
        }
        await ctx.runMutation(internal.batches.startAnswers, { batchId, answers });
        root.end({ metadata: { answers_found: answers.length, pages: pageCount } });
      } catch (err) {
        console.error(`Batch ${batchId} detection failed`, err);
        const message = err instanceof Error ? err.message : String(err);
        root.end({ error: err });
        await ctx.runMutation(internal.batches.fail, { batchId, error: friendlyGeminiError(message) });
      } finally {
        await Promise.allSettled(uploaded.map((f) => ai.files.delete({ name: f.name! })));
      }
    }
  },
});
