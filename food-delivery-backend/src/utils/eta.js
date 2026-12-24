/*
 * Delivery ETA. Pure functions: no I/O, no clock.
 * Road distance is estimated as the straight-line (haversine) distance x ROAD_FACTOR, driven at
 * RIDER_SPEED_KMH. Points are { lat, lng } in degrees.
 */

export const ROAD_FACTOR = 1.3;
export const RIDER_SPEED_KMH = 20;
export const PICKUP_HANDOVER_MINUTES = 2; // collecting the food at the restaurant

const EARTH_RADIUS_KM = 6371;
const toRadians = (degrees) => (degrees * Math.PI) / 180;

/** Straight-line distance between two points, in km. */
export function haversineKm(from, to) {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

/** Estimated riding time between two points, in minutes (not rounded). */
export function travelMinutes(from, to) {
  return ((haversineKm(from, to) * ROAD_FACTOR) / RIDER_SPEED_KMH) * 60;
}

/**
 * Minutes until delivery, rounded up, at least 1. null when it cannot be estimated
 * (no rider location, or a status other than READY / PICKED_UP).
 * - READY with a rider: rider -> restaurant + restaurant -> customer + PICKUP_HANDOVER_MINUTES
 * - PICKED_UP: rider -> customer
 */
export function calculateEtaMinutes({ status, rider, restaurant, customer }) {
  if (!rider) return null;
  let minutes;
  if (status === "READY") {
    minutes = travelMinutes(rider, restaurant) + travelMinutes(restaurant, customer) + PICKUP_HANDOVER_MINUTES;
  } else if (status === "PICKED_UP") {
    minutes = travelMinutes(rider, customer);
  } else {
    return null;
  }
  return Math.max(1, Math.ceil(minutes));
}
