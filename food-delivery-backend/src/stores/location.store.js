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
 *
 * Online = last ping less than RIDER_ONLINE_WINDOW_MS ago (server time). No entry = offline.
 * removeStaleRiders() deletes offline riders from both keys; a new ping adds them back.
 * findNearestRiders() returns online riders near a point (used by the admin endpoint; dispatch later).
 */

/** A rider is online only if their last ping is less than this old. The one place this value lives. */
export const RIDER_ONLINE_WINDOW_MS = 60_000;

const SERVICE = "Location service";
const redis = getRedisClient("location", env.REDIS_URL);
const key = namespacedKey("riders");

const GEO_KEY = key("geo");
const LAST_SEEN_KEY = key("lastseen");

// Members per ZREM call, to stay well under Lua's unpack() argument limit.
const CLEANUP_BATCH_SIZE = 500;

/*
 * Atomic stale-rider cleanup. Lua scripts run with no other command in between, so a ping
 * cannot land halfway through: a rider who pinged before the script runs has a fresh score
 * and is not selected; one who pings after it is simply added back. Running it from several
 * server instances at once is safe: the scripts run one after another, and later ones find
 * nothing left to remove.
 * KEYS[1] riders:lastseen, KEYS[2] riders:geo
 * ARGV[1] cutoff ms (score <= cutoff is stale), ARGV[2] batch size
 * Returns the number of riders removed.
 */
redis.defineCommand("removeStaleRiders", {
  numberOfKeys: 2,
  lua: `
    local removed = 0
    while true do
      local stale = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
      if #stale == 0 then break end
      redis.call('ZREM', KEYS[1], unpack(stale))
      redis.call('ZREM', KEYS[2], unpack(stale))
      removed = removed + #stale
    end
    return removed
  `,
});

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

/**
 * True only if the rider's last ping is less than RIDER_ONLINE_WINDOW_MS old.
 * Reads the last-seen time itself, so it is correct even if the cleanup job has not run.
 */
export function isRiderOnline(riderId, nowMs = Date.now()) {
  return withRedis(SERVICE, async () => {
    const lastSeen = await redis.zscore(LAST_SEEN_KEY, riderId);
    if (lastSeen === null) return false;
    return nowMs - Number(lastSeen) < RIDER_ONLINE_WINDOW_MS;
  });
}

/**
 * Remove every rider whose last ping is RIDER_ONLINE_WINDOW_MS or older from riders:lastseen
 * and riders:geo, atomically (one Lua script). Returns how many were removed.
 */
export function removeStaleRiders(nowMs = Date.now()) {
  return withRedis(SERVICE, async () => {
    const cutoff = nowMs - RIDER_ONLINE_WINDOW_MS;
    return redis.removeStaleRiders(LAST_SEEN_KEY, GEO_KEY, cutoff, CLEANUP_BATCH_SIZE);
  });
}

/**
 * Online riders within `radiusKm` of (lat, lng), nearest first:
 * [{ riderId, distanceKm, lastSeenAt }] (lastSeenAt = server time of the last ping, ms).
 *
 * 1. GEOSEARCH riders:geo (longitude first) BYRADIUS ASC WITHDIST, with no COUNT, so offline
 *    or excluded riders cannot crowd out online ones.
 * 2. ZMSCORE riders:lastseen for all found riders in ONE call.
 * 3. Drop riders that are offline (no last-seen, or RIDER_ONLINE_WINDOW_MS or older; checked
 *    here, never relying on the cleanup job) or in `excludeIds`.
 * 4. Then apply `limit` (omit it for no limit).
 * Returns [] when nobody is found. Does not check capacity or isActive (dispatch does).
 */
export function findNearestRiders({ lat, lng, radiusKm, limit, excludeIds = [], nowMs = Date.now() }) {
  return withRedis(SERVICE, async () => {
    const found = await redis.geosearch(
      GEO_KEY, "FROMLONLAT", lng, lat, "BYRADIUS", radiusKm, "km", "ASC", "WITHDIST",
    );
    if (found.length === 0) return [];

    const lastSeen = await redis.zmscore(LAST_SEEN_KEY, ...found.map(([riderId]) => riderId));
    const excluded = new Set(excludeIds);

    const riders = [];
    found.forEach(([riderId, distance], i) => {
      if (lastSeen[i] === null || excluded.has(riderId)) return;
      const lastSeenAt = Number(lastSeen[i]);
      if (nowMs - lastSeenAt >= RIDER_ONLINE_WINDOW_MS) return;
      riders.push({ riderId, distanceKm: Number(distance), lastSeenAt });
    });

    return limit === undefined ? riders : riders.slice(0, limit);
  });
}

/**
 * Latest position and last ping of several riders in ONE round trip (pipeline: GEOPOS +
 * ZMSCORE). Returns Map riderId -> { location: {lat, lng} | null, lastSeenAt: ms | null,
 * online }. A rider removed by the cleanup job has neither.
 */
export function getRiderPositions(riderIds, nowMs = Date.now()) {
  return withRedis(SERVICE, async () => {
    const positions = new Map();
    if (riderIds.length === 0) return positions;
    const results = assertExecOk(
      await redis.pipeline().geopos(GEO_KEY, ...riderIds).zmscore(LAST_SEEN_KEY, ...riderIds).exec(),
    );
    const [[, geo], [, lastSeen]] = results;
    riderIds.forEach((riderId, i) => {
      const point = geo[i]; // [lng, lat] or null
      const seen = lastSeen[i] === null ? null : Number(lastSeen[i]);
      positions.set(riderId, {
        location: point ? { lat: Number(point[1]), lng: Number(point[0]) } : null,
        lastSeenAt: seen,
        online: seen !== null && nowMs - seen < RIDER_ONLINE_WINDOW_MS,
      });
    });
    return positions;
  });
}
