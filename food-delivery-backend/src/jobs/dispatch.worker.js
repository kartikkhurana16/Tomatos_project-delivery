import { DelayedError, Worker } from "bullmq";
import { createWorkerConnection } from "../config/queue.js";
import { DISPATCH_QUEUE_NAME, JOB, scheduleDispatchSweep } from "../queues/dispatch.queue.js";
import {
  DISPATCH_RESULT,
  NO_RIDER_RETRY_DELAY_MS,
  createOfferForOrder,
  expireOffer,
  radiusForStep,
  requeueStuckOrders,
} from "../services/dispatch.service.js";

/*
 * Runs dispatch-queue jobs in this same Node process, never inside an HTTP request.
 * Started once by server.js; closed on shutdown (waits for jobs in progress).
 * Every job is safe to run twice (see dispatch.service.js).
 *
 * drainDelay 30: an idle worker re-issues its blocking wait every 30 s instead of every 5 s
 * (Upstash bills every command). A new job still wakes the worker at once.
 */

const SCHEDULE_RETRY_MS = 10_000;

let worker = null;
let connection = null; // ours: BullMQ does not close a connection it was given
let scheduleTimer = null;

/**
 * Find a rider. No rider: the SAME job is re-delayed by 3 s with step + 1 (5 -> 8 -> 12 km,
 * then 12 km forever), so the order keeps exactly one retry chain. Stops on any other result
 * (offered, order assigned/cancelled/not READY, offer already pending).
 */
async function runDispatch(job, token) {
  const { orderId, step = 0 } = job.data;
  const radiusKm = radiusForStep(step);

  let outcome;
  try {
    outcome = await createOfferForOrder(orderId, radiusKm);
  } catch (err) {
    if (err.statusCode === 404) return { result: "ORDER_NOT_FOUND" }; // nothing to retry
    throw err;
  }
  const { result, offer } = outcome;

  if (result === DISPATCH_RESULT.NO_RIDER_AVAILABLE) {
    // Log the first searches at each radius, then every 20th, so a long wait is not noisy.
    if (step < 3 || step % 20 === 0) {
      console.log(`Dispatch ${orderId}: no rider within ${radiusKm} km (search ${step + 1}), retrying in 3 s`);
    }
    await job.updateData({ orderId, step: step + 1 });
    await job.moveToDelayed(Date.now() + NO_RIDER_RETRY_DELAY_MS, token);
    throw new DelayedError(); // tells BullMQ the job was re-delayed, not failed
  }

  console.log(
    `Dispatch ${orderId}: ${result} at ${radiusKm} km${offer ? ` (rider ${offer.riderId}, offer ${offer.id})` : ""}`,
  );
  return { result, offerId: offer?.id ?? null };
}

async function runExpireOffer(job) {
  const { expired } = await expireOffer(job.data.offerId);
  if (expired) console.log(`Offer ${job.data.offerId} expired; order re-queued for dispatch`);
  return { expired };
}

// Not logged: an order that is still waiting for a rider is found by every sweep (its add is
// ignored), which would print a line every 10 s.
async function runSweep() {
  return { found: await requeueStuckOrders() };
}

function processJob(job, token) {
  switch (job.name) {
    case JOB.DISPATCH:
      return runDispatch(job, token);
    case JOB.EXPIRE_OFFER:
      return runExpireOffer(job);
    case JOB.SWEEP:
      return runSweep();
    default:
      throw new Error(`Unknown dispatch job "${job.name}"`);
  }
}

/** Register the 10 s sweep. If Redis is not reachable yet, try again every 10 s. */
function scheduleSweep() {
  scheduleTimer = null;
  scheduleDispatchSweep().catch((err) => {
    console.warn(`Could not schedule the dispatch sweep (${err.message}); retrying in 10 s`);
    if (worker) scheduleTimer = setTimeout(scheduleSweep, SCHEDULE_RETRY_MS).unref();
  });
}

export function startDispatchWorker() {
  if (worker) return;
  connection = createWorkerConnection();
  worker = new Worker(DISPATCH_QUEUE_NAME, processJob, {
    connection,
    concurrency: 5,
    drainDelay: 30,
  });
  worker.on("failed", (job, err) => {
    const what = job?.data?.orderId ?? job?.data?.offerId ?? job?.name ?? "?";
    console.error(`Dispatch job ${job?.name ?? "?"} (${what}) failed: ${err.message}`);
  });
  worker.on("error", (err) => console.warn(`Dispatch worker error: ${err.code ?? err.message}`));
  scheduleSweep();
}

/** Stop taking new jobs and wait for the ones in progress. */
export async function stopDispatchWorker() {
  if (!worker) return;
  clearTimeout(scheduleTimer);
  scheduleTimer = null;
  const closing = worker;
  const conn = connection;
  worker = null;
  connection = null;
  await closing.close();
  conn.disconnect();
}
