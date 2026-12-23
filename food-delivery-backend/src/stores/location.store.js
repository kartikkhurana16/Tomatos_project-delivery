import { env } from "../config/env.js";
import { getRedisClient } from "../config/redis.js";
import { assertExecOk, namespacedKey, withRedis } from "./store.utils.js";

/*
 * Rider locations in Redis. The ONLY file that reads or writes "riders:*" keys.
 * Connection: the shared REDIS_URL client.
 *
 * Keys (latest value only, no history; the member is the rider id):
 *   riders:geo       geo set     rider position (longitude, latitude)
 *   riders:lastseen  sorted set  score = server time (ms) of the rider's last ping
 */

const SERVICE = "Location service";
const redis = getRedisClient("location", env.REDIS_URL);
const key = namespacedKey("riders");

const GEO_KEY = key("geo");
const LAST_SEEN_KEY = key("lastseen");

/**
 * Save a rider's latest position and last-seen time, both sent in one MULTI.
 * GEOADD and ZADD overwrite the rider's previous entry, so only the latest is kept.
 * `seenAtMs` is set by the server (the caller passes Date.now()), never by the client.
 *
 * Every result is checked: if EXEC is aborted, a command is missing from the results
 * (Upstash drops a rejected command and runs the rest), or a command returns an error,
 * this throws (503 via withRedis) instead of reporting success.
 * Redis does not roll back a MULTI, so on such a failure the other write may still have
 * been applied. The validator keeps lat/lng inside the range GEOADD accepts, so valid
 * requests do not hit this.
 */
export function saveRiderLocation(riderId, lat, lng, seenAtMs = Date.now()) {
  return withRedis(SERVICE, async () => {
    const results = await redis
      .multi()
      .geoadd(GEO_KEY, lng, lat, riderId) // longitude first, then latitude
      .zadd(LAST_SEEN_KEY, seenAtMs, riderId)
      .exec();

    if (!results || results.length !== 2) {
      throw new Error("Location MULTI was not executed");
    }
    assertExecOk(results);
  });
}
