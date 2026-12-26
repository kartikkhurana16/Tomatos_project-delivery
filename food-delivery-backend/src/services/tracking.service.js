import { ApiError } from "../utils/ApiError.js";
import * as orderModel from "../models/order.model.js";
import * as deliveryBoyModel from "../models/delivery-boy.model.js";
import { getRiderPositions, RIDER_ONLINE_WINDOW_MS } from "../stores/location.store.js";
import * as trackingStore from "../stores/tracking.store.js";
import { calculateEtaMinutes } from "../utils/eta.js";

/*
 * Live order tracking: status, location and rider_offline events. Knows nothing about req/res:
 * the controller turns events into Server-Sent Events.
 *
 * - publishOrderStatus(order) / publishRiderPing(riderId, ping): called after the change is
 *   saved; publish on the order's / rider's Redis channel. Never throw (a failure is logged)
 *   and are not awaited, so they cannot fail or slow a request.
 * - openOrderTracking(order, sink): one tracker per open stream. It listens to its order's
 *   channel and, while a rider is assigned and the order is READY or PICKED_UP, to that rider's
 *   channel. This server subscribes its ONE shared subscriber connection to a channel when the
 *   first listener arrives and unsubscribes when the last one leaves.
 * - No database connection is held while a stream is open: every read is a single query.
 * - An error inside one tracker is logged and ends that stream only.
 */

const FINAL_STATUSES = new Set(["DELIVERED", "CANCELLED"]);
const LOCATION_STATUSES = new Set(["READY", "PICKED_UP"]); // statuses with location events
const OFFLINE_CHECK_RETRY_MS = 5_000; // the offline check could not read Redis: try again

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

/**
 * The rider's state in Redis: { online, ping: { lat, lng, time } | null, lastSeenAt: ms | null }.
 * ping is set only when online. Redis down -> 503.
 */
async function riderState(riderId) {
  const position = (await getRiderPositions([riderId])).get(riderId);
  const online = Boolean(position?.online && position.location);
  return {
    online,
    ping: online ? { ...position.location, time: position.lastSeenAt } : null,
    lastSeenAt: position?.lastSeenAt ?? null,
  };
}

