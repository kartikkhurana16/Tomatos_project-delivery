import { Router } from "express";
import { authenticate, requireRole } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import * as adminController from "../controllers/admin.controller.js";
import * as authSchemas from "../validators/auth.validator.js";
import { listUsersQuerySchema, updateProfileSchema } from "../validators/user.validator.js";
import { nearbyRidersQuerySchema } from "../validators/location.validator.js";

// Mounted at /api/admin. ADMIN accounts only.
const adminOnly = [authenticate, requireRole("ADMIN")];
const router = Router();

// Only an existing admin can create another admin.
router.post("/signup", ...adminOnly, validate({ body: authSchemas.signupSchema }), adminController.signup);
router.post("/login", validate({ body: authSchemas.loginSchema }), adminController.login);
router.post("/refresh", validate({ body: authSchemas.refreshSchema }), adminController.refresh);
router.post("/logout", ...adminOnly, adminController.logout);
router.post("/forgot-password", validate({ body: authSchemas.forgotPasswordSchema }), adminController.forgotPassword);
router.post("/reset-password", validate({ body: authSchemas.resetPasswordSchema }), adminController.resetPassword);

router.get("/me", ...adminOnly, adminController.getMe);
router.patch("/me", ...adminOnly, validate({ body: updateProfileSchema }), adminController.updateMe);

router.get("/users", ...adminOnly, validate({ query: listUsersQuerySchema }), adminController.listCustomers);

router.get("/riders/nearby", ...adminOnly, validate({ query: nearbyRidersQuerySchema }), adminController.listNearbyRiders);

// Delay view: one database query + one Redis call for all unfinished orders.
router.get("/orders/delays", ...adminOnly, adminController.listOrderDelays);

export default router;
