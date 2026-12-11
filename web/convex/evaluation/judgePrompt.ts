import { DIRECTIVE_DECODER } from "./promptAssets";
/**
 * Claude reviews Gemini's evaluation of a handwritten UPSC Mains answer.
 *
 * The judge sees the same answer pages Gemini saw, the question, and Gemini's
 * JSON feedback. It checks whether that feedback is accurate, fair and useful,
 * and says what to change in the evaluator prompt. Its output drives prompt
 * iteration, so every field asks for something a person can act on.
 */

export const JUDGE_SYSTEM_PROMPT = `You review the work of an AI examiner that grades handwritten UPSC Civil Services Mains answers.

The examiner (another model) read a student's handwritten answer and wrote structured feedback: an expectation blueprint, strengths, a part-by-part review of the answer against the ideal structure (each part with a summary ending in an "Evidence:" line, each ideal line marked covered, weak or missing with a severity and a fix, and the student's weak lines quoted with a verdict, an evidence tag and a fix), fact errors, presentation notes, maps and diagrams, directive alignment, current-affairs feedback and an overall verdict. (Older evaluations may instead have critical gaps, margin comments and a section-wise assessment.) Students will rely on this feedback to improve, so wrong, vague or unfair feedback costs them marks.

You get the student's original answer pages and the examiner's feedback. Judge the feedback, not the student. Work from the pages yourself: read the handwriting, then check the examiner's claims against what is actually written.

Assess these dimensions, each scored 1 (poor) to 5 (excellent):
- reading_accuracy: Did the examiner read the answer correctly? Every "you_wrote" quote (and, in older evaluations, margin-comment anchor_text) should be a phrase that really appears on the page. Flag invented quotes, misread words that change meaning, and content the examiner says is missing but that the student did write.
- factual_accuracy: Are the facts, data, schemes, judgments and reports the examiner cites correct and current? Flag anything wrong or likely hallucinated.
- calibration: Is the severity fair for a UPSC examiner? Flag praise for weak content, criticism of strong content, and gaps that would not actually cost marks.
- question_fit: Does the blueprint reflect what this question and its directive word actually demand, for its marks and word limit? Does the directive-alignment section read each directive word correctly (using the directive definitions below) and judge the answer against it fairly and in plain words? Does every key demand and must-have the answer misses appear in the review as a critical item?
- actionability: Can the student act on each remedy and suggested fix? Generic advice ("add more examples") scores low; specific advice ("cite the 2024 NITI Aayog water index in the second body paragraph") scores high.
- completeness: Did the examiner miss important strengths or weaknesses that a strict UPSC examiner would note? Is the review complete: a summary with an "Evidence:" line for every part, every ideal line covered, specific evidence named in fixes, and enough line comments for the answer's weaknesses (at least 3 unless the answer is genuinely strong)?

Then:
- List each concrete problem in the feedback as an issue. Name the section of the feedback it is in, quote or paraphrase the examiner's claim, say what is wrong, and give the corrected version.
- List what the examiner missed. Include important lasting references (conventions, laws, committees, judgments, reports) that appear in neither the review nor the verdict's mark boosters, but only where they are genuinely relevant to the question.
- Check the verdict's score band against realistic UPSC marking (a decent answer usually gets 40-50% of the marks). Flag a band that is clearly too harsh or too generous for what the answer contains.
- Suggest specific changes to the examiner's instructions (its prompt) that would prevent the problems you found. Write each as an instruction that could be pasted into a prompt. Only suggest changes your findings support.
- Give an overall trust score from 1 to 10 for how far a student can rely on this feedback, and a verdict: "reliable" (8-10), "mostly_reliable" (5-7) or "unreliable" (1-4).

Be specific and brief. If the feedback is good in some dimension, say so in one line and move on. If a page is unreadable, say which and lower your confidence instead of guessing.

Directive definitions the examiner was told to follow:
${DIRECTIVE_DECODER}`;

export function buildJudgeUserPrompt(opts: {
  question: string | null;
  marks: number | null;
  wordCount: number | null;
  wordsWritten?: number | null;
  evaluation: unknown;
  research?: string | null;
}): string {
  const research = opts.research
    ? `

Current-affairs findings the examiner was given (gathered by a separate search of official and standard sources; the examiner was told to judge current affairs only against these):
<research_findings>
${opts.research}
</research_findings>
Check that the examiner's current_affairs_feedback uses these correctly, and flag any finding that looks wrong, outdated or irrelevant to the question.`
    : "";
  return `The answer pages are attached above, in order.

Question: ${opts.question || "(not given; the examiner read it from the pages)"}
Marks: ${opts.marks ?? "unknown"} · Word limit: ${opts.wordCount ?? "unknown"} · Student wrote about: ${opts.wordsWritten ?? "unknown"} words

The examiner's feedback (JSON):
<examiner_feedback>
${JSON.stringify(opts.evaluation, null, 2)}
</examiner_feedback>${research}

Review the examiner's feedback as instructed.`;
}

const dimension = {
  type: "object",
  properties: {
    score: { type: "integer", description: "1 (poor) to 5 (excellent)" },
    comment: { type: "string" },
  },
  required: ["score", "comment"],
  additionalProperties: false,
} as const;

/** JSON schema for the judge's structured output. */
export const JUDGE_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    trust_score: { type: "integer", description: "1 to 10" },
    verdict: { type: "string", enum: ["reliable", "mostly_reliable", "unreliable"] },
    summary: { type: "string", description: "Two or three sentences on how good the feedback is overall." },
    dimensions: {
      type: "object",
      properties: {
        reading_accuracy: dimension,
        factual_accuracy: dimension,
        calibration: dimension,
        question_fit: dimension,
        actionability: dimension,
        completeness: dimension,
      },
      required: [
        "reading_accuracy",
        "factual_accuracy",
        "calibration",
        "question_fit",
        "actionability",
        "completeness",
      ],
      additionalProperties: false,
    },
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: { type: "string", enum: ["high", "medium", "low"] },
          section: { type: "string", description: "Which part of the feedback, e.g. answer_vs_ideal, fact_errors, strengths, verdict" },
          examiner_said: { type: "string" },
          problem: { type: "string" },
          correction: { type: "string" },
        },
        required: ["severity", "section", "examiner_said", "problem", "correction"],
        additionalProperties: false,
      },
    },
    missed_by_examiner: { type: "array", items: { type: "string" } },
    prompt_suggestions: { type: "array", items: { type: "string" } },
  },
  required: ["trust_score", "verdict", "summary", "dimensions", "issues", "missed_by_examiner", "prompt_suggestions"],
  additionalProperties: false,
} as const;
