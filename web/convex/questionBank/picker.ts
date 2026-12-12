import { query } from "../_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { BANK, DOMAIN_NAMES, type BankPaper, type BankQuestion } from "./questions";

/**
 * "Need a question?" on the evaluate page: a question of the day, this week's
 * syllabus areas (2 fresh questions each), every area for browsing, and the
 * student's own attempts.
 */

/** Areas shown each week; they rotate every Monday (India time) so all areas come round in ~4 weeks. */
const WEEKLY_DOMAINS = 10;
/** Hide the "students wrote this today" count until it looks alive. */
const MIN_WRITERS_TO_SHOW = 5;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Internal answer quality (never shown to students): decides who gets "Try again".
 * Calibrated to real UPSC marking, where 6/15 is already a good score:
 * good ≥ 40% (4/10, 6/15), average 30-39% (3/10, 5/15), poor below 30% (≤2.5/10, ≤4/15).
 */
export type AttemptBand = "good" | "average" | "poor";
export function attemptBand(scorePct: number): AttemptBand {
  if (scorePct >= 0.4) return "good";
  if (scorePct >= 0.3) return "average";
  return "poor";
}

const PAPERS: BankPaper[] = ["GS1", "GS2", "GS3", "GS4"];

/** Domains in bank order, interleaved across papers (GS1, GS2, GS3, GS4, GS1…) so each week mixes papers. */
function interleavedDomains(): string[] {
  const byPaper = PAPERS.map((p) => [...new Set(BANK.filter((q) => q.paper === p).map((q) => q.domain))]);
  const out: string[] = [];
  for (let i = 0; byPaper.some((d) => i < d.length); i++) for (const d of byPaper) if (i < d.length) out.push(d[i]);
  return out;
}
const DOMAIN_ORDER = interleavedDomains();

/** Fixed pseudo-random order of the bank for the question of the day (same for everyone). */
const QOTD_ORDER: BankQuestion[] = (() => {
  const arr = [...BANK];
  let seed = 20261212;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
})();

export const forMe = query({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const istDay = Math.floor((now + IST_OFFSET_MS) / DAY_MS); // days since epoch, India time
    const dayStartUtc = istDay * DAY_MS - IST_OFFSET_MS;
    // 1 Jan 1970 was a Thursday; +3 makes weeks start on Monday.
    const week = Math.floor((istDay + 3) / 7);
    const weekStart = week * 7 - 3;
    const weekDomains = Array.from(
      { length: Math.min(WEEKLY_DOMAINS, DOMAIN_ORDER.length) },
      (_, i) => DOMAIN_ORDER[(week * WEEKLY_DOMAINS + i) % DOMAIN_ORDER.length],
    );

    // The student's attempts at bank questions, newest first.
    const userId = await getAuthUserId(ctx);
    const rows = userId
      ? await ctx.db
          .query("evaluations")
          .withIndex("by_user_bank", (q) => q.eq("userId", userId).gt("bankQuestionId", ""))
          .collect()
      : [];
    type Latest = {
      evaluationId: string;
      status: string;
      score: string | null;
      band: AttemptBand | null;
      at: number;
    };
    const attempts = new Map<string, { latest: Latest; count: number }>();
    for (const e of rows) {
      if (!e.bankQuestionId || e.status === "failed" || e.status === "cancelled") continue;
      const a = e.analysis;
      const score =
        a?.scoreFrom !== undefined && a?.outOf
          ? `${a.scoreTo !== undefined && a.scoreTo !== a.scoreFrom ? `${a.scoreFrom}–${a.scoreTo}` : a.scoreFrom}/${a.outOf}`
          : null;
      const latest: Latest = {
        evaluationId: e._id,
        status: e.status,
        score,
        band: a?.scorePct !== undefined ? attemptBand(a.scorePct) : null,
        at: e.createdAt,
      };
      const prev = attempts.get(e.bankQuestionId);
      if (!prev) attempts.set(e.bankQuestionId, { latest, count: 1 });
      else {
        prev.count++;
        if (latest.at > prev.latest.at) prev.latest = latest;
      }
    }

    const qotd = QOTD_ORDER[istDay % QOTD_ORDER.length];
    const writersToday = (
      await ctx.db
        .query("evaluations")
        .withIndex("by_bank_question", (q) => q.eq("bankQuestionId", qotd.id).gte("createdAt", dayStartUtc))
        .take(2000)
    ).length;

    // Each area offers its first 2 questions the student hasn't tried (the question of the day is shown on its own).
    const domains = DOMAIN_ORDER.map((domain) => {
      const all = BANK.filter((q) => q.domain === domain);
      const fresh = all.filter((q) => !attempts.has(q.id) && q.id !== qotd.id);
      return {
        domain,
        name: DOMAIN_NAMES[domain] ?? domain.replace(/_/g, " "),
        paper: all[0].paper,
        questions: fresh.slice(0, 2),
        left: fresh.length,
        total: all.length,
      };
    });

    const byId = new Map(BANK.map((q) => [q.id, q]));
    const myAttempts = [...attempts.entries()]
      .map(([id, a]) => ({ question: byId.get(id)!, ...a }))
      .filter((a) => a.question)
      // Poor answers first: those are the ones worth rewriting.
      .sort((x, y) => Number(y.latest.band === "poor") - Number(x.latest.band === "poor") || y.latest.at - x.latest.at);

    return {
      qotd: {
        question: qotd,
        writersToday: writersToday >= MIN_WRITERS_TO_SHOW ? writersToday : null,
        mine: attempts.get(qotd.id)?.latest ?? null,
      },
      weekDomains,
      weekEndsOn: (weekStart + 6) * DAY_MS, // UTC midnight of the Sunday (India date), for "changes Monday"
      domains,
      attempts: myAttempts,
    };
  },
});
