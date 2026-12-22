import { Router } from "express";
import { authenticate, requireRole } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import * as userController from "../controllers/user.controller.js";
import * as authSchemas from "../validators/auth.validator.js";
import { updateProfileSchema } from "../validators/user.validator.js";

// Mounted at /api/users. CUSTOMER accounts only.
const customerOnly = [authenticate, requireRole("CUSTOMER")];
const router = Router();

router.post("/signup", validate({ body: authSchemas.signupSchema }), userController.signup);
router.post("/login", validate({ body: authSchemas.loginSchema }), userController.login);
router.post("/refresh", validate({ body: authSchemas.refreshSchema }), userController.refresh);
router.post("/logout", ...customerOnly, userController.logout);
router.post("/forgot-password", validate({ body: authSchemas.forgotPasswordSchema }), userController.forgotPassword);
router.post("/reset-password", validate({ body: authSchemas.resetPasswordSchema }), userController.resetPassword);

router.get("/me", ...customerOnly, userController.getMe);
router.patch("/me", ...customerOnly, validate({ body: updateProfileSchema }), userController.updateMe);

export default router;
