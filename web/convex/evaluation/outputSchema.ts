/**
 * The fixed shape of Gemini's evaluation reply, and a check that runs on every reply.
 *
 * The prompt (promptAssets.ts, generated from the Python prompt) describes each field.
 * This schema makes the fields required, so a reply cannot silently leave a section out.
 * Gemini enforces it when no tool is attached. When we fall back to Gemini's own Google
 * search, the schema is not sent (search plus a schema is unreliable), and
 * checkEvaluation() plus one re-ask is the safety net.
 */

const str = { type: "string" };
const strArray = { type: "array", items: str };

const fixOptions = {
  type: "array",
  items: {
    type: "object",
    properties: { add: str, where: str, uses: strArray },
    required: ["add", "where"],
  },
};

const yourLine = {
  type: "object",
  properties: {
    you_wrote: str,
    verdict: { type: "string", enum: ["weak", "off-topic", "wrong fact"] },
    evidence: { type: "string", enum: ["missing", "incomplete", "not needed"] },
    comment: str,
    fix: str,
    options: fixOptions,
    margin_note: str,
  },
  required: ["you_wrote", "verdict", "evidence", "comment", "fix"],
};

const reviewItem = {
  type: "object",
  properties: {
    ideal_line: str,
    element: str,
    status: { type: "string", enum: ["covered", "weak", "missing"] },
    done_well: str,
    severity: { type: "string", enum: ["critical", "high", "medium", "low"] },
    comment: str,
    fix: str,
    options: fixOptions,
    your_lines: { type: "array", items: yourLine },
  },
  required: ["element", "status"],
};

const reviewGroup = {
  type: "object",
  properties: {
    group: str,
    summary: str,
    items: { type: "array", items: reviewItem, minItems: 1 },
  },
  required: ["group", "summary", "items"],
};

export const EVALUATION_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    question: str,
    marks: { type: "integer" },
    word_count: { type: "integer" },
    words_written: { type: "integer" },
    paper_and_subject_identification: {
      type: "object",
      properties: {
        gs_paper: { type: "string", enum: ["GS1", "GS2", "GS3", "GS4"] },
        subject_domain: str,
        primary_domain: str,
        secondary_domain: str,
      },
      required: ["gs_paper", "subject_domain", "primary_domain"],
    },
    feedback: {
      type: "object",
      properties: {
        examiner_expectation_blueprint: {
          type: "object",
          properties: {
            key_demands_of_the_question: strArray,
            ideal_logical_structure: {
              type: "object",
              properties: { introduction: str, body: str, conclusion: str },
              required: ["introduction", "body", "conclusion"],
            },
            non_negotiables: strArray,
          },
          required: ["key_demands_of_the_question", "ideal_logical_structure", "non_negotiables"],
        },
        verdict: {
          type: "object",
          properties: {
            top_line: str,
            score: {
              type: "object",
              properties: {
                from: { type: "integer" },
                to: { type: "integer" },
                out_of: { type: "integer" },
                why: str,
              },
              required: ["from", "to", "out_of", "why"],
            },
            diagnosis: str,
            work_on: strArray,
            mark_boosters: {
              type: "array",
              items: {
                type: "object",
                properties: { add: str, where: str, why_it_helps: str },
                required: ["add", "where", "why_it_helps"],
              },
            },
          },
          required: ["top_line", "score", "diagnosis", "work_on", "mark_boosters"],
        },
        strategy_tip: str,
        strengths: strArray,
        answer_vs_ideal: { type: "array", items: reviewGroup, minItems: 1 },
        fact_errors: {
          type: "array",
          items: {
            type: "object",
            properties: { you_wrote: str, correct: str, why_it_matters: str, margin_note: str },
            required: ["you_wrote", "correct", "why_it_matters"],
          },
        },
        presentation: {
          type: "array",
          items: {
            type: "object",
            properties: {
              you_wrote: str,
              comment: str,
              fix: str,
              severity: { type: "string", enum: ["high", "medium", "low"] },
            },
            required: ["comment", "fix", "severity"],
          },
        },
        visual_feedback: {
          type: "object",
          properties: {
            needed: { type: "string", enum: ["yes", "would help", "no"] },
            you_drew: {
              type: "object",
              properties: {
                what: str,
                verdict: { type: "string", enum: ["good", "partly useful", "not relevant", "none"] },
                worked: str,
                improve: str,
              },
              required: ["what", "verdict", "worked", "improve"],
            },
            could_add: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  visual: { type: "string", enum: ["table", "flowchart", "diagram", "map", "matrix", "timeline"] },
                  what: str,
                  where: str,
                  why_it_helps: str,
                },
                required: ["visual", "what", "where", "why_it_helps"],
              },
            },
          },
          required: ["needed", "you_drew", "could_add"],
        },
        directive_alignment: {
          type: "object",
          properties: {
            directive_identified: str,
            alignment_assessment: str,
            issues_if_any: strArray,
            how_to_improve: str,
          },
          required: ["directive_identified", "alignment_assessment", "issues_if_any", "how_to_improve"],
        },
        current_affairs_feedback: {
          type: "object",
          properties: {
            relevance: { type: "string", enum: ["must have", "good to have", "not needed"] },
            you_used: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  you_wrote: str,
                  check: { type: "string", enum: ["correct", "outdated", "wrong", "not checked"] },
                  note: str,
                },
                required: ["you_wrote", "check", "note"],
              },
            },
            add: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  level: { type: "string", enum: ["must have", "good to have"] },
                  development: str,
                  date: str,
                  where: str,
                  how_to_link: str,
                  why: str,
                  uses: strArray,
                },
                required: ["level", "development", "date", "where", "how_to_link", "why"],
              },
            },
            more: {
              type: "array",
              items: {
                type: "object",
                properties: { development: str, date: str, where: str },
                required: ["development", "date", "where"],
              },
            },
          },
          required: ["relevance", "you_used", "add", "more"],
        },
      },
      required: [
        "examiner_expectation_blueprint",
        "verdict",
        "strategy_tip",
        "strengths",
        "answer_vs_ideal",
        "fact_errors",
        "presentation",
        "visual_feedback",
        "directive_alignment",
        "current_affairs_feedback",
      ],
    },
  },
  required: ["question", "marks", "word_count", "words_written", "paper_and_subject_identification", "feedback"],
} as const;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * Lists what is missing or broken in a parsed reply, in words Gemini can act on.
 * An empty list means the reply is complete.
 */
