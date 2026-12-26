import { createHash } from "node:crypto";
import { ApiError } from "../utils/ApiError.js";
import * as orderModel from "../models/order.model.js";
import * as restaurantModel from "../models/restaurant.model.js";
import * as offerModel from "../models/delivery-offer.model.js";
import { assertTransitionAllowed, STATUS_TIMESTAMPS } from "./order-status.rules.js";
import { createMockRefund } from "./payment.service.js";
import { enqueueDispatch } from "../queues/dispatch.queue.js";
import { publishOrderStatus } from "./tracking.service.js";

// Postgres INTEGER limit is ~₹2.1 crore; orders are capped well below it.
const MAX_ORDER_TOTAL = 100000000; // paise = ₹10,00,000
const KEY_REUSED = "This Idempotency-Key was already used with a different request body";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

/**
 * Hash of the validated body. Built from a fixed key order, so the same order always
 * gives the same hash, whatever order the client sent the JSON keys in.
 */
function hashOrderRequest({ restaurantId, items, deliveryAddress, deliveryLat, deliveryLng }) {
  const canonical = {
    restaurantId,
    items: items.map(({ name, quantity, unitPrice }) => ({ name, quantity, unitPrice })),
    deliveryAddress,
    deliveryLat,
    deliveryLng,
  };
  return sha256(JSON.stringify(canonical));
}

/** Same hash -> the original order (replay). Different hash -> 409. */
function resolveExisting(existing, requestHash) {
  if (existing.requestHash !== requestHash) throw ApiError.conflict(KEY_REUSED);
  // eslint-disable-next-line no-unused-vars
  const { requestHash: _hash, ...order } = existing;
  return { order, replayed: true };
}

/**
 * Create an order for a customer, at most once per (customerId, idempotencyKey).
 * The total is always computed here from quantity × unitPrice; a client total is never read.
 * Returns { order, replayed }.
 */
export async function createOrder(customerId, idempotencyKey, body) {
  const requestHash = hashOrderRequest(body);

  // 1. Retry of an earlier request? Checked first, so a retry still works even if the
  //    restaurant has since been deactivated.
  const existing = await orderModel.findOrderByCustomerAndKey(customerId, idempotencyKey);
  if (existing) return resolveExisting(existing, requestHash);

  // 2. Pickup details always come from the restaurant's own record.
  const restaurant = await restaurantModel.findRestaurantById(body.restaurantId);
  if (!restaurant) throw ApiError.notFound("Restaurant not found");
  if (!restaurant.isActive) throw ApiError.conflict("Restaurant is not accepting orders");

  // 3. Server-side total.
  const items = body.items.map(({ name, quantity, unitPrice }) => ({
    name,
    quantity,
    unitPrice,
    lineTotal: quantity * unitPrice,
  }));
  const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
  if (total > MAX_ORDER_TOTAL) {
    throw ApiError.badRequest(`Order total must be at most ${MAX_ORDER_TOTAL} paise`);
  }

  // 4. Insert. If a simultaneous request with the same key won the race, the unique index
  //    rejects this insert; read the winner and treat it like step 1.
  try {
    const order = await orderModel.createOrder({
      customerId,
      restaurantId: restaurant.id,
      items,
      total,
      pickupAddress: restaurant.address,
      pickupLat: restaurant.lat,
      pickupLng: restaurant.lng,
      deliveryAddress: body.deliveryAddress,
      deliveryLat: body.deliveryLat,
      deliveryLng: body.deliveryLng,
      idempotencyKey,
      requestHash,
    });
    return { order, replayed: false };
  } catch (err) {
    if (!orderModel.isUniqueViolation(err)) throw err;
    const winner = await orderModel.findOrderByCustomerAndKey(customerId, idempotencyKey);
    if (!winner) throw err;
    return resolveExisting(winner, requestHash);
  }
}

/** Who may see an order: its customer, its restaurant, its assigned rider, or any admin. */
function canView(user, order) {
  switch (user.role) {
    case "ADMIN":
      return true;
    case "CUSTOMER":
      return order.customerId === user.id;
    case "RESTAURANT":
      return order.restaurantId === user.id;
    case "RIDER":
      return order.riderId !== null && order.riderId === user.id;
    default:
      return false;
  }
}

/** 404 both when the order does not exist and when the user may not see it (no existence leak). */
export async function getOrder(user, orderId) {
  const order = await orderModel.findOrderById(orderId);
  if (!order || !canView(user, order)) throw ApiError.notFound("Order not found");
  return order;
}

export async function listRestaurantOrders(restaurantId, { status, page, limit }) {
  const { orders, total } = await orderModel.listOrdersByRestaurant({
    restaurantId,
    status,
    skip: (page - 1) * limit,
    take: limit,
  });
  return {
    orders,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

/**
 * Change an order's status. One transaction:
 * 1. lock the order row (SELECT ... FOR UPDATE) -> missing order 404
 * 2. check the rules in order-status.rules.js on the locked row -> 403 / 409
 * 3. UPDATE ... WHERE id AND status = <current> AND paymentStatus = <current>, setting the
 *    status and its timestamp
 * 4. cancelling a PAID order: also one mock full refund and paymentStatus REFUNDED
 *    (a PENDING order is cancelled with no refund: nothing was paid)
 * If anything fails, nothing is saved.
 */
export async function updateOrderStatus(user, orderId, newStatus) {
  const updated = await changeStatusInTransaction(user, orderId, newStatus);

  // After the commit: tell live tracking streams. Not awaited and never throws, so a Redis
  // failure is logged and the status change still succeeds.
  publishOrderStatus(updated);

  // After the commit (never inside the transaction): a READY order gets a dispatch job.
  // The status change is already saved, so a queue failure is logged, not returned as an error.
  if (updated.status === "READY") {
    try {
      await enqueueDispatch(updated.id);
    } catch (err) {
      console.error(`Could not queue dispatch for order ${updated.id}: ${err.message}`);
    }
  }
  return updated;
}

function changeStatusInTransaction(user, orderId, newStatus) {
  return orderModel.runInTransaction(async (tx) => {
    const order = await orderModel.findOrderByIdForUpdate(orderId, tx);
    if (!order) throw ApiError.notFound("Order not found");

    assertTransitionAllowed(user, order, newStatus);

    const data = { status: newStatus, [STATUS_TIMESTAMPS[newStatus]]: new Date() };
    // Cancelling: the order's PENDING delivery offer is cancelled in this same transaction,
    // under the order lock taken above, so no rider can accept it afterwards.
    if (newStatus === "CANCELLED") {
      await offerModel.cancelPendingOffersForOrder(orderId, tx);
    }

    const refund = newStatus === "CANCELLED" && order.paymentStatus === "PAID";
    if (refund) {
      await createMockRefund(order, tx);
      data.paymentStatus = "REFUNDED";
    }

    const updated = await orderModel.updateOrderIfUnchanged(
      { id: orderId, status: order.status, paymentStatus: order.paymentStatus },
      data,
      tx,
    );
    if (!updated) throw ApiError.conflict("Order status changed, please retry");
    return updated;
  });
}
