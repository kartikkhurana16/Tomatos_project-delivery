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

export default router;
