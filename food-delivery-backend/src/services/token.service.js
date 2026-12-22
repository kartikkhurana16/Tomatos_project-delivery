import { createHash, randomBytes, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.js";
import { redis } from "../config/redis.js";
import { ApiError } from "../utils/ApiError.js";

/*
 * Everything about tokens and sessions lives here: JWT access tokens, refresh
 * tokens, password-reset tokens and every auth-related Redis key.
 *
 * Redis keys (all expire):
 *   auth:session:<sessionId>       hash   { userId, role, refreshHash }   TTL = REFRESH_TOKEN_DAYS
 *   auth:user-sessions:<userId>    set    of sessionIds                   TTL = REFRESH_TOKEN_DAYS
 *   auth:reset:<sha256(token)>     string JSON { userId, role }           TTL = 15 min
 *   auth:reset-user:<userId>       string sha256 of the latest reset token TTL = 15 min
 *
 * Never stored in Redis: passwords, password hashes, raw refresh or reset tokens.
 */

export const ROLES = Object.freeze(["CUSTOMER", "RESTAURANT", "RIDER", "ADMIN"]);

const ALGORITHM = "HS256";
const ACCESS_TOKEN_SECONDS = env.ACCESS_TOKEN_MINUTES * 60;
const SESSION_TTL_SECONDS = env.REFRESH_TOKEN_DAYS * 24 * 60 * 60;
const RESET_TTL_SECONDS = 15 * 60;

const sessionKey = (sessionId) => `auth:session:${sessionId}`;
const userSessionsKey = (userId) => `auth:user-sessions:${userId}`;
const resetKey = (tokenHash) => `auth:reset:${tokenHash}`;
const resetUserKey = (userId) => `auth:reset-user:${userId}`;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const accessClaimsSchema = z.object({
  id: z.uuid(),
  role: z.enum(ROLES),
  sessionId: z.uuid(),
});

const REFRESH_TOKEN_PATTERN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

/*
 * Atomic refresh-token rotation.
 * KEYS[1] session key, KEYS[2] user-sessions key
 * ARGV[1] old hash, ARGV[2] new hash, ARGV[3] TTL seconds,
 * ARGV[4] expected role, ARGV[5] expected userId, ARGV[6] sessionId
 * Returns: 1 rotated | 0 no such session | -1 wrong role (untouched) | -2 hash mismatch (session deleted)
 */
redis.defineCommand("rotateRefreshToken", {
  numberOfKeys: 2,
  lua: `
    local s = redis.call('HMGET', KEYS[1], 'userId', 'role', 'refreshHash')
    if not s[1] or s[1] ~= ARGV[5] then return 0 end
    if s[2] ~= ARGV[4] then return -1 end
    if s[3] ~= ARGV[1] then
      redis.call('DEL', KEYS[1])
      redis.call('SREM', KEYS[2], ARGV[6])
      return -2
    end
    redis.call('HSET', KEYS[1], 'refreshHash', ARGV[2])
    redis.call('EXPIRE', KEYS[1], ARGV[3])
    redis.call('EXPIRE', KEYS[2], ARGV[3])
    return 1
  `,
});

/** Run a Redis operation; turn connection problems into a fast 503. */
async function withRedis(operation) {
  try {
    return await operation();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error(`Redis error: ${err.message}`);
    throw ApiError.serviceUnavailable("Session service is temporarily unavailable");
  }
}

/** Throws 503 if Redis cannot be reached. */
export async function assertRedisAvailable() {
  await withRedis(() => redis.ping());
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

  await withRedis(async () => {
    const results = await redis
      .multi()
      .hset(sessionKey(sessionId), { userId, role, refreshHash })
      .expire(sessionKey(sessionId), SESSION_TTL_SECONDS)
      .sadd(userSessionsKey(userId), sessionId)
      .expire(userSessionsKey(userId), SESSION_TTL_SECONDS)
      .exec();
    const failed = results.find(([err]) => err);
    if (failed) throw failed[0];
  });

  return {
    accessToken: signAccessToken({ userId, role, sessionId }),
    refreshToken,
  };
}

/** One Redis call: does this session exist and belong to this account and role? */
export async function isSessionActive({ id, role, sessionId }) {
  const [userId, sessionRole] = await withRedis(() =>
    redis.hmget(sessionKey(sessionId), "userId", "role"),
  );
  return userId === id && sessionRole === role;
}

/**
 * Exchange a refresh token for a new pair. The old refresh token stops working.
 * Reusing an old or wrong token for an existing session ends that session.
 */
export async function rotateRefreshToken(refreshToken, expectedRole) {
  const invalid = () => ApiError.unauthorized("Invalid or expired refresh token");

  const match = REFRESH_TOKEN_PATTERN.exec(refreshToken);
  if (!match) throw invalid();
  const sessionId = match[1];

  const userId = await withRedis(() => redis.hget(sessionKey(sessionId), "userId"));
  if (!userId) throw invalid();

  const next = newRefreshToken(sessionId);
  const result = await withRedis(() =>
    redis.rotateRefreshToken(
      sessionKey(sessionId),
      userSessionsKey(userId),
      sha256(refreshToken),
      next.refreshHash,
      SESSION_TTL_SECONDS,
      expectedRole,
      userId,
      sessionId,
    ),
  );

  if (result !== 1) throw invalid();

  return {
    accessToken: signAccessToken({ userId, role: expectedRole, sessionId }),
    refreshToken: next.refreshToken,
  };
}

/** End one session: both its access and refresh tokens stop working. */
export async function deleteSession(userId, sessionId) {
  await withRedis(() =>
    redis.multi().del(sessionKey(sessionId)).srem(userSessionsKey(userId), sessionId).exec(),
  );
}

/** End every session of an account (e.g. after a password reset). */
export async function deleteAllSessions(userId) {
  await withRedis(async () => {
    const sessionIds = await redis.smembers(userSessionsKey(userId));
    if (sessionIds.length === 0) return;
    await redis
      .multi()
      .del(...sessionIds.map(sessionKey))
      .srem(userSessionsKey(userId), ...sessionIds)
      .exec();
  });
}

// ---------------------------------------------------------------------------
// Password-reset tokens
// ---------------------------------------------------------------------------

/** Create a one-time reset token (valid 15 min). A newer token replaces the older one. */
export async function createResetToken({ id: userId, role }) {
  const resetToken = randomBytes(32).toString("base64url");
  const tokenHash = sha256(resetToken);

  await withRedis(async () => {
    await redis.set(resetKey(tokenHash), JSON.stringify({ userId, role }), "EX", RESET_TTL_SECONDS);
    const previousHash = await redis.set(
      resetUserKey(userId),
      tokenHash,
      "EX",
      RESET_TTL_SECONDS,
      "GET",
    );
    if (previousHash && previousHash !== tokenHash) {
      await redis.del(resetKey(previousHash));
    }
  });

  return resetToken;
}

/**
 * Read and delete a reset token in one atomic command (GETDEL), so it works once.
 * Returns { userId, role } or null if invalid, used or expired.
 */
export async function consumeResetToken(resetToken) {
  const stored = await withRedis(() => redis.getdel(resetKey(sha256(resetToken))));
  if (!stored) return null;
  try {
    return JSON.parse(stored);
  } catch {
    return null;
  }
}
