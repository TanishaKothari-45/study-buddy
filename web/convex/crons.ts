import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Convex stops any action after 10 minutes. If that happens mid-evaluation,
// the row would stay "processing" forever and block the student's next upload.
crons.interval("fail stuck evaluations", { minutes: 5 }, internal.watchdog.failStuck, {});

// Current affairs library intake (convex/library/intake.ts). Times are UTC.
// PIB's feed shows only the latest 20 releases, so it is read every 2 hours.
crons.interval("library: PIB releases", { hours: 2 }, internal.library.intake.runPib, {});
// 19:30 IST, after the day's RBI releases.
crons.daily("library: RBI press releases", { hourUTC: 14, minuteUTC: 0 }, internal.library.intake.runRbi, {});
// 20:30 IST: new bills, and bills whose status moved (the old card is replaced).
crons.daily("library: PRS bill track", { hourUTC: 15, minuteUTC: 0 }, internal.library.intake.runPrsBills, {});
// 11:30 PM IST: today's news headlines, traced to official sources (cards only from official/research pages).
crons.daily("library: headlines to official sources", { hourUTC: 18, minuteUTC: 0 }, internal.library.discovery.runHeadlines, {});
// 2:30 AM IST: fill past PIB releases, a slice a night, until 12 months are covered.
crons.daily("library: PIB backfill", { hourUTC: 21, minuteUTC: 0 }, internal.library.intake.autoBackfillPib, {});
// Weekly sweep of every subtopic's trusted sites, one group of subjects a day, 3:30 AM IST.
// A subtopic's first sweep looks back 12 months, so the library fills itself.
crons.weekly("library sweep: GS1 (culture, history, society, geography)", { dayOfWeek: "sunday", hourUTC: 22, minuteUTC: 0 }, internal.library.discovery.runGroup, { group: "gs1" });
crons.weekly("library sweep: polity and governance", { dayOfWeek: "monday", hourUTC: 22, minuteUTC: 0 }, internal.library.discovery.runGroup, { group: "polity_governance" });
crons.weekly("library sweep: IR and ethics", { dayOfWeek: "tuesday", hourUTC: 22, minuteUTC: 0 }, internal.library.discovery.runGroup, { group: "ir_ethics" });
crons.weekly("library sweep: economy and agriculture", { dayOfWeek: "wednesday", hourUTC: 22, minuteUTC: 0 }, internal.library.discovery.runGroup, { group: "economy_agriculture" });
crons.weekly("library sweep: environment and disaster", { dayOfWeek: "thursday", hourUTC: 22, minuteUTC: 0 }, internal.library.discovery.runGroup, { group: "environment_disaster" });
crons.weekly("library sweep: science and security", { dayOfWeek: "friday", hourUTC: 22, minuteUTC: 0 }, internal.library.discovery.runGroup, { group: "science_security" });
// Saturday: major reports for each paper, when the last report sweep is ~3 months old.
// 5:30 AM IST: cheap judge (Gemini Flash) blind-compares web vs library-first research on recent answers.
crons.daily("library: shadow review", { hourUTC: 0, minuteUTC: 0 }, internal.library.review.reviewShadows, {});
// Sunday 6:30 AM IST: Opus re-judges 3 of those pairs to check the cheap judge.
crons.weekly("library: Opus spot-check of reviews", { dayOfWeek: "sunday", hourUTC: 1, minuteUTC: 0 }, internal.library.review.spotCheckWithOpus, {});
crons.weekly("library sweep: major reports", { dayOfWeek: "saturday", hourUTC: 22, minuteUTC: 0 }, internal.library.discovery.sweepAllReports, {});

export default crons;
