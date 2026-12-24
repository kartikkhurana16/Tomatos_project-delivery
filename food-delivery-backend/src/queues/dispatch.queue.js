import { Queue } from "bullmq";
import { createQueueConnection } from "../config/queue.js";

/*
 * The dispatch queue (BullMQ keys bull:dispatch:*). The worker is src/jobs/dispatch.worker.js.
 * Three kinds of job:
 *
 * - dispatch-order  { orderId, step }  jobId dispatch-<orderId>
 *     Find a rider. ONE job id per order, so an order can never have two retry chains: while
 *     its job is waiting, delayed (retrying) or running, adding another one is ignored. The
 *     "no rider" retry re-delays this same job, so it keeps its id. A new job (after READY,
 *     a rejection, an expiry or the sweep) starts at step 0 = 5 km.
 * - expire-offer    { offerId }        jobId expire-<offerId>, delayed by the offer's TTL
 * - sweep-orders    (no data)          every SWEEP_INTERVAL_MS, by a BullMQ job scheduler, so
 *                                      only one sweep runs per interval even with several
 *                                      server instances
 *
 * Finished jobs are deleted. A job that throws is not retried by BullMQ (attempts 1): the
 * sweep re-queues any order left without a rider or an offer.
 */

export const DISPATCH_QUEUE_NAME = "dispatch";
export const JOB = Object.freeze({
  DISPATCH: "dispatch-order",
  EXPIRE_OFFER: "expire-offer",
  SWEEP: "sweep-orders",
});
const SWEEP_SCHEDULER_ID = "dispatch-sweep";
const SWEEP_INTERVAL_MS = 10_000;

let queue = null;
let connection = null; // ours: BullMQ does not close a connection it was given

function getQueue() {
  if (!queue) {
    connection = createQueueConnection();
    queue = new Queue(DISPATCH_QUEUE_NAME, {
      connection,
      defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: true },
    });
    // Without a listener, a Redis error would be an unhandled 'error' event.
    queue.on("error", (err) => console.warn(`Dispatch queue error: ${err.code ?? err.message}`));
  }
  return queue;
}

const dispatchJob = (orderId) => ({
  name: JOB.DISPATCH,
  data: { orderId, step: 0 },
  opts: { jobId: `dispatch-${orderId}` },
});

/** Queue a dispatch for one order (from 5 km). Ignored if the order already has one. */
export async function enqueueDispatch(orderId) {
  const { name, data, opts } = dispatchJob(orderId);
  await getQueue().add(name, data, opts);
}

/** Queue dispatches for many orders in one call; orders that already have one are skipped. */
export async function enqueueDispatchMany(orderIds) {
  if (orderIds.length === 0) return;
  await getQueue().addBulk(orderIds.map(dispatchJob));
}

/** Check this offer once its TTL has passed. Adding it twice is ignored (same job id). */
export async function enqueueOfferExpiry(offerId, delayMs) {
  await getQueue().add(JOB.EXPIRE_OFFER, { offerId }, { jobId: `expire-${offerId}`, delay: delayMs });
}

/** Create or update the 10-second sweep schedule (stored in Redis; safe to call again). */
export async function scheduleDispatchSweep() {
  await getQueue().upsertJobScheduler(
    SWEEP_SCHEDULER_ID,
    { every: SWEEP_INTERVAL_MS },
    { name: JOB.SWEEP, opts: { removeOnComplete: true, removeOnFail: true } },
  );
}

export async function closeDispatchQueue() {
  if (!queue) return;
  await queue.close();
  connection.disconnect();
  queue = null;
  connection = null;
}
