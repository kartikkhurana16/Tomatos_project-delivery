import { Router } from "express";
import { authenticate, requireRole } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import * as supportController from "../controllers/support.controller.js";
import { askSupportSchema } from "../validators/support.validator.js";

// Mounted at /api/support. CUSTOMER accounts only; the customer comes from the token.
const router = Router();

router.post("/ask", authenticate, requireRole("CUSTOMER"), validate({ body: askSupportSchema }), supportController.ask);

export default router;
