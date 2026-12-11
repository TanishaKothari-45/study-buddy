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
import { EVALUATION_RESPONSE_SCHEMA, checkEvaluation } from "./evaluation/outputSchema";
import { type Research, researchForGradingPrompt, runResearch, todayInIndia } from "./research";
import { type FactCorrection, factCheckFeedback } from "./factCheck";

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

      const fileParts = uploaded.map((f) => createPartFromUri(f.uri!, f.mimeType!));
      const evaluatorModel = process.env.GEMINI_MODEL_PRO || DEFAULT_MODEL;

      // 2. Current-affairs research. Needs the question, so read it off the
      // page first when the student didn't type it. Any failure here falls
      // back to Gemini's own Google search during grading.
      if (!(await ctx.runMutation(internal.evaluations.setStage, { evaluationId, stage: "researching" }))) return;
      let research: Research | undefined;
      // How many words the student actually wrote, counted when reading the page.
      let wordsWritten: number | null = null;
      // The question and the student's main points as read off the page, reused by the final fact check.
      let readQuestion = "";
      let readAnswerPoints: string[] = [];
      const anthropicKey = (process.env.ANTHROPIC_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
      if (!anthropicKey) {
        research = { status: "skipped", today: todayInIndia(), note: "ANTHROPIC_API_KEY isn't set, so Gemini searched Google itself." };
      } else {
        try {
          // Read the question (if not typed) and the student's main points, so
          // research is grounded in what the student actually wrote.
          const extracted = await ai.models.generateContent({
            model: evaluatorModel,
            contents: [
              {
                role: "user",
                parts: [
                  ...fileParts,
                  {
                    text: `This is a handwritten UPSC Mains answer. Do not evaluate it. Return:
- "question": the exam question printed or written at the top, word for word${evaluation.providedQuestion ? " (empty if not visible)" : ""}
- "marks": its marks if shown
- "words_written": how many words the student wrote in the answer itself (not the question), counted carefully
- "answer_points": the student's main points in order, one item each, at most 15 items of up to 25 words. Keep every named fact, scheme, law, committee, judgment, number and year exactly as the student wrote it, even if it looks wrong.`,
                  },
                ],
              },
            ],
            config: {
              responseMimeType: "application/json",
              responseJsonSchema: {
                type: "object",
                properties: {
                  question: { type: "string" },
                  marks: { type: "integer" },
                  words_written: { type: "integer" },
                  answer_points: { type: "array", items: { type: "string" } },
                },
                required: ["question", "words_written", "answer_points"],
              },
            },
          });
          const read = JSON.parse(extracted.text ?? "{}") as { question?: string; marks?: number; words_written?: number; answer_points?: string[] };
          if (typeof read.words_written === "number" && read.words_written > 0) wordsWritten = Math.round(read.words_written);
          const question = evaluation.providedQuestion?.trim() || (read.question ?? "").trim();
          const marks = evaluation.marks ?? read.marks ?? null;
          const answerPoints = Array.isArray(read.answer_points) ? read.answer_points.slice(0, 15) : [];
          readQuestion = question;
          readAnswerPoints = answerPoints;
          research = question
            ? await runResearch({ question, marks, answerPoints, gsPaper: evaluation.gsPaper, apiKey: anthropicKey })
            : { status: "skipped", today: todayInIndia(), note: "Couldn't read the question from the page, so Gemini searched Google itself." };
        } catch (err) {
          console.error(`Research for ${evaluationId} failed`, err);
          const message = err instanceof Error ? err.message : String(err);
          research = {
            status: "failed",
            today: todayInIndia(),
            error: message.length > 300 ? `${message.slice(0, 300)}…` : message,
            note: "Research failed, so Gemini searched Google itself.",
          };
        }
      }
      // Use our research only when it actually produced a plan.
      const useResearch = research.plan !== undefined && research.status !== "failed";

      // 3. Grade.
      if (!(await ctx.runMutation(internal.evaluations.setStage, { evaluationId, stage: "grading" }))) return;

      let userPrompt: string = buildEvaluationPrompt({
        providedQuestion: evaluation.providedQuestion,
        syllabusJson: UPSC_SYLLABUS_JSON,
      });
      if (evaluation.gsPaper) {
        userPrompt += `\n\n**GS PAPER (given by the student)**: This answer is for ${evaluation.gsPaper}. Use ${evaluation.gsPaper} as "gs_paper" and pick the domain within it.`;
      }
      if (evaluation.marks) {
        const words = evaluation.marks === 10 ? 150 : 250;
        userPrompt += `\n\n**MARKS (given by the student)**: This is a ${evaluation.marks}-mark question with a ${words}-word limit. Use "marks": ${evaluation.marks} and "word_count": ${words}, even if the page shows something else. Judge the answer's length, depth, ideal structure and line-comment limits against ${evaluation.marks} marks and ${words} words.`;
      }
      userPrompt += wordsWritten
        ? `\n\n**LENGTH**: The student wrote about ${wordsWritten} words (counted when the page was read). Use "words_written": ${wordsWritten}. Compare it with the word limit.`
        : `\n\n**LENGTH**: Count the words the student wrote in the answer (not the question) and put the number in "words_written". Compare it with the word limit.`;
      userPrompt += useResearch
        ? `\n\n${researchForGradingPrompt(research)}`
        : `\n\n**TODAY'S DATE**: ${todayInIndia()}. Treat developments relative to this date.`;
      const baseContents = [{ role: "user", parts: [...fileParts, { text: userPrompt }] }];
      const grade = async (contents: typeof baseContents): Promise<string> => {
        for (let attempt = 1; ; attempt++) {
          try {
            const response = await ai.models.generateContent({
              model: evaluatorModel,
              contents,
              config: {
                systemInstruction: EVALUATION_SYSTEM_PROMPT,
                // Gemini 3 models are tuned for the default temperature (1.0); low values can cause looping.
                ...(evaluatorModel.startsWith("gemini-2") ? { temperature: 0.1 } : {}),
                // With our own research there is no tool, so Gemini can be held to the fixed output schema.
                // Google Search plus a schema is unreliable, so that path relies on checkEvaluation below.
                ...(useResearch
                  ? { responseMimeType: "application/json", responseJsonSchema: EVALUATION_RESPONSE_SCHEMA }
                  : { tools: [{ googleSearch: {} }] }),
              },
            });
            const out = response.text ?? "";
            if (!out.trim()) throw new Error("Gemini returned an empty reply.");
            return out;
          } catch (err) {
            if (attempt >= MAX_ATTEMPTS || !isTransient(err)) throw err;
            await new Promise((r) => setTimeout(r, 2000 * attempt));
          }
        }
      };

      let responseText = await grade(baseContents);

      // 4. Parse, check every section is there, and re-ask once if not.
      if (!(await ctx.runMutation(internal.evaluations.setStage, { evaluationId, stage: "finalizing" }))) return;
      // The student's choice of marks wins over what Gemini read.
      // The score band is always out of the question's marks.
      const withMarks = (p: ReturnType<typeof parseEvaluationResponse>) => {
        const out = evaluation.marks ? { ...p, marks: evaluation.marks, word_count: evaluation.marks === 10 ? 150 : 250 } : p;
        if (wordsWritten) out.words_written = wordsWritten;
        const v = out.feedback.verdict as { score?: { out_of?: number } } | null;
        if (v?.score && out.marks) v.score.out_of = out.marks;
        return out;
      };
      let parsed = withMarks(parseEvaluationResponse(responseText));
      let problems = checkEvaluation(parsed.feedback);
      if (problems.length > 0) {
        console.warn(`Evaluation ${evaluationId}: reply incomplete, re-asking once`, problems);
        try {
          const retryText = await grade([
            ...baseContents,
            { role: "model", parts: [{ text: responseText }] },
            {
              role: "user",
              parts: [
                {
                  text: `Your JSON reply is incomplete:\n- ${problems.join("\n- ")}\n\nReturn the COMPLETE corrected JSON, with every field and section, in the same structure. Keep everything that was already right.`,
                },
              ],
            },
          ]);
          const retried = withMarks(parseEvaluationResponse(retryText));
          const retryProblems = checkEvaluation(retried.feedback);
          if (retryProblems.length < problems.length) {
            responseText = retryText;
            parsed = retried;
            problems = retryProblems;
          }
        } catch (err) {
          console.warn(`Evaluation ${evaluationId}: re-ask failed, keeping the first reply`, err);
        }
        if (problems.length > 0) console.warn(`Evaluation ${evaluationId}: still incomplete after re-ask`, problems);
      }

      // 5. Optional final accuracy pass: Claude checks every fact against the findings and fixes
      // self-contradictions with exact text replacements (nothing is removed).
      // OFF by default so we see Gemini's own accuracy; set FACT_CHECK=on in Convex env to enable.
      let factCorrections: FactCorrection[] | undefined;
      let factCheckError: string | undefined;
      if (anthropicKey && (process.env.FACT_CHECK ?? "").trim().toLowerCase() === "on") {
        const checked = await factCheckFeedback({
          feedback: parsed.feedback,
          question: evaluation.providedQuestion || readQuestion || parsed.question,
          answerPoints: readAnswerPoints,
          research: useResearch ? research : undefined,
          apiKey: anthropicKey,
        });
        parsed = { ...parsed, feedback: checked.feedback };
        factCorrections = checked.corrections;
        factCheckError = checked.error;
      }
      await ctx.runMutation(internal.evaluations.complete, {
        evaluationId,
        evaluatorModel,
        research,
        result: {
          question: evaluation.providedQuestion || parsed.question,
          student_answer: "Answer extracted by Gemini",
          feedback: parsed.feedback,
          word_count: parsed.word_count,
          words_written: parsed.words_written ?? undefined,
          marks: parsed.marks,
          paper_and_subject_identification: parsed.paper_and_subject_identification,
          format_problems: problems.length ? problems : undefined,
          fact_corrections: factCorrections,
          fact_check_error: factCheckError,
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
