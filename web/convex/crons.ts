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

export default crons;
