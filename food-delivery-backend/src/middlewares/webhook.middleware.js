import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

/**
 * Payment webhooks must carry header X-Payment-Signature = hex HMAC-SHA256 of the exact raw
 * request body (req.rawBody), keyed with PAYMENT_WEBHOOK_SECRET.
 * Secret not set -> 503. Missing or wrong signature -> 401.
 */
export function verifyPaymentSignature(req, _res, next) {
  if (!env.PAYMENT_WEBHOOK_SECRET) {
    throw ApiError.serviceUnavailable("Payments are not configured");
  }

  const signature = req.get("x-payment-signature")?.trim().toLowerCase() ?? "";
  if (!/^[0-9a-f]{64}$/.test(signature) || !req.rawBody) {
    throw ApiError.unauthorized("Invalid payment signature");
  }

  const expected = createHmac("sha256", env.PAYMENT_WEBHOOK_SECRET).update(req.rawBody).digest();
  if (!timingSafeEqual(Buffer.from(signature, "hex"), expected)) {
    throw ApiError.unauthorized("Invalid payment signature");
  }
  next();
}
