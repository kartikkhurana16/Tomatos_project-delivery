import { createHash, randomBytes, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.js";
import * as authStore from "../stores/auth.store.js";
import { ApiError } from "../utils/ApiError.js";

/*
 * Token and session logic: JWT access tokens, refresh tokens and password-reset
 * tokens. Storage is delegated to stores/auth.store.js (the only code that touches
 * auth Redis keys). Only hashes of refresh/reset tokens are ever stored.
 */

export const ROLES = Object.freeze(["CUSTOMER", "RESTAURANT", "RIDER", "ADMIN"]);

const ALGORITHM = "HS256";
const ACCESS_TOKEN_SECONDS = env.ACCESS_TOKEN_MINUTES * 60;
const SESSION_TTL_SECONDS = env.REFRESH_TOKEN_DAYS * 24 * 60 * 60;
const RESET_TTL_SECONDS = 15 * 60;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const accessClaimsSchema = z.object({
  id: z.uuid(),
  role: z.enum(ROLES),
  sessionId: z.uuid(),
});

const REFRESH_TOKEN_PATTERN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

/** Throws 503 if the auth Redis cannot be reached. */
export function assertRedisAvailable() {
  return authStore.ping();
}

// ---------------------------------------------------------------------------
// Access tokens (JWT)
// ---------------------------------------------------------------------------

function signAccessToken({ userId, role, sessionId }) {
  return jwt.sign({ id: userId, role, sessionId }, env.JWT_SECRET, {
    algorithm: ALGORITHM,
    expiresIn: ACCESS_TOKEN_SECONDS,
  });
}

/** Verify signature, algorithm, expiry and claims. Returns { id, role, sessionId } or throws 401. */
export function verifyAccessToken(token) {
  let decoded;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: [ALGORITHM] });
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw ApiError.unauthorized("Access token has expired");
    }
    throw ApiError.unauthorized("Invalid access token");
  }

  const claims = accessClaimsSchema.safeParse(decoded);
  if (!claims.success) {
    throw ApiError.unauthorized("Invalid access token");
  }
  return claims.data;
}

// ---------------------------------------------------------------------------
// Sessions and refresh tokens
// ---------------------------------------------------------------------------

function newRefreshToken(sessionId) {
  const refreshToken = `${sessionId}.${randomBytes(32).toString("base64url")}`;
  return { refreshToken, refreshHash: sha256(refreshToken) };
}

/** Start a new session (one per login/signup/device). Returns both tokens. */
export async function createSession({ id: userId, role }) {
  const sessionId = randomUUID();
  const { refreshToken, refreshHash } = newRefreshToken(sessionId);

  await authStore.saveSession({ sessionId, userId, role, refreshHash }, SESSION_TTL_SECONDS);

  return {
    accessToken: signAccessToken({ userId, role, sessionId }),
    refreshToken,
  };
}

/** One Redis call: does this session exist and belong to this account and role? */
export async function isSessionActive({ id, role, sessionId }) {
  const owner = await authStore.getSessionOwner(sessionId);
  return owner.userId === id && owner.role === role;
}

/** The one 401 used for every refresh failure. */
export function invalidRefreshTokenError() {
  return ApiError.unauthorized("Invalid or expired refresh token");
}

/**
 * Step 1 of refresh: find the Redis session a refresh token points to (one HMGET).
 * Throws 401 if the token is malformed, the session does not exist, or it belongs to
 * another role (session left untouched). Does NOT check the token hash: rotateRefreshToken does.
 * Returns { sessionId, userId }.
 */
export async function findRefreshSession(refreshToken, expectedRole) {
  const match = REFRESH_TOKEN_PATTERN.exec(refreshToken);
  if (!match) throw invalidRefreshTokenError();
  const sessionId = match[1];

  const { userId, role } = await authStore.getSessionOwner(sessionId);
  if (!userId || role !== expectedRole) throw invalidRefreshTokenError();

  return { sessionId, userId };
}

/**
 * Step 2 of refresh: exchange the refresh token for a new pair. The old refresh token
 * stops working. Reusing an old or wrong token for an existing session ends that session.
 */
export async function rotateRefreshToken(refreshToken, { sessionId, userId }, expectedRole) {
  const next = newRefreshToken(sessionId);
  const result = await authStore.rotateRefreshHash(
    {
      sessionId,
      userId,
      role: expectedRole,
      oldHash: sha256(refreshToken),
      newHash: next.refreshHash,
    },
    SESSION_TTL_SECONDS,
  );

  if (result !== authStore.ROTATE_RESULT.ROTATED) throw invalidRefreshTokenError();

  return {
    accessToken: signAccessToken({ userId, role: expectedRole, sessionId }),
    refreshToken: next.refreshToken,
  };
}

/** End one session: both its access and refresh tokens stop working. */
export function deleteSession(userId, sessionId) {
  return authStore.deleteSession(userId, sessionId);
}

/** End every session of an account (e.g. after a password reset). */
export function deleteAllSessions(userId) {
  return authStore.deleteAllSessions(userId);
}

// ---------------------------------------------------------------------------
// Password-reset tokens
// ---------------------------------------------------------------------------

/** Create a one-time reset token (valid 15 min). A newer token replaces the older one. */
export async function createResetToken({ id: userId, role }) {
  const resetToken = randomBytes(32).toString("base64url");
  await authStore.saveResetToken(sha256(resetToken), { userId, role }, RESET_TTL_SECONDS);
  return resetToken;
}

/** Works once. Returns { userId, role } or null if invalid, used or expired. */
export function consumeResetToken(resetToken) {
  return authStore.consumeResetToken(sha256(resetToken));
}
