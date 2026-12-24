import { ApiError } from "../utils/ApiError.js";
import * as orderModel from "../models/order.model.js";
import * as deliveryBoyModel from "../models/delivery-boy.model.js";
import * as offerModel from "../models/delivery-offer.model.js";
import { findNearestRiders } from "../stores/location.store.js";
import { enqueueDispatch, enqueueDispatchMany, enqueueOfferExpiry } from "../queues/dispatch.queue.js";

/*
 * Dispatch: offer a READY order to one nearby rider.
 * Reads Redis (online riders near the pickup) BEFORE the transaction; the transaction itself
 * only touches PostgreSQL and is kept short. Calling it again is harmless: an order with a live
 * PENDING offer, a rider, or a status other than READY gets no new offer.
 */

export const OFFER_TTL_SECONDS = 30;
export const DECLINE_COOLDOWN_MINUTES = 2; // riders who rejected/missed this order are skipped
export const DEFAULT_DISPATCH_RADIUS_KM = 5;

// No rider found: retry every 3 s, first at 5 km, then 8 km, then 12 km forever (until the order
// is assigned or cancelled). Step = how many searches this retry chain has already made.
export const NO_RIDER_RETRY_DELAY_MS = 3_000;
const RADIUS_BY_STEP_KM = [5, 8, 12];
export const radiusForStep = (step) => RADIUS_BY_STEP_KM[Math.min(step, RADIUS_BY_STEP_KM.length - 1)];

const SWEEP_BATCH = 500; // most orders re-queued per sweep

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Outcomes. Only OFFERED creates an offer. */
export const DISPATCH_RESULT = Object.freeze({
  OFFERED: "OFFERED",
  ORDER_NOT_READY: "ORDER_NOT_READY", // not READY, or a rider is already assigned
  OFFER_PENDING: "OFFER_PENDING", // a live PENDING offer already exists (repeat call)
  NO_RIDER_AVAILABLE: "NO_RIDER_AVAILABLE",
});

const hasRoom = (load) => load.isActive && load.activeOrders + load.pendingOffers < load.capacity;

/** Is the order offerable right now? (READY, no rider). */
const isOfferable = (order) => order.status === "READY" && order.riderId === null;

/**
 * One short transaction for one candidate rider:
 * lock order -> lock rider -> expire overdue offers -> check order -> recheck rider -> insert.
 * Returns { result, offer? }. RIDER_UNAVAILABLE means "try the next candidate".
 */
function tryOfferToRider(orderId, riderId) {
  return orderModel.runInTransaction(async (tx) => {
    const order = await orderModel.findOrderByIdForUpdate(orderId, tx); // lock 1: order
    if (!order) throw ApiError.notFound("Order not found");

    const riderExists = await deliveryBoyModel.lockDeliveryBoyById(riderId, tx); // lock 2: rider

    await offerModel.expireOverdueOffersForOrder(orderId, tx);

    if (!isOfferable(order)) return { result: DISPATCH_RESULT.ORDER_NOT_READY };
    const pending = await offerModel.findPendingOfferForOrder(orderId, tx);
    if (pending) return { result: DISPATCH_RESULT.OFFER_PENDING, offer: pending };

    const [load] = riderExists ? await deliveryBoyModel.findRiderLoads([riderId], tx) : [];
    if (!load || !hasRoom(load)) return { result: "RIDER_UNAVAILABLE" };

    const offer = await offerModel.createOffer({ orderId, riderId, ttlSeconds: OFFER_TTL_SECONDS }, tx);
    return { result: DISPATCH_RESULT.OFFERED, offer };
  });
}

/**
 * Offer a READY order to the nearest suitable rider within `radiusKm` of its pickup point.
 * Candidates (nearest first): online (Redis), not rejected/missed this order in the last
 * 2 minutes, active, and not full (activeOrders + pendingOffers < capacity).
 * Returns { result, offer } — offer is null unless an offer exists for the order.
 */
