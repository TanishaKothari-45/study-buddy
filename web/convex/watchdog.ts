import { internalMutation } from "./_generated/server";

const MINUTE = 60_000;
/** Convex kills an action at 10 minutes, so anything older than this is dead. */
const PROCESSING_LIMIT = 12 * MINUTE;
/** Batch answers start up to ~7 minutes apart, so give queued rows more room. */
const QUEUED_LIMIT = 20 * MINUTE;
const DETECTING_LIMIT = 12 * MINUTE;
const JUDGE_LIMIT = 15 * MINUTE;
/** Rows handled per run; the cron runs every 5 minutes. */
const MAX_ROWS = 100;

const STUCK_MESSAGE = "This evaluation took too long and was stopped. Please try again.";

/**
 * Mark runs that were cut off (or never started) as failed, so the student
 * can upload again. A late result from the old run is dropped, because
 * evaluations.complete only saves while the row is still "processing".
 */
export const failStuck = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let fixed = 0;

    const processing = await ctx.db
      .query("evaluations")
      .withIndex("by_status", (q) => q.eq("status", "processing"))
      .take(MAX_ROWS);
    for (const e of processing) {
      const since = e.startedAt ?? e.queuedAt ?? e.createdAt;
      if (now - since > PROCESSING_LIMIT) {
        await ctx.db.patch(e._id, { status: "failed", error: STUCK_MESSAGE, completedAt: now });
        fixed++;
      }
    }

    const queued = await ctx.db
      .query("evaluations")
      .withIndex("by_status", (q) => q.eq("status", "queued"))
      .take(MAX_ROWS);
    for (const e of queued) {
      if (now - (e.queuedAt ?? e.createdAt) > QUEUED_LIMIT) {
        await ctx.db.patch(e._id, { status: "failed", error: STUCK_MESSAGE, completedAt: now });
        fixed++;
      }
    }

    const detecting = await ctx.db
      .query("batches")
      .withIndex("by_status", (q) => q.eq("status", "detecting"))
      .take(MAX_ROWS);
    for (const b of detecting) {
      if (now - b.createdAt > DETECTING_LIMIT) {
        await ctx.db.patch(b._id, {
          status: "failed",
          error: "Reading this sheet took too long and was stopped. Please try again.",
        });
        fixed++;
      }
    }

    // Claude's review runs after the evaluation completes.
    for (const status of ["pending", "running"] as const) {
      const judging = await ctx.db
        .query("evaluations")
        .withIndex("by_judge_status", (q) => q.eq("judgeStatus", status))
        .take(MAX_ROWS);
      for (const e of judging) {
        if (now - (e.judgeStartedAt ?? e.completedAt ?? e.createdAt) > JUDGE_LIMIT) {
          await ctx.db.patch(e._id, { judgeStatus: "failed", judgeError: "Claude's review took too long and was stopped." });
          fixed++;
        }
      }
    }

    if (fixed > 0) console.warn(`Watchdog marked ${fixed} stuck run(s) as failed`);
  },
});
