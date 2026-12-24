import { Queue } from "bullmq";
import { createQueueConnection } from "../config/queue.js";

/*
 * The dispatch queue (BullMQ keys bull:dispatch:*). One job = "find a rider for this order".
 * The worker that runs the jobs is src/jobs/dispatch.worker.js.
 *
 * jobId = dispatch-<orderId>: while a job for an order is waiting or running, adding another
 * one for the same order is ignored. Finished jobs are deleted, so a later add works again.
 * No retries and no expiry yet (attempts: 1).
 */

export const DISPATCH_QUEUE_NAME = "dispatch";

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

/**
 * Add a dispatch job for one order. Throws if Redis is unreachable.
 * afterOfferId (after a reject) gives the job its own id, so it is never swallowed by the
 * order's earlier job that may still be finishing.
 */
export async function enqueueDispatch(orderId, { afterOfferId } = {}) {
  const jobId = afterOfferId ? `dispatch-${orderId}-after-${afterOfferId}` : `dispatch-${orderId}`;
  await getQueue().add("dispatch-order", { orderId }, { jobId });
}

export async function closeDispatchQueue() {
  if (!queue) return;
  await queue.close();
  connection.disconnect();
  queue = null;
  connection = null;
}
