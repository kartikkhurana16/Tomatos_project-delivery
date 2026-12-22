import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";
import { ROLES } from "./requireRole.js";

const ALGORITHM = "HS256";

const identitySchema = z.object({
  id: z.string().trim().min(1),
  role: z.enum(ROLES),
});

/**
 * Sign a token for { id, role }. Throws if the payload is not a valid identity,
 * so a broken token can never be issued.
 */
export function signToken(payload) {
  const identity = identitySchema.parse(payload);
  return jwt.sign(identity, env.JWT_SECRET, {
    algorithm: ALGORITHM,
    expiresIn: env.JWT_EXPIRES_IN,
  });
}

/**
 * Verify signature, algorithm and expiry, then check the identity claims.
 * Returns { id, role }. Throws a 401 ApiError on any failure without exposing
 * the underlying jsonwebtoken error.
 */
export function verifyToken(token) {
  let decoded;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: [ALGORITHM] });
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw ApiError.unauthorized("Token has expired");
    }
    throw ApiError.unauthorized("Invalid token");
  }

  const identity = identitySchema.safeParse(decoded);
  if (!identity.success) {
    throw ApiError.unauthorized("Invalid token payload");
  }
  return identity.data;
}
