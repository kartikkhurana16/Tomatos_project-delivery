import { ApiResponse } from "../utils/ApiResponse.js";
import * as orderService from "../services/order.service.js";

// Handlers for /api/orders.

export async function createOrder(req, res) {
  const { order, replayed } = await orderService.createOrder(
    req.user.id,
    req.validated.headers["idempotency-key"],
    req.validated.body,
  );
  if (replayed) res.set("Idempotent-Replayed", "true");
  new ApiResponse(replayed ? 200 : 201, { order }).send(res);
}

/** GET /:id — the order's customer, restaurant, assigned rider, or an admin. Otherwise 404. */
export async function getOrder(req, res) {
  const order = await orderService.getOrder(req.user, req.validated.params.id);
  new ApiResponse(200, { order }).send(res);
}

/** POST /:id/status — rules in order-status.rules.js. Wrong role/owner 403, invalid transition 409. */
export async function updateOrderStatus(req, res) {
  const order = await orderService.updateOrderStatus(
    req.user,
    req.validated.params.id,
    req.validated.body.status,
  );
  new ApiResponse(200, { order }).send(res);
}