/** ETA from the rider's latest position; null if the rider is offline (an old position). */
async function etaMinutes(order) {
  try {
    const { ping } = await riderState(order.riderId);
    return calculateEtaMinutes({ status: order.status, rider: ping, ...routeOf(order) });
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

/*
 * After the subscriber reconnects it is subscribed to nothing (automatic resubscribe is off).
 * 1. Subscribe again, in one command, to exactly the channels that still have listeners (a
 *    channel whose unsubscribe failed during the outage is simply not resubscribed).
 * 2. Then read each watched channel's state once (per order / rider, not per stream): the
 *    current status, and the rider's latest ping if online. Offline riders are reported by
 *    each stream's own timer, which reads Redis itself.
 * If step 1 fails the connection is down again; the next "ready" starts over.
 */
trackingStore.onSubscriberReconnect(async () => {
  try {
    await trackingStore.resubscribe([...watches.values()].map(({ kind, id }) => ({ kind, id })));
  } catch (err) {
    console.error(`Could not resubscribe tracking channels: ${err.message}`);
    return;
  }
  for (const [key, watch] of watches) {
    try {
      const payload = watch.kind === "order" ? await getCurrentStatusEvent(watch.id) : (await riderState(watch.id)).ping;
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

// ---- Open trackers on this server -------------------------------------------------------------

const trackers = new Set(); // every started tracker: { finish(), hasOfflineTimer() }
let acceptingStreams = true;
const shuttingDown = () => ApiError.serviceUnavailable("Server is shutting down");

/** Shutdown: refuse new streams (503), then end every open one, so the server can close. */
export function closeAllTracking() {
  acceptingStreams = false;
  for (const tracker of [...trackers]) tracker.finish();
}

/** Counts for this server (logs / manual checks; no route). */
export function trackingStats() {
  let listeners = 0;
  for (const { listeners: set } of watches.values()) listeners += set.size;
  let offlineTimers = 0;
  for (const tracker of trackers) if (tracker.hasOfflineTimer()) offlineTimers += 1;
  return { streams: trackers.size, channels: watches.size, listeners, offlineTimers };
}

// ---- One tracker per open stream ---------------------------------------------------------------

/**
 * Track one order for one stream. `order` is the row from getTrackableOrder: its pickup and
 * delivery points are kept in memory for every ETA. `sink` = { status(event), location(event),
 * offline(event), end() }; end() is called once, when the tracker finishes the stream
 * (DELIVERED / CANCELLED, the order is gone, an error, or shutdown).
 *
 * 1. openOrderTracking() subscribes to the order's channel (Redis down / shutting down -> 503),
 *    before the controller starts the stream. A finished order never changes: no subscription.
 * 2. tracker.start() (after the stream headers): sends what arrived meanwhile, then the
 *    current status (read after subscribing, so no change is missed).
 * 3. A status event with a rider while READY / PICKED_UP starts listening to that rider's
 *    channel, then sends the rider's location if online, else rider_offline. This also covers
 *    a rider accepting while the stream is open.
 * 4. Rider offline: every ping restarts a timer for RIDER_ONLINE_WINDOW_MS after the ping. When
 *    it fires, Redis is checked (a ping may have been missed or sent to another server): online
 *    -> that location; offline -> rider_offline, once, until a new ping. While offline, status
 *    events carry eta_minutes null (no old ETA as if it were current).
 * tracker.stop(): the customer left. Stops listening and the timer; does not call sink.end().
 */
export async function openOrderTracking(order, sink) {
  if (!acceptingStreams) throw shuttingDown();

  const route = routeOf(order);
  let started = false;
  let closed = false;
  const early = []; // status events that arrive before start()
  let lastStatus = null; // last status event sent
  let rider = null; // { id, stop } of the rider channel being listened to
  let lastPing = null; // last ping sent as a location event ({ lat, lng, time })
  let riderOffline = false; // rider_offline sent, no ping since
  let offlineTimer = null;
  let stopOrder = null;

  const etaFrom = (status, point) => calculateEtaMinutes({ status, rider: point, ...route });
  const followsRider = (riderId) =>
    lastStatus !== null && LOCATION_STATUSES.has(lastStatus.status) && lastStatus.rider?.id === riderId && rider?.id === riderId;

  function clearOfflineTimer() {
    clearTimeout(offlineTimer);
    offlineTimer = null;
  }
  function stop() {
    if (closed) return;
    closed = true;
    clearOfflineTimer();
    trackers.delete(tracker);
    stopOrder?.();
    rider?.stop?.();
  }
  function finish() {
    if (closed) return;
    stop();
    sink.end();
  }
  /** Run a tracker step; an unexpected error ends this stream only (logged). */
  function safely(step) {
    return (...args) => {
      try {
        const result = step(...args);
        if (result instanceof Promise) result.catch(fail);
      } catch (err) {
        fail(err);
      }
    };
  }
  function fail(err) {
    console.error(`Tracking stream for order ${order.id} failed: ${err.message}`);
    finish();
  }

  function armOfflineTimer(seenAtMs) {
    clearOfflineTimer();
    const delay = Math.max(0, seenAtMs + RIDER_ONLINE_WINDOW_MS - Date.now());
    offlineTimer = setTimeout(safely(checkOffline), delay);
    offlineTimer.unref(); // never keeps the process alive
  }

  async function checkOffline() {
    offlineTimer = null;
    if (closed || !rider || !followsRider(rider.id)) return;
    const riderId = rider.id;
    let state;
    try {
      state = await riderState(riderId);
    } catch (err) {
      console.warn(`Offline check for rider ${riderId} failed: ${err.message}; retrying`);
      if (!closed) armOfflineTimer(Date.now() - RIDER_ONLINE_WINDOW_MS + OFFLINE_CHECK_RETRY_MS);
      return;
    }
    if (closed || !followsRider(riderId)) return;
    if (state.online) {
      onPing(riderId, state.ping); // a ping this stream missed
      if (!offlineTimer) armOfflineTimer(state.ping.time); // same ping already sent: keep checking
    } else {
      reportOffline(riderId, state.lastSeenAt);
    }
  }

  function reportOffline(riderId, lastSeenAt) {
    if (riderOffline || !followsRider(riderId)) return;
    riderOffline = true;
    clearOfflineTimer();
    sink.offline({
      order_id: order.id,
      rider_id: riderId,
      last_seen_at: lastSeenAt === null ? null : new Date(lastSeenAt).toISOString(),
    });
  }

  function onPing(riderId, ping) {
    if (closed || !followsRider(riderId)) return;
    if (typeof ping?.lat !== "number" || typeof ping?.lng !== "number" || typeof ping?.time !== "number") return;
    if (lastPing && ping.time <= lastPing.time) return; // older than what was already sent
    lastPing = ping;
    riderOffline = false; // online again: may be reported offline again later
    armOfflineTimer(ping.time);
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
    let state;
    try {
      const stopRider = await watch("rider", riderId, safely((ping) => onPing(riderId, ping)));
      if (closed || rider !== current) return stopRider();
      current.stop = stopRider;
      state = await riderState(riderId); // after subscribing, so no ping is missed
    } catch (err) {
      // Status events keep working; location / offline events for this stream are missing.
      console.error(`Could not follow rider ${riderId} for order ${order.id}: ${err.message}`);
      return;
    }
    if (state.online) onPing(riderId, state.ping);
    else reportOffline(riderId, state.lastSeenAt);
  }

  function onStatus(event) {
    if (closed) return;
    if (!started) {
      early.push(event);
      return;
    }
    if (!isNewer(event, lastStatus)) return;
    // The status changed: recalculate the ETA at once from this stream's latest ping, or none
    // at all while the rider is offline (the last position is old).
    if (event.rider && event.rider.id === rider?.id && (riderOffline || lastPing)) {
      event = { ...event, eta_minutes: riderOffline ? null : etaFrom(event.status, lastPing) };
    }
    lastStatus = event;
    sink.status(event);
    if (isFinalStatus(event.status)) return finish();
    if (event.rider && LOCATION_STATUSES.has(event.status) && rider?.id !== event.rider.id) {
      void listenToRider(event.rider.id); // not awaited; errors are logged inside
    }
  }

  const tracker = { finish, hasOfflineTimer: () => offlineTimer !== null };
  const finishedAlready = isFinalStatus(order.status);
  if (!finishedAlready) {
    stopOrder = await watch("order", order.id, safely(onStatus));
    if (!acceptingStreams) {
      stopOrder();
      throw shuttingDown();
    }
  }

  return {
    stop,
    async start() {
      if (closed) return;
      if (!acceptingStreams) return finish();
      started = true;
      trackers.add(tracker);
      for (const event of early.splice(0)) onStatus(event);
      const current = finishedAlready ? await buildStatusEvent(order) : await getCurrentStatusEvent(order.id);
      if (current) onStatus(current);
      else finish();
    },
  };
}
