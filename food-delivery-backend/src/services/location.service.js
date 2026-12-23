import * as locationStore from "../stores/location.store.js";

/*
 * Rider location pings. Redis only: never reads or writes PostgreSQL.
 */

/** Store the rider's latest position. The last-seen time is the server's clock, in ms. */
export async function updateRiderLocation(riderId, { lat, lng }) {
  await locationStore.saveRiderLocation(riderId, lat, lng, Date.now());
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
