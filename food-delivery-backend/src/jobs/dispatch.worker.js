import { Worker } from "bullmq";
import { createWorkerConnection } from "../config/queue.js";
import { DISPATCH_QUEUE_NAME } from "../queues/dispatch.queue.js";
import { createOfferForOrder } from "../services/dispatch.service.js";

/*
 * Runs dispatch jobs in this same Node process, never inside an HTTP request.
 * Started once by server.js; closed on shutdown (waits for jobs in progress).
 *
 * drainDelay 30: an idle worker re-issues its blocking wait every 30 s instead of every 5 s
 * (Upstash bills every command). A new job still wakes the worker at once.
 */

const DISPATCH_RADIUS_KM = 5;

let worker = null;
let connection = null; // ours: BullMQ does not close a connection it was given

async function processJob(job) {
  const { orderId } = job.data;
  const { result, offer } = await createOfferForOrder(orderId, DISPATCH_RADIUS_KM);
  console.log(
    `Dispatch ${orderId}: ${result}${offer ? ` (rider ${offer.riderId}, offer ${offer.id})` : ""}`,
  );
  return { result, offerId: offer?.id ?? null };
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
    console.error(`Dispatch ${job?.data?.orderId ?? "?"} failed: ${err.message}`);
  });
  worker.on("error", (err) => console.warn(`Dispatch worker error: ${err.code ?? err.message}`));
}

/** Stop taking new jobs and wait for the ones in progress. */
export async function stopDispatchWorker() {
  if (!worker) return;
  const closing = worker;
  const conn = connection;
  worker = null;
  connection = null;
  await closing.close();
  conn.disconnect();
}
