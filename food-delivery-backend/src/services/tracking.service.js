import { ApiError } from "../utils/ApiError.js";
import * as orderModel from "../models/order.model.js";
import * as deliveryBoyModel from "../models/delivery-boy.model.js";
import { getRiderPositions } from "../stores/location.store.js";
import * as trackingStore from "../stores/tracking.store.js";
import { calculateEtaMinutes } from "../utils/eta.js";

/*
 * Live order tracking (status events). Knows nothing about req/res: the controller turns events
 * into Server-Sent Events.
 *
 * - publishOrderStatus(order): called AFTER a commit; builds the event and publishes it on the
 *   order's Redis channel. Never throws (a failure is logged), so it cannot fail a request.
 * - watchOrder(orderId, listener): one listener per open stream. This server subscribes its ONE
 *   shared subscriber connection to an order's channel when the first listener arrives and
 *   unsubscribes when the last one leaves.
 * - No database connection is held while a stream is open: every read is a single query.
 */

const FINAL_STATUSES = new Set(["DELIVERED", "CANCELLED"]);

/** DELIVERED and CANCELLED: the stream sends this event and closes. */
export const isFinalStatus = (status) => FINAL_STATUSES.has(status);

/*
 * How far along an event is. Statuses only move forward and a rider is assigned at most once,
 * so a stream sends an event only if it is further along than the last one it sent. That drops
 * duplicates (the snapshot and a publish of the same change) and events that arrive late.
 */
const STATUS_RANK = { PLACED: 0, ACCEPTED: 1, READY: 2, PICKED_UP: 4, DELIVERED: 5, CANCELLED: 6 };
const progress = (event) => STATUS_RANK[event.status] + (event.status === "READY" && event.rider ? 1 : 0);

/** True if `event` should be sent after `previous` (null = nothing sent yet). */
export function isNewer(event, previous) {
  return previous === null || progress(event) > progress(previous);
}

/** Only the order's own customer or an admin (the route allows only these two roles). */
export async function getTrackableOrder(user, orderId) {
  const order = await orderModel.findOrderById(orderId);
  // Another customer's order looks missing, like GET /api/orders/:id (ids cannot be probed).
  if (!order || (user.role === "CUSTOMER" && order.customerId !== user.id)) {
    throw ApiError.notFound("Order not found");
  }
  return order;
}

/** ETA from the rider's latest position. Redis trouble -> null (logged), never an error. */
async function etaMinutes(order) {
  try {
    const positions = await getRiderPositions([order.riderId]);
    return calculateEtaMinutes({
      status: order.status,
      rider: positions.get(order.riderId)?.location ?? null,
      restaurant: { lat: order.pickupLat, lng: order.pickupLng },
      customer: { lat: order.deliveryLat, lng: order.deliveryLng },
    });
  } catch (err) {
    console.warn(`Tracking ETA unavailable for order ${order.id}: ${err.message}`);
    return null;
  }
}

async function riderSummary(riderId) {
  const rider = await deliveryBoyModel.findDeliveryBoyById(riderId);
  return rider ? { id: rider.id, name: rider.name, vehicle_number: rider.vehicleNumber ?? null } : null;
}

/** { order_id, status, rider: {id, name, vehicle_number} | null, eta_minutes, updated_at } */
export async function buildStatusEvent(order) {
  const [rider, eta] = order.riderId
    ? await Promise.all([riderSummary(order.riderId), etaMinutes(order)])
    : [null, null];
  return {
    order_id: order.id,
    status: order.status,
    rider,
    eta_minutes: rider ? eta : null,
    updated_at: order.updatedAt.toISOString(),
  };
}

/** The order's current status event, read now. null if the order does not exist. */
export async function getCurrentStatusEvent(orderId) {
  const order = await orderModel.findOrderById(orderId);
  return order ? buildStatusEvent(order) : null;
}

/**
 * Publish the order's status after a commit. Never throws and is not awaited by callers, so
 * neither a Redis failure nor its latency reaches the request.
 */
export function publishOrderStatus(order) {
  buildStatusEvent(order)
    .then((event) => trackingStore.publishOrderEvent(order.id, event))
    .catch((err) => console.error(`Could not publish tracking update for order ${order.id}: ${err.message}`));
}

// ---- Listeners on this server ---------------------------------------------------------------

const watches = new Map(); // orderId -> { listeners: Set<fn>, subscribed: Promise }

function notify(watch, event) {
  for (const listener of [...watch.listeners]) {
    try {
      listener(event);
    } catch (err) {
      console.error(`Tracking listener failed: ${err.message}`);
    }
  }
}

trackingStore.onOrderEvent((orderId, event) => {
  const watch = watches.get(orderId);
  if (watch) notify(watch, event);
});

// Events published while the subscriber was disconnected were missed: read each watched order
// once (one query per order, not per stream, one after another) and send its current status.
trackingStore.onSubscriberReconnect(async () => {
  for (const [orderId, watch] of watches) {
    try {
      const event = await getCurrentStatusEvent(orderId);
      if (event && watches.get(orderId) === watch) notify(watch, event);
    } catch (err) {
      console.error(`Could not refresh tracking for order ${orderId}: ${err.message}`);
    }
  }
});

/**
 * Start listening to an order. Resolves once this server is subscribed to the order's channel
 * (Redis down -> 503), with a stop() function. stop() removes the listener and unsubscribes
 * when it was the last one; calling it twice is safe.
 * Subscribe and unsubscribe go over the same connection in order, so a stop() racing a new
 * watchOrder() for the same order still ends subscribed.
 */
export async function watchOrder(orderId, listener) {
  let watch = watches.get(orderId);
  if (!watch) {
    watch = { listeners: new Set(), subscribed: trackingStore.subscribeToOrder(orderId) };
    watches.set(orderId, watch);
  }
  watch.listeners.add(listener);

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    watch.listeners.delete(listener);
    if (watch.listeners.size === 0 && watches.get(orderId) === watch) {
      watches.delete(orderId);
      trackingStore
        .unsubscribeFromOrder(orderId)
        .catch((err) => console.warn(`Could not unsubscribe from order ${orderId}: ${err.message}`));
    }
  };

  try {
    await watch.subscribed;
  } catch (err) {
    stop();
    throw err;
  }
  return stop;
}
