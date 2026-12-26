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
 * are normal JSON errors, sent before the stream starts. Then:
 * subscribe -> headers + "retry" -> the current status -> one event per change.
 * DELIVERED / CANCELLED: that event, then the stream closes (also when already finished).
 */
export async function trackOrder(req, res) {
  const order = await trackingService.getTrackableOrder(req.user, req.validated.params.id);
  const finishedAlready = trackingService.isFinalStatus(order.status);

  let started = false;
  let closed = false;
  let lastSent = null;
  let stopWatching = null;
  let heartbeat = null;
  const early = []; // events that arrive between subscribing and the headers being sent

  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    stopWatching?.();
    openStreams.delete(close);
    if (started && !res.writableEnded) res.end();
  };
  res.on("close", close); // the customer went away (or the stream ended)

  const send = (event) => {
    if (closed) return;
    if (!started) {
      early.push(event);
      return;
    }
    if (!trackingService.isNewer(event, lastSent)) return;
    lastSent = event;
    res.write(`event: status\ndata: ${JSON.stringify(event)}\n\n`);
    if (trackingService.isFinalStatus(event.status)) close();
  };

  // 1. Subscribe BEFORE reading the current status, so a change in between is not missed.
  //    A finished order never changes again: no subscription.
  if (!finishedAlready) {
    stopWatching = await trackingService.watchOrder(order.id, send); // Redis down -> 503 JSON
    if (closed) return stopWatching(); // the customer left while we were subscribing
  }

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
  openStreams.add(close);
  heartbeat = setInterval(() => res.write(": keep-alive\n\n"), HEARTBEAT_MS);
  for (const event of early.splice(0)) send(event);

  // 3. The current status, read after subscribing (a finished order: the row already read).
  try {
    const current = finishedAlready
      ? await trackingService.buildStatusEvent(order)
      : await trackingService.getCurrentStatusEvent(order.id);
    if (current) send(current);
    else close();
  } catch (err) {
    // Headers are already sent: no JSON error now. End the stream; EventSource reconnects.
    console.error(`Tracking stream for order ${order.id} failed: ${err.message}`);
    close();
  }
}
