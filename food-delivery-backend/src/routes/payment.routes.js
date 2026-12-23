import { Router } from "express";
import { verifyPaymentSignature } from "../middlewares/webhook.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import * as paymentController from "../controllers/payment.controller.js";
import { paymentWebhookSchema } from "../validators/payment.validator.js";

// Mounted at /api/payments. No user login: the payment provider signs each request.
const router = Router();

router.post("/webhook", verifyPaymentSignature, validate({ body: paymentWebhookSchema }), paymentController.paymentWebhook);

export default router;
