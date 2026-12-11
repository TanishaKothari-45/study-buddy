/**
 * Evaluation prompt building and response parsing.
 *
 * Ported from backend/app/worker.py (_build_evaluation_prompt and
 * _parse_evaluation_response) for single-answer mode. Keep the wording in step
 * with the Python version until the Python backend is retired.
 */

export type MarginComment = {
  anchor_text: string;
  comment: string;
  comment_type: string;
  severity?: "low" | "medium" | "high";
  suggested_fix?: string;
};

export type EvaluationFeedback = {
  examiner_expectation_blueprint: {
    key_demands_of_the_question: string[];
    ideal_logical_structure: { introduction: string; body: string; conclusion: string };
    non_negotiables: string[];
  };
  strengths: string[];
  critical_gaps_and_remedies: unknown[];
  section_wise_assessment: { introduction: string; body: string; conclusion: string };
  directive_alignment: unknown;
  evidence_feedback: string;
  visual_feedback: unknown;
  strategy_tip: unknown;
  overall_assessment: string;
  verdict: unknown;
  current_affairs_feedback: unknown;
  margin_comments: MarginComment[];
  answer_vs_ideal: unknown[];
  fact_errors: unknown[];
  presentation: unknown[];
};

export type ParsedEvaluation = {
  question: string;
  marks: number;
  word_count: number;
  /** Words the student actually wrote (word_count is the limit). */
  words_written: number | null;
  paper_and_subject_identification: unknown;
  feedback: EvaluationFeedback;
};

export function buildEvaluationPrompt(opts: {
  providedQuestion?: string;
  syllabusJson?: string;
}): string {
  const providedQuestion = (opts.providedQuestion ?? "").trim();
  const topic = providedQuestion || "the topic";
  const parts: string[] = [];

  if (providedQuestion) {
    parts.push(`**QUESTION PROVIDED**: ${providedQuestion}

**TASK**: Extract marks and word count from the question or uploaded file, then evaluate the student's handwritten answer.

`);
  } else {
    parts.push(`**TASK**:
1. First, extract the QUESTION text from the uploaded file(s)
2. Extract the MARKS (10 or 15) and WORD COUNT (150 or 250 words) from the question or file
   - 10 marks = 150 words
   - 15 marks = 250 words
3. Then evaluate the student's handwritten answer

`);
  }

  parts.push(`**REQUIREMENTS FOR EVALUATION**:
1. Extract question, marks, and word_count from the uploaded file(s) if not provided
2. Identify specific strengths in the student's answer
3. Point out missing elements (facts, examples, structure, visuals)
4. Provide actionable improvement suggestions
5. Comment on IBC format adherence and evidence usage
6. Assess directive alignment (if directive word is present in question)
7. Comment on whether visuals (maps/diagrams/tables) were needed but missing
8. Give an overall encouraging assessment
9. **GROUNDING RESEARCH (Google Search Tool)**: If relevant, the model SHOULD perform a search to grounding its evaluation with recent facts (2024-2026).
   Use the following search query patterns to guide your grounding:
   - "Latest government policies and schemes related to ${topic} (2024-2026)"
   - "Recent Supreme Court and High Court judgments relevant to ${topic}"
   - "Key international reports, agreements or summits related to ${topic} (year 2024-2026)"
   - "Recent news on events, crises or significant developments in ${topic} (2024-2026)"
   - "Current data or indices relevant to ${topic} (latest reports/statistics)"
`);

  if (opts.syllabusJson) {
    parts.push(`
**UPSC SYLLABUS ANCHOR (Rule 1a)**:
Use this syllabus to identify GS Paper and Subject Domain:

\`\`\`json
${opts.syllabusJson}
\`\`\`
`);
  }

  parts.push(`
**TASK**: Read the student's handwritten answer from the uploaded file and provide detailed feedback.

**Note**: This is FEEDBACK ONLY. Do NOT generate an improved answer. Focus solely on evaluating the student's work.

Return ONLY a valid JSON object as specified in the system prompt. The JSON must include:
- "question": extracted question text
- "marks": 10 or 15
- "word_count": 150 or 250 (the word limit)
- "words_written": how many words the student actually wrote
- "paper_and_subject_identification": {
  "gs_paper": "GS1 | GS2 | GS3 | GS4",
  "primary_domain": "Domain from syllabus",
  "secondary_domain": "Optional"
}
- "feedback": evaluation feedback object

No markdown code blocks, no commentary.`);

  return parts.join("");
}

