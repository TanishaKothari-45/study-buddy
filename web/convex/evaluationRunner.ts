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
import { type Research, addMissedFindings, researchForGradingPrompt, runResearch, todayInIndia } from "./research";
import { type FactCorrection, factCheckFeedback } from "./factCheck";
import { evaluationTraceSeed, geminiUsage, promptVersion, startTracer } from "./tracing";
import { libraryResearch } from "./library/search";
import { tierOfHost } from "./library/sources";
import { runBankResearch } from "./bankResearch";
import { BANK_BY_ID } from "./questionBank/questions";

function libraryOption<T>(make: (mode: "shadow" | "hybrid") => T): T | undefined {
  const mode = (process.env.LIBRARY_MODE ?? "shadow").trim().toLowerCase();
  if (mode === "off") return undefined;
  return make(mode === "hybrid" ? "hybrid" : "shadow");
}

// gemini-2.5-pro is closed to new API users; Google recommends gemini-3.8-flash.
// Override with GEMINI_MODEL_PRO on the Convex deployment.
const DEFAULT_MODEL = "gemini-3.8-flash";
const MAX_ATTEMPTS = 3;

/** Version of the grading prompt (system prompt + template), for Langfuse tags and later datasets. */
export const EVALUATION_PROMPT_VERSION = promptVersion(EVALUATION_SYSTEM_PROMPT, buildEvaluationPrompt({ syllabusJson: UPSC_SYLLABUS_JSON }));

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

    // Langfuse trace for this run (a no-op without LANGFUSE_* keys). Nothing in it throws,
    // and it is sent only after the result is saved.
    const tracer = startTracer({
      traceSeed: evaluationTraceSeed(evaluation),
      name: "evaluation",
      userId: evaluation.userId,
      sessionId: evaluation.batchId ?? evaluationId,
      tags: [
        `prompt:${EVALUATION_PROMPT_VERSION}`,
        evaluation.batchId ? "mode:batch" : "mode:single",
        evaluation.gsPaper ? `gs:${evaluation.gsPaper}` : undefined,
        evaluation.marks ? `marks:${evaluation.marks}` : undefined,
        evaluation.providedQuestion ? "question:typed" : "question:read-from-page",
      ].filter((t): t is string => !!t),
      metadata: {
        evaluation_id: evaluationId,
        batch_id: evaluation.batchId,
        question_number: evaluation.questionNumber,
        prompt_version: EVALUATION_PROMPT_VERSION,
      },
    });
    const root = tracer.root({
      type: "chain",
      input: {
        question: evaluation.providedQuestion ?? null,
        gs_paper: evaluation.gsPaper ?? null,
        marks: evaluation.marks ?? null,
        pages: evaluation.files.map((f) => ({ name: f.name, type: f.contentType, bytes: f.size })),
      },
      metadata: {
        files: evaluation.files.length,
        file_bytes: evaluation.files.reduce((n, f) => n + f.size, 0),
        queue_wait_ms: Date.now() - (evaluation.queuedAt ?? evaluation.createdAt),
      },
    });
    let rootEnd: Parameters<typeof root.end>[0] = { statusMessage: "stopped early (cancelled or superseded)", level: "WARNING" };
    try {
      await (async () => {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          rootEnd = { error: "GEMINI_API_KEY isn't set on the Convex deployment.", metadata: { status: "failed" } };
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

          await root.wrap("upload pages to Gemini", { metadata: { files: evaluation.files.length } }, async () => {
            for (const f of evaluation.files) {
              const blob = await ctx.storage.get(f.storageId);
              if (blob === null) throw new Error(`${f.name} is missing from storage.`);
              const file = await ai.files.upload({
                file: new Blob([await blob.arrayBuffer()], { type: f.contentType }),
                config: { mimeType: f.contentType, displayName: f.name },
              });
              uploaded.push(await waitUntilActive(ai, file));
            }
          });

          const fileParts = uploaded.map((f) => createPartFromUri(f.uri!, f.mimeType!));
          const evaluatorModel = process.env.GEMINI_MODEL_PRO || DEFAULT_MODEL;
          tracer.addTags(`evaluator:${evaluatorModel}`);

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
              const readPrompt = `This is a handwritten UPSC Mains answer. Do not evaluate it. Return:
    - "question": the exam question printed or written at the top, word for word${evaluation.providedQuestion ? " (empty if not visible)" : ""}
    - "marks": its marks if shown
    - "words_written": how many words the student wrote in the answer itself (not the question), counted carefully
    - "answer_points": the student's main points in order, one item each, at most 15 items of up to 25 words. Keep every named fact, scheme, law, committee, judgment, number and year exactly as the student wrote it, even if it looks wrong.`;
              const ocr = root.child("read answer (OCR)", {
                type: "generation",
                model: evaluatorModel,
                input: { pages: evaluation.files.length, prompt: readPrompt },
                modelParameters: { response: "json_schema" },
              });
              let extracted;
              try {
                extracted = await ai.models.generateContent({
                  model: evaluatorModel,
                  contents: [
                    {
                      role: "user",
                      parts: [
                        ...fileParts,
                        {
                          text: readPrompt,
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
              } catch (err) {
                ocr.end({ error: err });
                throw err;
              }
              let read: { question?: string; marks?: number; words_written?: number; answer_points?: string[] };
              try {
                read = JSON.parse(extracted.text ?? "{}");
              } catch (err) {
                ocr.end({ output: extracted.text, usage: geminiUsage(extracted.usageMetadata), model: extracted.modelVersion, error: err });
                throw err;
              }
              ocr.end({
                output: read,
                usage: geminiUsage(extracted.usageMetadata),
                metadata: { words_written: read.words_written, answer_points: read.answer_points?.length ?? 0, question_found: !!read.question?.trim() },
              });
              if (typeof read.words_written === "number" && read.words_written > 0) wordsWritten = Math.round(read.words_written);
              const question = evaluation.providedQuestion?.trim() || (read.question ?? "").trim();
              const marks = evaluation.marks ?? read.marks ?? null;
              const answerPoints = Array.isArray(read.answer_points) ? read.answer_points.slice(0, 15) : [];
              readQuestion = question;
              readAnswerPoints = answerPoints;
              // Question bank only: shared question research + this student's fact-check
              // (convex/bankResearch.ts). Typed questions skip this and run as before.
              const bankQ = evaluation.bankQuestionId ? BANK_BY_ID.get(evaluation.bankQuestionId) : undefined;
              let bankResearch: Research | undefined;
              if (bankQ && question === bankQ.text) {
                try {
                  bankResearch = await runBankResearch(ctx, { question: bankQ, answerPoints, apiKey: anthropicKey, trace: root });
                } catch (err) {
                  console.error(`Bank research for ${evaluationId} failed; using normal research`, err);
                }
              }
              research = bankResearch
                ? bankResearch
                : question
                ? await runResearch({
                    question,
                    marks,
                    answerPoints,
                    gsPaper: evaluation.gsPaper,
                    apiKey: anthropicKey,
                    trace: root,
                    // Current affairs library. LIBRARY_MODE: shadow (default: students get the
                    // normal web result, the library version is saved for the nightly comparison),
                    // hybrid (library first, web search only for what it misses), off.
                    library: libraryOption((mode) => ({
                      mode,
                      lookup: (plan) => libraryResearch(ctx, { plan, today: todayInIndia(), gsPaper: evaluation.gsPaper, geminiKey: apiKey }),
                    })),
                  })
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
          tracer.addTags(`research:${research.status}`, research.plan?.subtopic_id ? `subtopic:${research.plan.subtopic_id}` : undefined);

          // Every page the web search used also goes into the current affairs library
          // (the card writer re-reads the page and keeps it only if it's worth a card).
          if (libraryOption(() => true) && research.findings?.length) {
            const urls = [...new Set(research.findings.map((f) => f.url).filter((u): u is string => !!u && /^https?:\/\//.test(u) && !/\.pdf($|\?)/i.test(u) && tierOfHost(u) !== "coaching"))];
            if (urls.length) await ctx.scheduler.runAfter(0, internal.library.intake.ingestUrls, { urls, sourceId: "research_findings" });
          }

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
          const grade = async (contents: typeof baseContents, step: string): Promise<string> => {
            for (let attempt = 1; ; attempt++) {
              const gen = root.child(step, {
                type: "generation",
                model: evaluatorModel,
                // The image parts aren't sent; the system prompt is identified by prompt_version.
                input: contents.map((c) => ({ role: c.role, text: c.parts.map((p) => ("text" in p ? p.text : "[page image]")).join("\n\n") })),
                modelParameters: {
                  ...(evaluatorModel.startsWith("gemini-2") ? { temperature: 0.1 } : {}),
                  ...(useResearch ? { response: "json_schema" } : { tools: "googleSearch" }),
                },
                metadata: { attempt, prompt_version: EVALUATION_PROMPT_VERSION },
              });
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
                const grounding = response.candidates?.[0]?.groundingMetadata?.webSearchQueries?.length ?? 0;
                gen.end({
                  output: out,
                  usage: geminiUsage(response.usageMetadata),
                  model: response.modelVersion,
                  metadata: { finish_reason: response.candidates?.[0]?.finishReason, google_search_queries: grounding || undefined },
                  ...(out.trim() ? {} : { error: "Gemini returned an empty reply." }),
                });
                if (!out.trim()) throw new Error("Gemini returned an empty reply.");
                return out;
              } catch (err) {
                gen.end({ error: err });
                if (attempt >= MAX_ATTEMPTS || !isTransient(err)) throw err;
                await new Promise((r) => setTimeout(r, 2000 * attempt));
              }
            }
          };

          let responseText = await grade(baseContents, "grade answer");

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
              ], "grade answer (re-ask: incomplete reply)");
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
          const directive = (parsed.feedback as { directive_alignment?: { directive_identified?: unknown } } | undefined)?.directive_alignment
            ?.directive_identified;
          const detectedPaper = (parsed.paper_and_subject_identification as { gs_paper?: string; primary_domain?: string } | undefined) ?? {};
          tracer.addTags(
            typeof directive === "string" && directive.trim() ? `directive:${directive.trim().toLowerCase().split(/[^a-z]+/)[0]}` : undefined,
            !evaluation.gsPaper && detectedPaper.gs_paper ? `gs:${detectedPaper.gs_paper}` : undefined,
            !evaluation.marks && parsed.marks ? `marks:${parsed.marks}` : undefined,
            problems.length ? "format:incomplete" : undefined,
          );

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
              trace: root,
            });
            parsed = { ...parsed, feedback: checked.feedback };
            factCorrections = checked.corrections;
            factCheckError = checked.error;
          }
          // Safety net: any MUST-USE or USEFUL finding Gemini didn't use goes into current affairs.
          const missedFindings =
            useResearch && parsed.feedback && typeof parsed.feedback === "object"
              ? addMissedFindings(parsed.feedback as Record<string, unknown>, research)
              : [];
          if (missedFindings.length) root.child("findings added by safety net", { type: "event", metadata: { ids: missedFindings } }).end({});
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
              findings_added_by_code: missedFindings.length ? missedFindings : undefined,
              success: true,
            },
          });
          const verdict = (parsed.feedback as { verdict?: { score?: { from?: number; to?: number; out_of?: number } } } | undefined)?.verdict;
          rootEnd = {
            output: parsed.feedback,
            metadata: {
              status: "completed",
              question: tracer.captureContent ? evaluation.providedQuestion || parsed.question : undefined,
              gs_paper: detectedPaper.gs_paper,
              domain: detectedPaper.primary_domain,
              directive: typeof directive === "string" ? directive : undefined,
              marks: parsed.marks,
              word_limit: parsed.word_count,
              words_written: parsed.words_written ?? undefined,
              score_from: verdict?.score?.from,
              score_to: verdict?.score?.to,
              score_out_of: verdict?.score?.out_of,
              format_problems: problems.length,
              research_status: research.status,
              research_findings: research.findings?.length ?? 0,
              fact_corrections: factCorrections?.length,
            },
          };
        } catch (err) {
          console.error(`Evaluation ${evaluationId} failed`, err);
          const message = err instanceof Error ? err.message : String(err);
          rootEnd = { error: err, metadata: { status: "failed" } };
          await ctx.runMutation(internal.evaluations.fail, {
            evaluationId,
            error: friendlyGeminiError(message),
          });
        } finally {
          await Promise.allSettled(uploaded.map((f) => ai.files.delete({ name: f.name! })));
        }
      })();
    } finally {
      // Sent after the result is saved, so tracing never delays what the student sees.
      root.end(rootEnd);
      await tracer.flush();
    }
  },
});
