import * as locationService from "../services/location.service.js";

/*
 * Every CLEANUP_INTERVAL_MS, remove offline riders from Redis (riders:geo, riders:lastseen).
 * Started once by server.js and stopped on shutdown. A failed run (e.g. Redis down) is logged
 * and never crashes the server; the next run tries again. Runs never overlap.
 */

const CLEANUP_INTERVAL_MS = 10_000;

let timer = null;
let running = null; // the promise of the run in progress, if any

async function runOnce() {
  try {
    const removed = await locationService.removeStaleRiders();
    if (removed > 0) console.log(`Rider cleanup: removed ${removed} offline rider(s)`);
  } catch (err) {
    console.error(`Rider cleanup failed: ${err.message}`);
  }
}

function tick() {
  if (running) return; // previous run still going (slow Redis): skip this tick
  running = runOnce().finally(() => {
    running = null;
  });
}

/** Start the job. Calling it again while it is running does nothing. */
export function startRiderCleanupJob() {
  if (timer) return;
  timer = setInterval(tick, CLEANUP_INTERVAL_MS);
  timer.unref(); // never keeps the process alive on its own
}

/** Stop the job and wait for a run in progress to finish. */
export async function stopRiderCleanupJob() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (running) await running;
}
