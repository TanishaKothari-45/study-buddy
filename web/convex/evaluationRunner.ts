"use node";

import { v } from "convex/values";
import { GoogleGenAI, FileState, createPartFromUri, type File as GeminiFile } from "@google/genai";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { EVALUATION_SYSTEM_PROMPT, UPSC_SYLLABUS_JSON } from "./evaluation/promptAssets";
import {
  buildEvaluationPrompt,
  friendlyGeminiError,
  parseEvaluationResponse,
} from "./evaluation/prompts";

// gemini-2.5-pro is closed to new API users; Google recommends gemini-3.8-flash.
// Override with GEMINI_MODEL_PRO on the Convex deployment.
const DEFAULT_MODEL = "gemini-3.8-flash";
const MAX_ATTEMPTS = 3;

function isTransient(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  return ["500", "502", "503", "504", "unavailable", "overloaded", "deadline", "timeout", "econnreset", "fetch failed"].some(
    (s) => msg.includes(s),
  );
}

async function waitUntilActive(ai: GoogleGenAI, file: GeminiFile): Promise<GeminiFile> {
  let current = file;
  for (let i = 0; i < 60 && current.state === FileState.PROCESSING; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    current = await ai.files.get({ name: current.name! });
  }
  if (current.state === FileState.FAILED) {
    throw new Error(`Gemini could not read ${current.displayName ?? "an uploaded file"}.`);
  }
  return current;
}

/**
 * Evaluate one handwritten answer. Replaces evaluate_answer_task in the
 * Python arq worker: read the files, send them to Gemini with the examiner
 * prompt, parse the JSON reply and save it on the evaluation row.
 */
export const run = internalAction({
  args: { evaluationId: v.id("evaluations") },
  handler: async (ctx, { evaluationId }) => {
    const evaluation = await ctx.runQuery(internal.evaluations.getForRun, { evaluationId });
    if (evaluation === null) return;

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      await ctx.runMutation(internal.evaluations.fail, {
        evaluationId,
        error: "GEMINI_API_KEY isn't set on the Convex deployment.",
      });
      return;
    }

    const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 300_000 } });
    const uploaded: GeminiFile[] = [];

    try {
      // 1. Hand the answer pages to Gemini.
      if (!(await ctx.runMutation(internal.evaluations.setStage, { evaluationId, stage: "reading" }))) return;

      for (const f of evaluation.files) {
        const blob = await ctx.storage.get(f.storageId);
        if (blob === null) throw new Error(`${f.name} is missing from storage.`);
        const file = await ai.files.upload({
          file: new Blob([await blob.arrayBuffer()], { type: f.contentType }),
          config: { mimeType: f.contentType, displayName: f.name },
        });
        uploaded.push(await waitUntilActive(ai, file));
      }

      // 2. Grade.
      if (!(await ctx.runMutation(internal.evaluations.setStage, { evaluationId, stage: "grading" }))) return;

      const userPrompt = buildEvaluationPrompt({
        providedQuestion: evaluation.providedQuestion,
        syllabusJson: UPSC_SYLLABUS_JSON,
      });
      const fileParts = uploaded.map((f) => createPartFromUri(f.uri!, f.mimeType!));

      const evaluatorModel = process.env.GEMINI_MODEL_PRO || DEFAULT_MODEL;
      let responseText = "";
      for (let attempt = 1; ; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: evaluatorModel,
            contents: [{ role: "user", parts: [...fileParts, { text: userPrompt }] }],
            config: {
              systemInstruction: EVALUATION_SYSTEM_PROMPT,
              // Gemini 3 models are tuned for the default temperature (1.0); low values can cause looping.
              ...(evaluatorModel.startsWith("gemini-2") ? { temperature: 0.1 } : {}),
              tools: [{ googleSearch: {} }],
            },
          });
          responseText = response.text ?? "";
          if (!responseText.trim()) throw new Error("Gemini returned an empty reply.");
          break;
        } catch (err) {
          if (attempt >= MAX_ATTEMPTS || !isTransient(err)) throw err;
          await new Promise((r) => setTimeout(r, 2000 * attempt));
        }
      }

      // 3. Parse and save in the shape the result card expects.
      if (!(await ctx.runMutation(internal.evaluations.setStage, { evaluationId, stage: "finalizing" }))) return;
      const parsed = parseEvaluationResponse(responseText);
      await ctx.runMutation(internal.evaluations.complete, {
        evaluationId,
        evaluatorModel,
        result: {
          question: evaluation.providedQuestion || parsed.question,
          student_answer: "Answer extracted by Gemini",
          feedback: parsed.feedback,
          word_count: parsed.word_count,
          marks: parsed.marks,
          paper_and_subject_identification: parsed.paper_and_subject_identification,
          success: true,
        },
      });
    } catch (err) {
      console.error(`Evaluation ${evaluationId} failed`, err);
      const message = err instanceof Error ? err.message : String(err);
      await ctx.runMutation(internal.evaluations.fail, {
        evaluationId,
        error: friendlyGeminiError(message),
      });
    } finally {
      await Promise.allSettled(uploaded.map((f) => ai.files.delete({ name: f.name! })));
    }
  },
});