/** Pull the JSON object out of a model reply that may be wrapped in a code fence or prose. */
function extractJson(text: string): unknown {
  let cleaned = text.trim();
  if (cleaned.startsWith("```json")) cleaned = cleaned.slice(7);
  if (cleaned.startsWith("```")) cleaned = cleaned.slice(3);
  if (cleaned.endsWith("```")) cleaned = cleaned.slice(0, -3);
  cleaned = cleaned.trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    // With Google Search grounding on, Gemini sometimes adds a sentence around
    // the JSON. Fall back to the outermost {...} block.
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("The evaluator returned a reply that isn't valid JSON.");
  }
}

export function parseEvaluationResponse(responseText: string): ParsedEvaluation {
  const data = extractJson(responseText) as Record<string, any>;

  const question: string = typeof data.question === "string" ? data.question : "";
  let marks: number = Number(data.marks ?? 15);
  let wordCount: number = Number(data.word_count ?? 250);

  // 10 marks = 150 words, 15 marks = 250 words.
  if (marks !== 10 && marks !== 15) {
    if (wordCount === 150) marks = 10;
    else if (wordCount === 250) marks = 15;
    else {
      marks = 15;
      wordCount = 250;
    }
  }
  if (marks === 10) wordCount = 150;
  if (marks === 15) wordCount = 250;

  const fb = (data.feedback ?? data) as Record<string, any>;
  const feedback: EvaluationFeedback = {
    examiner_expectation_blueprint: fb.examiner_expectation_blueprint ?? {
      key_demands_of_the_question: [],
      ideal_logical_structure: { introduction: "", body: "", conclusion: "" },
      non_negotiables: [],
    },
    strengths: fb.strengths ?? [],
    critical_gaps_and_remedies: fb.critical_gaps_and_remedies ?? [],
    section_wise_assessment: fb.section_wise_assessment ?? {
      introduction: "",
      body: "",
      conclusion: "",
    },
    directive_alignment: fb.directive_alignment ?? null,
    evidence_feedback: fb.evidence_feedback ?? "",
    visual_feedback: fb.visual_feedback ?? null,
    strategy_tip: fb.strategy_tip ?? null,
    overall_assessment: fb.overall_assessment ?? "",
    verdict: fb.verdict ?? null,
    current_affairs_feedback: fb.current_affairs_feedback ?? null,
    margin_comments: fb.margin_comments ?? [],
    answer_vs_ideal: Array.isArray(fb.answer_vs_ideal) ? fb.answer_vs_ideal : [],
    fact_errors: Array.isArray(fb.fact_errors) ? fb.fact_errors : [],
    presentation: Array.isArray(fb.presentation) ? fb.presentation : [],
  };

  return {
    question,
    marks,
    word_count: wordCount,
    words_written: Number.isFinite(Number(data.words_written)) && Number(data.words_written) > 0 ? Math.round(Number(data.words_written)) : null,
    paper_and_subject_identification: data.paper_and_subject_identification ?? null,
    feedback,
  };
}

/** Turn a raw Gemini/SDK error into something a student can act on. */
export function friendlyGeminiError(raw: string): string {
  const msg = raw.toLowerCase();
  if (msg.includes("api key") || msg.includes("api_key_invalid") || msg.includes("permission_denied")) {
    return "The Gemini API key was rejected. Check GEMINI_API_KEY in the Convex dashboard.";
  }
  if (msg.includes("quota") || msg.includes("resource_exhausted") || msg.includes("429")) {
    return "Gemini's rate limit was hit. Wait a minute and try again.";
  }
  if (msg.includes("deadline") || msg.includes("timeout") || msg.includes("timed out")) {
    return "Gemini took too long to respond. Try again, or upload fewer pages.";
  }
  if (msg.includes("overloaded") || msg.includes("503") || msg.includes("unavailable")) {
    return "Gemini is overloaded right now. Try again in a moment.";
  }
  return raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
}