export function checkEvaluation(feedback: unknown): string[] {
  const problems: string[] = [];
  if (!isRec(feedback)) return ["The reply has no feedback object."];

  for (const key of ["examiner_expectation_blueprint", "directive_alignment", "current_affairs_feedback"]) {
    if (!isRec(feedback[key])) problems.push(`"${key}" is missing.`);
  }
  const verdict = feedback.verdict;
  if (!isRec(verdict) || !text(verdict.top_line)) {
    problems.push(`"verdict.top_line" is empty.`);
  } else {
    if (!text(verdict.diagnosis)) problems.push(`"verdict.diagnosis" is empty.`);
    if (!Array.isArray(verdict.work_on) || verdict.work_on.length === 0) problems.push(`"verdict.work_on" needs 2-3 fixes.`);
    const sc = verdict.score;
    if (!isRec(sc) || typeof sc.from !== "number" || typeof sc.to !== "number" || !text(sc.why)) {
      problems.push(`"verdict.score" needs whole-number "from" and "to", "out_of" and a "why" line (Rule 10).`);
    } else if (sc.from > sc.to) {
      problems.push(`"verdict.score.from" must not be higher than "to".`);
    }
  }
  if (!isRec(feedback.visual_feedback) || !text(feedback.visual_feedback.needed)) {
    problems.push(`"visual_feedback" must be an object with "needed", "you_drew" and "could_add".`);
  }

  const ca = feedback.current_affairs_feedback;
  if (isRec(ca) && Array.isArray(ca.add)) {
    ca.add.forEach((a, i) => {
      if (isRec(a) && !text(a.how_to_link)) {
        problems.push(`current_affairs_feedback.add item ${i + 1} has no "how_to_link" line.`);
      }
    });
  }

  const groups = Array.isArray(feedback.answer_vs_ideal) ? feedback.answer_vs_ideal : [];
  if (groups.length === 0) {
    problems.push(`"answer_vs_ideal" is missing or empty. It must have the Introduction, each body Part and the Conclusion.`);
    return problems;
  }

  groups.forEach((g, gi) => {
    const name = isRec(g) && text(g.group) ? `"${text(g.group)}"` : `group ${gi + 1}`;
    if (!isRec(g)) {
      problems.push(`answer_vs_ideal ${name} is not an object.`);
      return;
    }
    const summary = text(g.summary);
    if (!summary) problems.push(`${name} has no summary.`);
    else if (!/evidence\s*:/i.test(summary)) problems.push(`${name}: the summary must end with a line starting "Evidence:".`);
    const items = Array.isArray(g.items) ? g.items : [];
    if (items.length === 0) problems.push(`${name} has no items.`);
    items.forEach((it) => {
      if (!isRec(it)) return;
      const el = text(it.element) || "an item";
      const status = text(it.status);
      if (!["covered", "weak", "missing"].includes(status)) {
        problems.push(`${name} / ${el}: status must be covered, weak or missing.`);
        return;
      }
      if (status === "covered") return;
      if (!["critical", "high", "medium", "low"].includes(text(it.severity))) {
        problems.push(`${name} / ${el}: a ${status} item needs a severity.`);
      }
      if (status === "missing" && !text(it.fix)) problems.push(`${name} / ${el}: a missing item needs a fix.`);
      const lines = Array.isArray(it.your_lines) ? it.your_lines : [];
      if (status === "weak" && lines.length === 0) {
        problems.push(`${name} / ${el}: a weak item must list the student line that shows the weakness.`);
      }
      lines.forEach((l) => {
        if (isRec(l) && (!text(l.you_wrote) || !text(l.fix))) {
          problems.push(`${name} / ${el}: every listed line needs "you_wrote" and a "fix".`);
        }
      });
    });
  });

  return problems;
}
