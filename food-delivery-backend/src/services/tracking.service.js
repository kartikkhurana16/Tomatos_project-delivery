import { ApiError } from "../utils/ApiError.js";
import * as orderModel from "../models/order.model.js";
import * as deliveryBoyModel from "../models/delivery-boy.model.js";
import { getRiderPositions } from "../stores/location.store.js";
import * as trackingStore from "../stores/tracking.store.js";
import { calculateEtaMinutes } from "../utils/eta.js";

/*
 * Live order tracking: status and location events. Knows nothing about req/res: the controller
 * turns events into Server-Sent Events.
 *
 * - publishOrderStatus(order) / publishRiderPing(riderId, ping): called after the change is
 *   saved; publish on the order's / rider's Redis channel. Never throw (a failure is logged)
 *   and are not awaited, so they cannot fail or slow a request.
 * - openOrderTracking(order, sink): one tracker per open stream. It listens to its order's
 *   channel and, while a rider is assigned and the order is READY or PICKED_UP, to that rider's
 *   channel. This server subscribes its ONE shared subscriber connection to a channel when the
 *   first listener arrives and unsubscribes when the last one leaves.
 * - No database connection is held while a stream is open: every read is a single query.
 */

const FINAL_STATUSES = new Set(["DELIVERED", "CANCELLED"]);
const LOCATION_STATUSES = new Set(["READY", "PICKED_UP"]); // statuses with location events

/** DELIVERED and CANCELLED: the stream sends this event and closes. */
export const isFinalStatus = (status) => FINAL_STATUSES.has(status);

/*
 * How far along a status event is. Statuses only move forward and a rider is assigned at most
 * once, so a stream sends a status event only if it is further along than the last one it sent.
 * That drops duplicates (the snapshot and a publish of the same change) and late arrivals.
 */
const STATUS_RANK = { PLACED: 0, ACCEPTED: 1, READY: 2, PICKED_UP: 4, DELIVERED: 5, CANCELLED: 6 };
const progress = (event) => STATUS_RANK[event.status] + (event.status === "READY" && event.rider ? 1 : 0);
const isNewer = (event, previous) => previous === null || progress(event) > progress(previous);

/** Only the order's own customer or an admin (the route allows only these two roles). */
export async function getTrackableOrder(user, orderId) {
  const order = await orderModel.findOrderById(orderId);
  // Another customer's order looks missing, like GET /api/orders/:id (ids cannot be probed).
  if (!order || (user.role === "CUSTOMER" && order.customerId !== user.id)) {
    throw ApiError.notFound("Order not found");
  }
  return order;
}

/** The order's restaurant and customer points, for calculateEtaMinutes. */
const routeOf = (order) => ({
  restaurant: { lat: order.pickupLat, lng: order.pickupLng },
  customer: { lat: order.deliveryLat, lng: order.deliveryLng },
});

/** The rider's last ping { lat, lng, time } if they are online, else null. Redis down -> 503. */
async function lastKnownPing(riderId) {
  const position = (await getRiderPositions([riderId])).get(riderId);
  if (!position?.online || !position.location) return null;
  return { ...position.location, time: position.lastSeenAt };
}

