import * as locationStore from "../stores/location.store.js";
import { publishRiderPing } from "./tracking.service.js";

/*
 * Rider location pings. Redis only: never reads or writes PostgreSQL (the save and the publish).
 */

/**
 * Store the rider's latest position (the last-seen time is the server's clock, in ms), then
 * publish it for live tracking. The publish is not awaited and never throws: a failure is
 * logged and the ping still succeeds.
 */
export async function updateRiderLocation(riderId, { lat, lng }) {
  const time = Date.now();
  await locationStore.saveRiderLocation(riderId, lat, lng, time);
  publishRiderPing(riderId, { lat, lng, time });
}

/** Whether the rider pinged less than RIDER_ONLINE_WINDOW_MS ago (server time). */
export function isRiderOnline(riderId) {
  return locationStore.isRiderOnline(riderId, Date.now());
}

/** Remove offline riders from Redis. Returns how many were removed. */
export function removeStaleRiders() {
  return locationStore.removeStaleRiders(Date.now());
}

// Most riders the admin nearby list returns (the closest ones).
const NEARBY_LIST_LIMIT = 100;

/**
 * Admin view: online riders near a point, nearest first.
 * Returns { riders: [{ riderId, distanceKm, secondsSinceLastPing }] }.
 */
export async function listNearbyRiders({ lat, lng, radiusKm }) {
  const nowMs = Date.now();
  const riders = await locationStore.findNearestRiders({
    lat, lng, radiusKm, limit: NEARBY_LIST_LIMIT, nowMs,
  });
  return {
    riders: riders.map(({ riderId, distanceKm, lastSeenAt }) => ({
      riderId,
      distanceKm,
      secondsSinceLastPing: Math.max(0, Math.floor((nowMs - lastSeenAt) / 1000)),
    })),
  };
}
