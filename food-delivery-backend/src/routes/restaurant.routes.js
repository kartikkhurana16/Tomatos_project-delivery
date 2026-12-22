import { Router } from "express";
import { authenticate, requireRole } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import * as restaurantController from "../controllers/restaurant.controller.js";
import * as authSchemas from "../validators/auth.validator.js";
import { listRestaurantOrdersQuerySchema } from "../validators/order.validator.js";

// Mounted at /api/restaurants. RESTAURANT accounts only.
const restaurantOnly = [authenticate, requireRole("RESTAURANT")];
const router = Router();

router.post("/signup", validate({ body: authSchemas.restaurantSignupSchema }), restaurantController.signup);
router.post("/login", validate({ body: authSchemas.loginSchema }), restaurantController.login);
router.post("/refresh", validate({ body: authSchemas.refreshSchema }), restaurantController.refresh);
router.post("/logout", ...restaurantOnly, restaurantController.logout);
router.post("/forgot-password", validate({ body: authSchemas.forgotPasswordSchema }), restaurantController.forgotPassword);
router.post("/reset-password", validate({ body: authSchemas.resetPasswordSchema }), restaurantController.resetPassword);

router.get("/me/orders", ...restaurantOnly, validate({ query: listRestaurantOrdersQuerySchema }), restaurantController.listMyOrders);

export default router;
