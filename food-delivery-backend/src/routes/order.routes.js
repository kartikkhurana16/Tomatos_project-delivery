import { Router } from "express";
import { authenticate, requireRole } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import * as orderController from "../controllers/order.controller.js";
import * as orderSchemas from "../validators/order.validator.js";

// Mounted at /api/orders.
const router = Router();

router.post(
  "/",
  authenticate,
  requireRole("CUSTOMER"),
  validate({ headers: orderSchemas.idempotencyHeaderSchema, body: orderSchemas.createOrderSchema }),
  orderController.createOrder,
);

// Who may see which order is decided in the service (customer, restaurant, rider, admin).
router.get(
  "/:id",
  authenticate,
  requireRole("CUSTOMER", "RESTAURANT", "RIDER", "ADMIN"),
  validate({ params: orderSchemas.orderIdParamsSchema }),
  orderController.getOrder,
);

// Live tracking (Server-Sent Events): the order's customer or an admin. Login by the
// Authorization header only (never a token in the URL). Errors are JSON, before the stream.
router.get(
  "/:id/track",
  authenticate,
  requireRole("CUSTOMER", "ADMIN"),
  validate({ params: orderSchemas.orderIdParamsSchema }),
  orderController.trackOrder,
);

// Who may make which change is decided in services/order-status.rules.js (403 / 409).
router.post(
  "/:id/status",
  authenticate,
  requireRole("CUSTOMER", "RESTAURANT", "RIDER", "ADMIN"),
  validate({ params: orderSchemas.orderIdParamsSchema, body: orderSchemas.updateOrderStatusSchema }),
  orderController.updateOrderStatus,
);

export default router;
