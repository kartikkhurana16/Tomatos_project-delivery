import { Redis } from "ioredis";
import { env } from "./env.js";

const useTls = env.REDIS_URL.startsWith("rediss://");

/**
 * The one shared Redis client.
 * - lazyConnect: server.js decides when to connect.
 * - enableOfflineQueue false + maxRetriesPerRequest 1 + commandTimeout: when Redis is
 *   down, commands fail within milliseconds instead of waiting in a queue.
 * - retryStrategy: keep reconnecting forever, backing off up to 5 seconds.
 */
export const redis = new Redis(env.REDIS_URL, {
  ...(useTls ? { tls: {} } : {}),
  lazyConnect: true,
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  connectTimeout: 5_000,
  commandTimeout: 2_000,
  retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
});

if (!useTls) {
  console.warn("Warning: REDIS_URL does not use TLS (rediss://)");
}

// Log state changes only (not every retry). Never log the URL: it contains the password.
let wasReady = false;
redis.on("ready", () => {
  wasReady = true;
  console.log("Redis connected");
});
redis.on("error", (err) => {
  if (wasReady) {
    wasReady = false;
    console.warn(`Redis connection lost (${err.code ?? err.message}); reconnecting...`);
  }
});

export function isRedisReady() {
  return redis.status === "ready";
}

export async function connectRedis() {
  await redis.connect();
}

export async function disconnectRedis() {
  if (redis.status === "ready") {
    await redis.quit();
  } else {
    redis.disconnect();
  }
}
