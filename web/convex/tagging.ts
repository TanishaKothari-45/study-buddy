/**
 * Tags a saved answer with its syllabus domain and topic (web/syllabus.json:
 * paper → domain → topic). Runs once after an evaluation finishes, and from
 * analysis:backfill for older answers.
 *
 * One small Claude call (Haiku by default, TAGGER_MODEL to change it). It sees
 * only the question and the student's paper's syllabus list, and must pick a
 * domain from that list (schema enum) and a topic number under it. If it can't
 * run, the answer keeps Gemini's domain pick from the evaluation, without a topic.
 */
import Anthropic from "@anthropic-ai/sdk";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { type Paper, domainsFor, findDomain } from "./evaluation/syllabus";

const DEFAULT_TAGGER_MODEL = "claude-haiku-5-5";

const SYSTEM = `You tag UPSC Mains questions with the part of the official syllabus they test.
You get one question and the syllabus list for its GS paper: domains, each with numbered topics.
Pick the ONE domain whose topics the question mainly tests (where an examiner would place it),
then the ONE topic number under that domain that fits best. Judge by what the question asks
the student to discuss, not by a word it happens to mention. If a second domain is clearly
also tested, name it in second_domain; otherwise leave it empty.`;

export const run = internalAction({
  args: { evaluationId: v.id("evaluations") },
  handler: async (ctx, { evaluationId }) => {
    const e = await ctx.runQuery(internal.evaluations.getForRun, { evaluationId });
    if (e === null || e.status !== "completed") return;
    const paper = (e.analysis?.gsPaper ?? e.gsPaper) as Paper | undefined;
    const question = (e.result as { question?: string } | undefined)?.question ?? e.providedQuestion;
    const apiKey = (process.env.ANTHROPIC_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
    if (!paper || !question || !apiKey) return;

    const domains = domainsFor(paper);
    const list = domains
      .map((d) => `${d.id}:\n${d.topics.map((t, i) => `  ${i + 1}. ${t.label}`).join("\n")}`)
      .join("\n");
    const schema = {
      type: "object",
      properties: {
        domain: { type: "string", enum: domains.map((d) => d.id) },
        topic_number: { type: "integer" },
        second_domain: { type: "string" },
      },
      required: ["domain", "topic_number"],
      additionalProperties: false,
    };
    const model = process.env.TAGGER_MODEL || DEFAULT_TAGGER_MODEL;
    try {
      const client = new Anthropic({ apiKey });
      const message = await client.messages.create({
        model,
        max_tokens: 300,
        system: SYSTEM,
        output_config: { format: { type: "json_schema", schema } },
        messages: [{ role: "user", content: `GS PAPER: ${paper}\n\nSYLLABUS:\n${list}\n\nQUESTION:\n${question}` }],
      });
      const text = message.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      const out = JSON.parse(text) as { domain?: string; topic_number?: number; second_domain?: string };
      const domain = findDomain(out.domain, paper);
      if (!domain) throw new Error(`Tagger picked an unknown domain: ${out.domain}`);
      const topic = typeof out.topic_number === "number" ? domain.topics[out.topic_number - 1] : undefined;
      const second = findDomain(out.second_domain, paper);
      await ctx.runMutation(internal.analysis.setTags, {
        evaluationId,
        domainId: domain.id,
        topicId: topic?.id,
        secondDomainId: second && second.id !== domain.id ? second.id : undefined,
        taggerModel: message.model,
      });
    } catch (err) {
      // Not worth failing anything over: the answer keeps Gemini's domain.
      console.warn(`Tagging ${evaluationId} failed:`, err instanceof Error ? err.message : err);
    }
  },
});
