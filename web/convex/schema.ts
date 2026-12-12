import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const evaluationStatus = v.union(
  v.literal("queued"),
  v.literal("processing"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("cancelled"),
);

/** Where a running evaluation is, shown as the progress steps in the UI. */
export const evaluationStage = v.union(
  v.literal("uploading"),
  v.literal("reading"),
  v.literal("researching"),
  v.literal("grading"),
  v.literal("finalizing"),
);

export const gsPaper = v.union(v.literal("GS1"), v.literal("GS2"), v.literal("GS3"), v.literal("GS4"));

/** Mains marks: 10 (150-word limit) or 15 (250-word limit). */
export const marksValue = v.union(v.literal(10), v.literal(15));

/** Per-answer summary, see `Analysis` in convex/analysis.ts. */
export const analysisValidator = v.object({
  version: v.number(),
  gsPaper: v.optional(gsPaper),
  domainId: v.optional(v.string()),
  domainLabel: v.optional(v.string()),
  topicId: v.optional(v.string()),
  topicLabel: v.optional(v.string()),
  secondDomainId: v.optional(v.string()),
  taggedBy: v.union(v.literal("tagger"), v.literal("evaluator"), v.literal("none")),
  taggerModel: v.optional(v.string()),
  syllabusDomain: v.optional(v.string()),
  directive: v.optional(v.string()),
  directiveKey: v.optional(v.string()),
  marks: v.optional(v.number()),
  wordLimit: v.optional(v.number()),
  wordsWritten: v.optional(v.number()),
  scoreFrom: v.optional(v.number()),
  scoreTo: v.optional(v.number()),
  outOf: v.optional(v.number()),
  scorePct: v.optional(v.number()),
  covered: v.number(),
  weak: v.number(),
  missing: v.number(),
  criticalGaps: v.number(),
  factErrors: v.number(),
});

export default defineSchema({
  // The app owns the users table. Convex Auth stores only the id that
  // users.createUserPassword returns; the email lives in the username component.
  users: defineTable({
    createdAt: v.number(),
    /** Short name shown in the profile chip instead of the email. */
    username: v.optional(v.string()),
  }),

  /** A sheet with several answers. Gemini finds each question, then every
   *  answer becomes its own evaluation (same pipeline as a single answer). */
  batches: defineTable({
    userId: v.id("users"),
    status: v.union(v.literal("detecting"), v.literal("evaluating"), v.literal("failed"), v.literal("cancelled")),
    files: v.array(
      v.object({
        storageId: v.id("_storage"),
        name: v.string(),
        contentType: v.string(),
        size: v.number(),
      }),
    ),
    answers: v.optional(
      v.array(
        v.object({
          questionNumber: v.number(),
          question: v.string(),
          marks: v.optional(v.number()),
          startPage: v.number(),
          endPage: v.number(),
          evaluationId: v.optional(v.id("evaluations")),
        }),
      ),
    ),
    error: v.optional(v.string()),
    gsPaper: v.optional(v.union(v.literal("GS1"), v.literal("GS2"), v.literal("GS3"), v.literal("GS4"))),
    /** Marks used for answers whose marks can't be read from the sheet. */
    defaultMarks: v.optional(v.union(v.literal(10), v.literal(15))),
    createdAt: v.number(),
  })
    .index("by_user", ["userId", "createdAt"])
    .index("by_status", ["status"]),

  /**
   * Question bank only: current-affairs research planned from the question alone,
   * shared by every student who picks that question (convex/bankResearch.ts).
   * Made on the first pick, refreshed after BANK_RESEARCH_TTL_DAYS.
   */
  bankResearch: defineTable({
    questionId: v.string(),
    research: v.any(),
    promptVersion: v.string(),
    createdAt: v.number(),
  }).index("by_question", ["questionId", "createdAt"]),
  evaluations: defineTable({
    userId: v.id("users"),
    mode: v.literal("single"),
    /** Set when this answer came from a multi-answer sheet. */
    batchId: v.optional(v.id("batches")),
    questionNumber: v.optional(v.number()),
    /** GS paper the student picked, if any. Narrows the syllabus classification. */
    gsPaper: v.optional(v.union(v.literal("GS1"), v.literal("GS2"), v.literal("GS3"), v.literal("GS4"))),
    /** Marks the student picked (or the sheet default / detected marks in a batch). 10 = 150 words, 15 = 250. */
    marks: v.optional(v.union(v.literal(10), v.literal(15))),
    status: evaluationStatus,
    stage: v.optional(evaluationStage),
    /** The question the student typed, if any. Otherwise Gemini reads it from the files. */
    providedQuestion: v.optional(v.string()),
    /** Set when the student picked a past-year question from the bank (convex/questionBank). */
    bankQuestionId: v.optional(v.string()),
    files: v.array(
      v.object({
        storageId: v.id("_storage"),
        name: v.string(),
        contentType: v.string(),
        size: v.number(),
      }),
    ),
    /** Same shape the FastAPI backend returned, so the result card is unchanged. */
    result: v.optional(v.any()),
    error: v.optional(v.string()),
    /** Which Gemini model wrote the evaluation. */
    evaluatorModel: v.optional(v.string()),
    /** Claude's review of Gemini's evaluation (the "judge"). */
    judgeStatus: v.optional(
      v.union(v.literal("pending"), v.literal("running"), v.literal("completed"), v.literal("failed"), v.literal("skipped")),
    ),
    judgeModel: v.optional(v.string()),
    judge: v.optional(v.any()),
    judgeError: v.optional(v.string()),
    judgeUsage: v.optional(v.object({ inputTokens: v.number(), outputTokens: v.number() })),
    /** When Claude's review was last queued; the watchdog uses it. */
    judgeStartedAt: v.optional(v.number()),
    // Current-affairs research done before grading (see convex/research.ts).
    research: v.optional(v.any()),
    /** Where each flagged quote sits on the photo (convex/locateLines.ts). Box is [ymin, xmin, ymax, xmax], 0-1000. */
    lineBoxStatus: v.optional(v.union(v.literal("pending"), v.literal("completed"), v.literal("skipped"), v.literal("failed"))),
    lineBoxes: v.optional(v.array(v.object({ quote: v.string(), page: v.number(), box: v.array(v.number()) }))),
    lineBoxNote: v.optional(v.string()),
    /** Flat facts about the finished answer for history filters and progress reports (convex/analysis.ts). */
    analysis: v.optional(analysisValidator),
    createdAt: v.number(),
    /** Set when an existing evaluation is queued again (e.g. new marks in a batch). */
    queuedAt: v.optional(v.number()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId", "createdAt"])
    .index("by_user_paper", ["userId", "analysis.gsPaper", "createdAt"])
    .index("by_user_status", ["userId", "status"])
    .index("by_user_bank", ["userId", "bankQuestionId", "createdAt"])
    .index("by_bank_question", ["bankQuestionId", "createdAt"])
    .index("by_status", ["status"])
    .index("by_judge_status", ["judgeStatus"]),

  /**
   * One row per ideal-structure line the report checked, for every finished answer
   * (intro "Why it matters": missing, body "Economic": weak, ...). Written by
   * convex/analysis.ts; rebuilt whenever the evaluation is re-run. The raw for
   * "where do I lose marks" and "how have my intros improved" reports.
   */
  answerLines: defineTable({
    userId: v.id("users"),
    evaluationId: v.id("evaluations"),
    /** The answer's createdAt, so rows sort and window by when the answer was written. */
    createdAt: v.number(),
    gsPaper: v.optional(gsPaper),
    /** syllabus.json domain and topic ids (see convex/evaluation/syllabus.ts). */
    domainId: v.optional(v.string()),
    topicId: v.optional(v.string()),
    section: v.union(v.literal("intro"), v.literal("body"), v.literal("conclusion"), v.literal("other")),
    slot: v.union(
      v.literal("start_with"),
      v.literal("why_it_matters"),
      v.literal("dimension"),
      v.literal("for"),
      v.literal("against"),
      v.literal("judgement"),
      v.literal("sum_up"),
      v.literal("way_ahead"),
      v.literal("other"),
    ),
    /** The ideal-line label as the report wrote it ("Economic", "Way ahead"). */
    label: v.string(),
    partIndex: v.number(),
    partTitle: v.string(),
    status: v.union(v.literal("covered"), v.literal("weak"), v.literal("missing")),
    severity: v.optional(v.union(v.literal("critical"), v.literal("high"), v.literal("medium"), v.literal("low"))),
    evidence: v.optional(v.union(v.literal("missing"), v.literal("incomplete"))),
    wrongFacts: v.number(),
  })
    .index("by_evaluation", ["evaluationId"])
    .index("by_user", ["userId", "createdAt"])
    .index("by_user_slot", ["userId", "slot", "createdAt"])
    .index("by_user_domain", ["userId", "domainId", "createdAt"]),

  /**
   * Current affairs library: one card per kept item (convex/library/). A card is a
   * one-line gist, a summary (up to ~120 words) plus the exact facts, status, date and link, tagged
   * paper → syllabus domain → syllabus topic → current affairs subtopic → angle.
   */
  caItems: defineTable({
    sourceId: v.string(),
    sourceTier: v.union(v.literal("official"), v.literal("research"), v.literal("news"), v.literal("coaching")),
    url: v.string(),
    title: v.string(),
    /** Date of the release or event on the page, YYYY-MM-DD. */
    publishedOn: v.string(),
    kind: v.string(),
    /** One sentence on the exact point; what search matches on. */
    gist: v.optional(v.string()),
    summary: v.string(),
    keyFacts: v.array(v.string()),
    /** Status as on publishedOn: proposed, introduced, passed, in force, launched, ... */
    status: v.string(),
    /** Official name of the bill, act, scheme, report series or case, normalised; links later updates. */
    trackKey: v.optional(v.string()),
    trackName: v.optional(v.string()),
    paper: gsPaper,
    domainId: v.string(),
    topicId: v.optional(v.string()),
    subtopicId: v.string(),
    angle: v.string(),
    /** False once a newer card on the same bill replaces it. Only current cards are searched. */
    current: v.boolean(),
    supersededBy: v.optional(v.id("caItems")),
    /** PRS list status, to spot when a bill moves. */
    listStatus: v.optional(v.string()),
    embedding: v.array(v.float64()),
    model: v.string(),
    promptVersion: v.string(),
    createdAt: v.number(),
  })
    .index("by_url", ["url"])
    .index("by_track", ["trackKey", "publishedOn"])
    .index("by_source", ["sourceId", "createdAt"])
    .index("by_subtopic", ["subtopicId", "publishedOn"])
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 768,
      filterFields: ["paper", "current"],
    }),

  /** Every page the intake has looked at (kept or skipped), so nothing is read or paid for twice. */
  caSeen: defineTable({
    url: v.string(),
    sourceId: v.string(),
    kept: v.boolean(),
    reason: v.optional(v.string()),
    seenAt: v.number(),
  }).index("by_url", ["url"]),

  /** Small key/value state for the intake jobs (last sweep per subtopic, PIB backfill cursor). */
  caState: defineTable({
    key: v.string(),
    at: v.number(),
    num: v.optional(v.number()),
  }).index("by_key", ["key"]),

  /** Nightly blind comparison (Opus) of the web result vs the library-first version of real answers. */
  caShadowReviews: defineTable({
    evaluationId: v.id("evaluations"),
    at: v.number(),
    /** Judge model; weekly Opus spot-checks re-judge pairs Flash already judged. */
    judge: v.optional(v.string()),
    identical: v.boolean(),
    webOverall: v.optional(v.number()),
    libraryOverall: v.optional(v.number()),
    webAccuracy: v.optional(v.number()),
    libraryAccuracy: v.optional(v.number()),
    best: v.string(),
    summary: v.optional(v.string()),
    libraryProblems: v.optional(v.array(v.string())),
    libraryFindings: v.number(),
    webSearches: v.number(),
    webSearchesNeeded: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_evaluation", ["evaluationId"]),

  /** One row per intake run: what it read, kept and spent. */
  caRuns: defineTable({
    sourceId: v.string(),
    startedAt: v.number(),
    finishedAt: v.number(),
    listed: v.number(),
    newItems: v.number(),
    kept: v.number(),
    skipped: v.number(),
    updated: v.number(),
    errors: v.array(v.string()),
    inputTokens: v.number(),
    outputTokens: v.number(),
  }).index("by_source", ["sourceId", "startedAt"]),
});
