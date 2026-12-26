import { ApiError } from "../utils/ApiError.js";
import * as orderModel from "../models/order.model.js";
import * as deliveryBoyModel from "../models/delivery-boy.model.js";
import * as offerModel from "../models/delivery-offer.model.js";
import { enqueueDispatch } from "../queues/dispatch.queue.js";
import { publishOrderStatus } from "./tracking.service.js";

/*
 * A rider's answers to delivery offers: list, accept, reject.
 * Locks follow the dispatch order (order row, then rider row), so these transactions and the
 * dispatch ones can never deadlock. Expiry is always checked with database time (now()).
 */

const offerExpired = () => new ApiError(409, "OFFER_EXPIRED", "This offer has expired");

/** Unexpired PENDING offers for this rider: { offers: [{ offer_id, order_id }] }. */
export async function listOffers(riderId) {
  const rows = await offerModel.findLiveOffersForRider(riderId);
  return { offers: rows.map((row) => ({ offer_id: row.id, order_id: row.orderId })) };
}

/** Unknown offer -> 404; another rider's offer -> 403. Read without a lock (orderId never changes). */
async function findOwnOffer(riderId, offerId) {
  const offer = await offerModel.findOfferById(offerId);
  if (!offer) throw ApiError.notFound("Offer not found");
  if (offer.riderId.toLowerCase() !== riderId.toLowerCase()) {
    throw ApiError.forbidden("This offer belongs to another rider");
  }
  return offer;
}

/**
 * Accept: one transaction. Lock order -> lock rider -> re-read the offer under the locks ->
 * checks -> offer ACCEPTED + order.riderId together. Status stays READY.
 * Repeating a successful accept returns the order again (200).
 */
export async function acceptOffer(riderId, offerId) {
  const { orderId } = await findOwnOffer(riderId, offerId);

  const { order, assigned } = await orderModel.runInTransaction(async (tx) => {
    const order = await orderModel.findOrderByIdForUpdate(orderId, tx); // lock 1: order
    if (!order) throw ApiError.notFound("Order not found");
    await deliveryBoyModel.lockDeliveryBoyById(riderId, tx); // lock 2: rider

    const offer = await offerModel.findOfferById(offerId, tx);

    if (offer.status === "ACCEPTED") {
      if (order.riderId === riderId) return { order, assigned: false }; // repeat of a successful accept
      throw ApiError.conflict("This offer is no longer valid");
    }
    if (offer.status === "EXPIRED" || (offer.status === "PENDING" && !offer.isLive)) throw offerExpired();
    if (offer.status !== "PENDING") throw ApiError.conflict(`This offer was ${offer.status.toLowerCase()}`);

    if (order.status !== "READY" || order.riderId !== null) {
      throw ApiError.conflict("This order is no longer available");
    }
    const [load] = await deliveryBoyModel.findRiderLoads([riderId], tx);
    if (!load || load.activeOrders >= load.capacity) {
      throw ApiError.conflict("You already have as many orders as your capacity allows");
    }

    // Both rows are locked, so these cannot miss; the WHERE conditions are a second guard.
    const accepted = await offerModel.acceptOfferIfPending(offerId, tx);
    if (!accepted) throw offerExpired();
    const updated = await orderModel.assignRiderIfUnassigned(orderId, riderId, tx);
    if (!updated) throw ApiError.conflict("This order is no longer available");
    return { order: updated, assigned: true };
  });

  // After the commit, only when a rider was really assigned (not on a repeat): tell live
  // tracking streams. Not awaited and never throws.
  if (assigned) publishOrderStatus(order);
  return { order };
}

/**
 * Reject: lock the order, PENDING -> REJECTED. After the commit, queue a new dispatch job
 * (this rider is skipped for 2 minutes by dispatch). Repeating a reject returns 200 again.
 */
export async function rejectOffer(riderId, offerId) {
  const { orderId } = await findOwnOffer(riderId, offerId);

  const offer = await orderModel.runInTransaction(async (tx) => {
    await orderModel.findOrderByIdForUpdate(orderId, tx); // lock: order
    const rejected = await offerModel.rejectOfferIfPending(offerId, tx);
    if (rejected) return rejected;

    const current = await offerModel.findOfferById(offerId, tx);
    if (current.status === "REJECTED") return current; // repeat
    if (current.status === "EXPIRED") throw offerExpired();
    throw ApiError.conflict(`This offer was ${current.status.toLowerCase()}`);
  });

  try {
    await enqueueDispatch(orderId); // a new search from 5 km
  } catch (err) {
    console.error(`Could not queue dispatch for order ${orderId}: ${err.message}`);
  }
  return { offer_id: offer.id, order_id: offer.orderId, status: offer.status };
}
