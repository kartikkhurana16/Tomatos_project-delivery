import { ApiResponse } from "../utils/ApiResponse.js";
import * as orderService from "../services/order.service.js";
import * as trackingService from "../services/tracking.service.js";

// Handlers for /api/orders.

export async function createOrder(req, res) {
  const { order, replayed } = await orderService.createOrder(
    req.user.id,
    req.validated.headers["idempotency-key"],
    req.validated.body,
  );
  if (replayed) res.set("Idempotent-Replayed", "true");
  new ApiResponse(replayed ? 200 : 201, order).send(res);
}

/** GET /:id — the order's customer, restaurant, assigned rider, or an admin. Otherwise 404. */
export async function getOrder(req, res) {
  const order = await orderService.getOrder(req.user, req.validated.params.id);
  new ApiResponse(200, order).send(res);
}

/** POST /:id/status — rules in order-status.rules.js. Wrong role/owner 403, invalid transition 409. */
export async function updateOrderStatus(req, res) {
  const order = await orderService.updateOrderStatus(
    req.user,
    req.validated.params.id,
    req.validated.body.status,
  );
  new ApiResponse(200, order).send(res);
}

// ---- Live tracking (Server-Sent Events) -----------------------------------------------------

const HEARTBEAT_MS = 15_000;
const RETRY_MS = 3_000;
const openStreams = new Set(); // close() of every open tracking stream on this server

/** Shutdown: end every open tracking stream, so the HTTP server can close. */
export function closeTrackingStreams() {
  for (const close of [...openStreams]) close();
}

/**
 * GET /:id/track — the order's customer or an admin. 401/403/404 (and 503 if Redis is down)
 * are normal JSON errors, sent before the stream starts. Then: headers + "retry" -> the
 * current status -> status events (and location events while READY / PICKED_UP with a rider).
 * DELIVERED / CANCELLED: that event, then the stream closes (also when already finished).
 * What to send when is decided in tracking.service.js; this handler only writes the stream.
 */
export async function trackOrder(req, res) {
  const order = await trackingService.getTrackableOrder(req.user, req.validated.params.id);

  let started = false;
  let ended = false;
  let heartbeat = null;
  let tracker = null;

  const end = () => {
    if (ended) return;
    ended = true;
    clearInterval(heartbeat);
    tracker?.stop();
    openStreams.delete(end);
    if (started && !res.writableEnded) res.end();
  };
  res.on("close", end); // the customer went away (or the stream ended)

  const write = (name) => (event) => {
    if (!ended) res.write(`event: ${name}\ndata: ${JSON.stringify(event)}\n\n`);
  };

  // 1. Subscribe before the stream starts: Redis down -> 503 JSON.
  tracker = await trackingService.openOrderTracking(order, { status: write("status"), location: write("location"), end });
  if (ended) return tracker.stop(); // the customer left while we were subscribing

  // 2. Start the stream.
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write(`retry: ${RETRY_MS}\n\n`);
  started = true;
  openStreams.add(end);
  heartbeat = setInterval(() => res.write(": keep-alive\n\n"), HEARTBEAT_MS);

  // 3. The current status, then live events.
  try {
    await tracker.start();
  } catch (err) {
    // Headers are already sent: no JSON error now. End the stream; EventSource reconnects.
    console.error(`Tracking stream for order ${order.id} failed: ${err.message}`);
    end();
  }
}
