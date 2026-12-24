import { ApiError } from "../utils/ApiError.js";
import * as orderModel from "../models/order.model.js";
import * as deliveryBoyModel from "../models/delivery-boy.model.js";
import * as offerModel from "../models/delivery-offer.model.js";
import { findNearestRiders } from "../stores/location.store.js";

/*
 * Dispatch: offer a READY order to one nearby rider.
 * Reads Redis (online riders near the pickup) BEFORE the transaction; the transaction itself
 * only touches PostgreSQL and is kept short. Calling it again is harmless: an order with a live
 * PENDING offer, a rider, or a status other than READY gets no new offer.
 */

export const OFFER_TTL_SECONDS = 30;
export const DECLINE_COOLDOWN_MINUTES = 2; // riders who rejected/missed this order are skipped
export const DEFAULT_DISPATCH_RADIUS_KM = 5;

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
    if (attempt.result !== "RIDER_UNAVAILABLE") {
      return { result: attempt.result, offer: attempt.offer ?? null };
    }
    // Rider became full or inactive since step 3: try the next one.
  }
  return { result: DISPATCH_RESULT.NO_RIDER_AVAILABLE, offer: null };
}
