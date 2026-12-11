import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Convex stops any action after 10 minutes. If that happens mid-evaluation,
// the row would stay "processing" forever and block the student's next upload.
crons.interval("fail stuck evaluations", { minutes: 5 }, internal.watchdog.failStuck, {});

export default crons;
