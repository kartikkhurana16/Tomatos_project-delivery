import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";


/** How far t may be from the server time, in either direction. */
export const WEBHOOK_TOLERANCE_MS = 5 * 60_000;

const invalidSignature = () => ApiError.unauthorized("Invalid payment signature");

/** "t=123,v1=abc" -> { t: "123", v1: "abc" } (unknown parts ignored). */
function parseSignatureHeader(header) {
  const parts = {};
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i > 0) parts[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return parts;
}

export function verifyPaymentSignature(req, _res, next) {
  if (!env.PAYMENT_WEBHOOK_SECRET) {
    throw ApiError.serviceUnavailable("Payments are not configured");
  }

  const { t, v1 } = parseSignatureHeader(req.get("x-payment-signature") ?? "");
  const signature = v1?.toLowerCase() ?? "";
  if (!/^\d{1,15}$/.test(t ?? "") || !/^[0-9a-f]{64}$/.test(signature) || !req.rawBody) {
    throw invalidSignature();
  }

  // 1. Signature first: HMAC of "<t>." followed by the exact raw body bytes.
  const expected = createHmac("sha256", env.PAYMENT_WEBHOOK_SECRET)
    .update(`${t}.`)
    .update(req.rawBody)
    .digest();
  if (!timingSafeEqual(Buffer.from(signature, "hex"), expected)) {
    throw invalidSignature();
  }

  // 2. Then the time: refuse events signed too long ago (or too far in the future).
  if (Math.abs(Date.now() - Number(t) * 1000) > WEBHOOK_TOLERANCE_MS) {
    throw ApiError.unauthorized(
      `Payment webhook timestamp is outside the allowed ${WEBHOOK_TOLERANCE_MS / 60_000}-minute window`,
    );
  }
  next();
}
