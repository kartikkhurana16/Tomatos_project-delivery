import { ApiError } from "../utils/ApiError.js";
import * as orderModel from "../models/order.model.js";
import { answerQuestion } from "./ai.service.js";

/*
 * POST /api/support/ask: pick the customer's order in code, then let answerQuestion answer.
 * The AI never chooses the order and never sees other customers' orders.
 */

export const NO_ORDERS_ANSWER = "You don't have any orders yet.";
const MAX_NAME_LENGTH = 200;

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);

/**
 * The order to answer about:
 * - order_id given: unknown -> 404, another customer's -> 403.
 * - otherwise the latest active order (not DELIVERED / CANCELLED), else the latest order.
 * Returns { orderId, note } (note: the "latest order" sentence when there are several active
 * orders), or null when the customer has no orders.
 */
async function chooseOrder(customerId, orderId) {
  if (orderId) {
    const order = await orderModel.findOrderOwner(orderId);
    if (!order) throw ApiError.notFound("Order not found");
    if (order.customerId !== customerId) throw ApiError.forbidden("This order belongs to another customer");
    return { orderId: order.id, note: null };
  }

  const active = await orderModel.findLatestActiveOrdersForCustomer(customerId);
  if (active.length > 0) {
    const note =
      active.length > 1 ? `This is about your latest order from ${oneLine(active[0].restaurant.name)}.` : null;
    return { orderId: active[0].id, note };
  }
  const latest = await orderModel.findLatestOrderForCustomer(customerId);
  return latest ? { orderId: latest.id, note: null } : null;
}

/**
 * Answer a logged-in customer's question. Returns { answer, order_id, status, delay_reason }
 * (status and delay_reason from the database). No orders -> the fixed sentence and nulls,
 * without calling the AI. AI failures are handled inside answerQuestion (template answer).
 */
export async function askSupport(customerId, { question, order_id: orderId }) {
  const chosen = await chooseOrder(customerId, orderId);
  if (!chosen) return { answer: NO_ORDERS_ANSWER, order_id: null, status: null, delay_reason: null };

  const result = await answerQuestion(question, chosen.orderId);
  return chosen.note ? { ...result, answer: `${chosen.note} ${result.answer}` } : result;
}
