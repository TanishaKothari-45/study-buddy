"use node";

import Anthropic from "@anthropic-ai/sdk";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { researchForJudge } from "./research";
import { JUDGE_OUTPUT_SCHEMA, JUDGE_SYSTEM_PROMPT, buildJudgeUserPrompt } from "./evaluation/judgePrompt";

const DEFAULT_JUDGE_MODEL = "claude-opus-5-5";
// Claude's per-image limit. Phone photos are compressed in the browser well below this.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

type ImageMediaType = "image/jpeg" | "image/png" | "image/webp";

/**
 * Claude reviews Gemini's finished evaluation. Runs after the evaluation is
 * saved, so the student sees Gemini's feedback straight away and the review
 * fills in when it's ready.
 */
export const run = internalAction({
  args: { evaluationId: v.id("evaluations") },
  handler: async (ctx, { evaluationId }) => {
    const evaluation = await ctx.runQuery(internal.evaluations.getForRun, { evaluationId });
    if (evaluation === null || evaluation.status !== "completed" || !evaluation.result) return;

    // Tolerate a key pasted with quotes or a trailing newline.
    const apiKey = (process.env.ANTHROPIC_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
    if (!apiKey) {
      await ctx.runMutation(internal.evaluations.setJudge, {
        evaluationId,
        judgeStatus: "skipped",
        judgeError: "ANTHROPIC_API_KEY isn't set on the Convex deployment, so Claude's review was skipped.",
      });
      return;
    }

    const model = process.env.JUDGE_MODEL || DEFAULT_JUDGE_MODEL;
    await ctx.runMutation(internal.evaluations.setJudge, { evaluationId, judgeStatus: "running", judgeModel: model });

    try {
      // The same pages Gemini read, so Claude can check the reading itself.
      const pages: Anthropic.Beta.BetaContentBlockParam[] = [];
      const skipped: string[] = [];
      for (const f of evaluation.files) {
        const blob = await ctx.storage.get(f.storageId);
        if (blob === null) {
          skipped.push(f.name);
          continue;
        }
        const data = Buffer.from(await blob.arrayBuffer()).toString("base64");
        if (f.contentType === "application/pdf") {
          pages.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data } });
        } else if (f.size <= MAX_IMAGE_BYTES) {
          pages.push({ type: "image", source: { type: "base64", media_type: f.contentType as ImageMediaType, data } });
        } else {
          skipped.push(f.name);
        }
      }

      const result = evaluation.result as {
        question?: string;
        marks?: number;
        word_count?: number;
        words_written?: number;
        feedback?: unknown;
        paper_and_subject_identification?: unknown;
      };
      let userText = buildJudgeUserPrompt({
        question: result.question ?? evaluation.providedQuestion ?? null,
        marks: result.marks ?? null,
        wordCount: result.word_count ?? null,
        wordsWritten: result.words_written ?? null,
        evaluation: {
          paper_and_subject_identification: result.paper_and_subject_identification,
          feedback: result.feedback,
        },
        research: researchForJudge(evaluation.research),
      });
      if (skipped.length) {
        userText += `\n\nNote: these pages could not be attached (too large or missing): ${skipped.join(", ")}. Judge the rest and say what you could not check.`;
      }

      const client = new Anthropic({ apiKey });
      const stream = client.beta.messages.stream({
        model,
        max_tokens: 32000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: {
          effort: "high",
          format: { type: "json_schema", schema: JUDGE_OUTPUT_SCHEMA as unknown as Record<string, unknown> },
        },
        system: JUDGE_SYSTEM_PROMPT,
        messages: [{ role: "user", content: [...pages, { type: "text", text: userText }] }],
      });
      const message = await stream.finalMessage();

      if (message.stop_reason === "refusal") {
        throw new Error("Claude declined to review this evaluation.");
      }
      if (message.stop_reason === "max_tokens") {
        throw new Error("Claude's review was cut off before it finished.");
      }
      const text = message.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      const review = JSON.parse(text);

      await ctx.runMutation(internal.evaluations.setJudge, {
        evaluationId,
        judgeStatus: "completed",
        judgeModel: message.model,
        judge: review,
        judgeUsage: {
          inputTokens: message.usage.input_tokens,
          outputTokens: message.usage.output_tokens,
        },
      });
    } catch (err) {
      console.error(`Judge for ${evaluationId} failed`, err);
      let message = err instanceof Error ? err.message : String(err);
      // Never echo any part of the key back: the error is saved on the row.
      if (err instanceof Anthropic.AuthenticationError) {
        message = "Anthropic rejected the API key. Check ANTHROPIC_API_KEY on the Convex deployment (it should start with sk-ant-api).";
      }
      else if (err instanceof Anthropic.RateLimitError) message = "Anthropic's rate limit was hit. Try the review again in a minute.";
      await ctx.runMutation(internal.evaluations.setJudge, {
        evaluationId,
        judgeStatus: "failed",
        judgeError: message.length > 300 ? `${message.slice(0, 300)}…` : message,
      });
    }
  },
});