/** ETA from the rider's latest position. Redis trouble -> null (logged), never an error. */
async function etaMinutes(order) {
  try {
    const position = (await getRiderPositions([order.riderId])).get(order.riderId);
    return calculateEtaMinutes({ status: order.status, rider: position?.location ?? null, ...routeOf(order) });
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

// ---- Publishing (after the change is saved; never throws, not awaited) ----------------------

export function publishOrderStatus(order) {
  buildStatusEvent(order)
    .then((event) => trackingStore.publishOrderEvent(order.id, event))
    .catch((err) => console.error(`Could not publish tracking update for order ${order.id}: ${err.message}`));
}

/** ping = { lat, lng, time } (time = server clock, ms). No PostgreSQL. */
export function publishRiderPing(riderId, ping) {
  trackingStore
    .publishRiderLocation(riderId, ping)
    .catch((err) => console.error(`Could not publish location of rider ${riderId}: ${err.message}`));
}

// ---- Channels this server listens to ---------------------------------------------------------

const watches = new Map(); // "<kind>:<id>" -> { kind, id, listeners: Set<fn>, subscribed: Promise }

function notify(watch, payload) {
  for (const listener of [...watch.listeners]) {
    try {
      listener(payload);
    } catch (err) {
      console.error(`Tracking listener failed: ${err.message}`);
    }
  }
}

trackingStore.onTrackingMessage((kind, id, payload) => {
  const watch = watches.get(`${kind}:${id}`);
  if (watch) notify(watch, payload);
});

// Messages published while the subscriber was disconnected were missed: read each watched
// channel's current state once (one read per order / rider, not per stream, one after another).
trackingStore.onSubscriberReconnect(async () => {
  for (const [key, watch] of watches) {
    try {
      const payload = watch.kind === "order" ? await getCurrentStatusEvent(watch.id) : await lastKnownPing(watch.id);
      if (payload && watches.get(key) === watch) notify(watch, payload);
    } catch (err) {
      console.error(`Could not refresh tracking for ${key}: ${err.message}`);
    }
  }
});

/**
 * Listen to a channel (kind "order" or "rider"). Resolves once this server is subscribed
 * (Redis down -> 503), with a stop() function. stop() removes the listener and unsubscribes
 * when it was the last one; calling it twice is safe. Subscribe and unsubscribe go over the
 * same connection in order, so a stop() racing a new watch() of the same channel still ends
 * subscribed.
 */
async function watch(kind, id, listener) {
  const key = `${kind}:${id}`;
  let entry = watches.get(key);
  if (!entry) {
    entry = { kind, id, listeners: new Set(), subscribed: trackingStore.subscribeTo(kind, id) };
    watches.set(key, entry);
  }
  entry.listeners.add(listener);

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    entry.listeners.delete(listener);
    if (entry.listeners.size === 0 && watches.get(key) === entry) {
      watches.delete(key);
      trackingStore.unsubscribeFrom(kind, id).catch((err) => console.warn(`Could not unsubscribe from ${key}: ${err.message}`));
    }
  };

  try {
    await entry.subscribed;
  } catch (err) {
    stop();
    throw err;
  }
  return stop;
}

// ---- One tracker per open stream ---------------------------------------------------------------

/**
 * Track one order for one stream. `order` is the row from getTrackableOrder: its pickup and
 * delivery points are kept in memory for every ETA. `sink` = { status(event), location(event),
 * end() }; end() is called once, after DELIVERED / CANCELLED (or when the order is gone).
 *
 * 1. openOrderTracking() subscribes to the order's channel (Redis down -> 503), before the
 *    controller starts the stream. A finished order never changes: no subscription.
 * 2. tracker.start() (after the stream headers): sends what arrived meanwhile, then the
 *    current status (read after subscribing, so no change is missed).
 * 3. A status event with a rider while READY / PICKED_UP starts listening to that rider's
 *    channel, then sends the rider's last known location if they are online. This also covers a
 *    rider accepting while the stream is open.
 * tracker.stop(): the customer left. Stops listening; does not call sink.end().
 */
export async function openOrderTracking(order, sink) {
  const route = routeOf(order);
  let started = false;
  let closed = false;
  const early = []; // status events that arrive before start()
  let lastStatus = null; // last status event sent
  let rider = null; // { id, stop } of the rider channel being listened to
  let lastPing = null; // last ping sent as a location event ({ lat, lng, time })
  let stopOrder = null;

  const etaFrom = (status, point) => calculateEtaMinutes({ status, rider: point, ...route });

  function stop() {
    if (closed) return;
    closed = true;
    stopOrder?.();
    rider?.stop?.();
  }
  function finish() {
    if (closed) return;
    stop();
    sink.end();
  }

  function onPing(riderId, ping) {
    if (closed || !lastStatus || rider?.id !== riderId) return;
    if (!LOCATION_STATUSES.has(lastStatus.status) || lastStatus.rider?.id !== riderId) return;
    if (typeof ping?.lat !== "number" || typeof ping?.lng !== "number" || typeof ping?.time !== "number") return;
    if (lastPing && ping.time <= lastPing.time) return; // older than what was already sent
    lastPing = ping;
    sink.location({
      order_id: order.id,
      status: lastStatus.status,
      rider_id: riderId,
      lat: ping.lat,
      lng: ping.lng,
      eta_minutes: etaFrom(lastStatus.status, ping),
      updated_at: new Date(ping.time).toISOString(),
    });
  }

  async function listenToRider(riderId) {
    const current = { id: riderId, stop: null };
    rider = current;
    try {
      const stopRider = await watch("rider", riderId, (ping) => onPing(riderId, ping));
      if (closed || rider !== current) return stopRider();
      current.stop = stopRider;
      const last = await lastKnownPing(riderId); // after subscribing, so no ping is missed
      if (last) onPing(riderId, last);
    } catch (err) {
      // Status events keep working; location events for this stream are missing.
      console.error(`Could not follow rider ${riderId} for order ${order.id}: ${err.message}`);
    }
  }

  function onStatus(event) {
    if (closed) return;
    if (!started) {
      early.push(event);
      return;
    }
    if (!isNewer(event, lastStatus)) return;
    // The status changed: recalculate the ETA at once from the latest ping this stream has.
    if (lastPing && event.rider && event.rider.id === rider?.id) {
      event = { ...event, eta_minutes: etaFrom(event.status, lastPing) };
    }
    lastStatus = event;
    sink.status(event);
    if (isFinalStatus(event.status)) return finish();
    if (event.rider && LOCATION_STATUSES.has(event.status) && rider?.id !== event.rider.id) {
      void listenToRider(event.rider.id); // not awaited: ends in a location event, errors logged
    }
  }

  const finishedAlready = isFinalStatus(order.status);
  if (!finishedAlready) stopOrder = await watch("order", order.id, onStatus);

  return {
    stop,
    async start() {
      if (closed) return;
      started = true;
      for (const event of early.splice(0)) onStatus(event);
      const current = finishedAlready ? await buildStatusEvent(order) : await getCurrentStatusEvent(order.id);
      if (current) onStatus(current);
      else finish();
    },
  };
}
