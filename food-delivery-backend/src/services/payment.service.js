import { ApiError } from "../utils/ApiError.js";
import * as orderModel from "../models/order.model.js";
import * as paymentEventModel from "../models/payment-event.model.js";

/*
 * Payments. There is no real payment or refund provider: a payment arrives as a signed
 * webhook (POST /api/payments/webhook), and refunds are mock records in payment_events.
 */

export const PAYMENT_SUCCEEDED = "payment.succeeded";
export const REFUND = "refund";

/** One refund per order: its event id is derived from the order id, so a second insert fails. */
const refundEventId = (orderId) => `refund:${orderId}`;

/**
 * Record a mock full refund for `order`. Call it inside the transaction that holds the
 * order row lock and that also sets paymentStatus to REFUNDED.
 */
export function createMockRefund(order, db) {
  return paymentEventModel.createPaymentEvent(
    { id: refundEventId(order.id), orderId: order.id, type: REFUND, amount: order.total },
    db,
  );
}

/**
 * A payment succeeded for an order. In one transaction with the order row locked:
 * - event id already recorded for this order -> nothing changes (webhook retry), duplicate: true
 * - amount is not the order total              -> 409
 * - order is not PENDING (already paid/refunded) -> 409
 * - order is CANCELLED -> store the payment, refund it in full, paymentStatus REFUNDED
 * - otherwise          -> store the payment, paymentStatus PAID (the status stays PLACED)
 * Returns { order, duplicate }.
 */
export async function handlePaymentSucceeded({ id: eventId, orderId, amount }) {
  try {
    return await orderModel.runInTransaction(async (tx) => {
      const order = await orderModel.findOrderByIdForUpdate(orderId, tx);
      if (!order) throw ApiError.notFound("Order not found");

      const existing = await paymentEventModel.findPaymentEventById(eventId, tx);
      if (existing) {
        if (existing.orderId !== orderId) {
          throw ApiError.conflict("This event id was already used for another order");
        }
        return { order, duplicate: true };
      }

      if (amount !== order.total) {
        throw ApiError.conflict(`Payment amount ${amount} does not match the order total ${order.total}`);
      }
      if (order.paymentStatus !== "PENDING") {
        throw ApiError.conflict(`Order payment is already ${order.paymentStatus}`);
      }

      await paymentEventModel.createPaymentEvent(
        { id: eventId, orderId, type: PAYMENT_SUCCEEDED, amount },
        tx,
      );

      const cancelled = order.status === "CANCELLED";
      if (cancelled) await createMockRefund(order, tx);

      const updated = await orderModel.updateOrderIfUnchanged(
        { id: orderId, status: order.status, paymentStatus: "PENDING" },
        { paymentStatus: cancelled ? "REFUNDED" : "PAID" },
        tx,
      );
      if (!updated) throw ApiError.conflict("Order changed while processing the payment, retry");
      return { order: updated, duplicate: false };
    });
  } catch (err) {
    // Same event id inserted at the same moment for a different order.
    if (paymentEventModel.isUniqueViolation(err)) {
      throw ApiError.conflict("This event id was already used");
    }
    throw err;
  }
}