export async function createOfferForOrder(orderId, radiusKm = DEFAULT_DISPATCH_RADIUS_KM) {
  // 1. Quick read, no lock: pickup point, and skip the Redis work if the order is not offerable.
  const order = await orderModel.findOrderById(orderId);
  if (!order) throw ApiError.notFound("Order not found");
  if (!isOfferable(order)) return { result: DISPATCH_RESULT.ORDER_NOT_READY, offer: null };
  const live = await offerModel.findPendingOfferForOrder(orderId);
  if (live) return { result: DISPATCH_RESULT.OFFER_PENDING, offer: live };

  // 2. Candidates, nearest first. Redis is read here, outside any transaction.
  const declined = await offerModel.findRecentlyDeclinedRiderIds(orderId, DECLINE_COOLDOWN_MINUTES);
  const nearby = await findNearestRiders({
    lat: order.pickupLat,
    lng: order.pickupLng,
    radiusKm,
    excludeIds: declined,
  });
  const nearbyIds = nearby.map((r) => r.riderId).filter((id) => UUID.test(id));

  // 3. Drop inactive and full riders (one query for all), keeping nearest-first order.
  const loads = new Map(
    (await deliveryBoyModel.findRiderLoads(nearbyIds)).map((load) => [load.id, load]),
  );
  const candidates = nearbyIds.filter((id) => loads.has(id) && hasRoom(loads.get(id)));

  // 4. Try candidates in order; each attempt is its own short transaction.
  for (const riderId of candidates) {
    let attempt;
    try {
      attempt = await tryOfferToRider(orderId, riderId);
    } catch (err) {
      // A concurrent call inserted the order's PENDING offer first (partial unique index).
      if (!offerModel.isUniqueViolation(err)) throw err;
      return { result: DISPATCH_RESULT.OFFER_PENDING, offer: await offerModel.findPendingOfferForOrder(orderId) };
    }
    if (attempt.result === DISPATCH_RESULT.OFFERED) {
      await scheduleExpiry(attempt.offer); // after the commit
      return { result: attempt.result, offer: attempt.offer };
    }
    if (attempt.result !== "RIDER_UNAVAILABLE") {
      return { result: attempt.result, offer: attempt.offer ?? null };
    }
    // Rider became full or inactive since step 3: try the next one.
  }
  return { result: DISPATCH_RESULT.NO_RIDER_AVAILABLE, offer: null };
}

/**
 * Queue the offer's expiry check, OFFER_TTL_SECONDS after the commit. If Redis fails here the
 * offer still exists; once it is overdue the sweep re-queues the order and dispatch expires it.
 */
async function scheduleExpiry(offer) {
  try {
    await enqueueOfferExpiry(offer.id, OFFER_TTL_SECONDS * 1000);
  } catch (err) {
    console.error(`Could not queue expiry for offer ${offer.id}: ${err.message}`);
  }
}

/**
 * Expiry job: lock the order; if it is not READY (e.g. cancelled), do nothing. Otherwise set
 * the offer EXPIRED only if it is still PENDING (and its
 * expiresAt has passed, by database time). If it was expired here, queue a new dispatch from
 * 5 km after the commit. Running it twice is harmless: the second run changes nothing.
 * Returns { expired }.
 */
export async function expireOffer(offerId) {
  const offer = await offerModel.findOfferById(offerId);
  if (!offer) return { expired: false };

  const expired = await orderModel.runInTransaction(async (tx) => {
    const order = await orderModel.findOrderByIdForUpdate(offer.orderId, tx); // lock: order
    // Cancelled (or otherwise no longer READY) order: do nothing, queue nothing.
    if (!order || order.status !== "READY") return null;
    return offerModel.expireOfferIfPending(offerId, tx);
  });
  if (expired) await enqueueDispatch(offer.orderId);
  return { expired: Boolean(expired) };
}

/**
 * Sweep job: re-queue READY orders with no rider and no unexpired PENDING offer. Orders that
 * already have a dispatch job (e.g. a retry chain) keep it: the add is ignored (same job id).
 * Returns the number of orders found.
 */
export async function requeueStuckOrders() {
  const orderIds = await orderModel.findOrderIdsNeedingDispatch(SWEEP_BATCH);
  await enqueueDispatchMany(orderIds);
  return orderIds.length;
}
