import { env } from "../config/env.js";
import { getRedisClient } from "../config/redis.js";
import { assertExecOk, namespacedKey, withRedis } from "./store.utils.js";

/*
 * Auth data in Redis: sessions and password-reset tokens.
 * This is the ONLY file that reads or writes "auth:*" keys. It stores and fetches
 * data; token creation, hashing and rules stay in token.service.js.
 *
 * Connection: AUTH_REDIS_URL if set, otherwise the shared REDIS_URL connection.
 *
 * Keys (all expire):
 *   auth:session:<sessionId>       hash   { userId, role, refreshHash }
 *   auth:user-sessions:<userId>    set    of sessionIds
 *   auth:reset:<tokenHash>         string JSON { userId, role }
 *   auth:reset-user:<userId>       string hash of the latest reset token
 *
 * Never stored here: passwords, password hashes, raw refresh or reset tokens.
 */

const SERVICE = "Session service";
const redis = getRedisClient("auth", env.AUTH_REDIS_URL ?? env.REDIS_URL);
const key = namespacedKey("auth");

const sessionKey = (sessionId) => key("session", sessionId);
const userSessionsKey = (userId) => key("user-sessions", userId);
const resetKey = (tokenHash) => key("reset", tokenHash);
const resetUserKey = (userId) => key("reset-user", userId);

const run = (operation) => withRedis(SERVICE, operation);

/*
 * Atomic refresh-hash rotation.
 * KEYS[1] session key, KEYS[2] user-sessions key
 * ARGV[1] old hash, ARGV[2] new hash, ARGV[3] TTL seconds,
 * ARGV[4] expected role, ARGV[5] expected userId, ARGV[6] sessionId
 * Returns: 1 rotated | 0 no such session | -1 wrong role (untouched) | -2 hash mismatch (session deleted)
 */
redis.defineCommand("rotateRefreshHash", {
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

export const ROTATE_RESULT = Object.freeze({
  ROTATED: 1,
  NOT_FOUND: 0,
  WRONG_ROLE: -1,
  HASH_MISMATCH: -2,
});

/** Throws 503 if the auth Redis cannot be reached. */
export async function ping() {
  await run(() => redis.ping());
}

// ---- Sessions --------------------------------------------------------------

export async function saveSession({ sessionId, userId, role, refreshHash }, ttlSeconds) {
  await run(async () =>
    assertExecOk(
      await redis
        .multi()
        .hset(sessionKey(sessionId), { userId, role, refreshHash })
        .expire(sessionKey(sessionId), ttlSeconds)
        .sadd(userSessionsKey(userId), sessionId)
        .expire(userSessionsKey(userId), ttlSeconds)
        .exec(),
    ),
  );
}

/** Returns { userId, role } of a session; both null if it does not exist. One HMGET. */
export async function getSessionOwner(sessionId) {
  const [userId, role] = await run(() => redis.hmget(sessionKey(sessionId), "userId", "role"));
  return { userId, role };
}

/** Atomically swap the refresh hash. Returns one of ROTATE_RESULT. */
export async function rotateRefreshHash({ sessionId, userId, role, oldHash, newHash }, ttlSeconds) {
  return run(() =>
    redis.rotateRefreshHash(
      sessionKey(sessionId),
      userSessionsKey(userId),
      oldHash,
      newHash,
      ttlSeconds,
      role,
      userId,
      sessionId,
    ),
  );
}

export async function deleteSession(userId, sessionId) {
  await run(async () =>
    assertExecOk(
      await redis.multi().del(sessionKey(sessionId)).srem(userSessionsKey(userId), sessionId).exec(),
    ),
  );
}

export async function deleteAllSessions(userId) {
  await run(async () => {
    const sessionIds = await redis.smembers(userSessionsKey(userId));
    if (sessionIds.length === 0) return;
    assertExecOk(
      await redis
        .multi()
        .del(...sessionIds.map(sessionKey))
        .srem(userSessionsKey(userId), ...sessionIds)
        .exec(),
    );
  });
}

// ---- Password-reset tokens -------------------------------------------------

/** Save a reset-token hash for an account; the account's previous reset token is removed. */
export async function saveResetToken(tokenHash, { userId, role }, ttlSeconds) {
  await run(async () => {
    await redis.set(resetKey(tokenHash), JSON.stringify({ userId, role }), "EX", ttlSeconds);
    const previousHash = await redis.set(resetUserKey(userId), tokenHash, "EX", ttlSeconds, "GET");
    if (previousHash && previousHash !== tokenHash) {
      await redis.del(resetKey(previousHash));
    }
  });
}

/** Read and delete in one atomic GETDEL (works once). Returns { userId, role } or null. */
export async function consumeResetToken(tokenHash) {
  const stored = await run(() => redis.getdel(resetKey(tokenHash)));
  if (!stored) return null;
  try {
    return JSON.parse(stored);
  } catch {
    return null;
  }
}
