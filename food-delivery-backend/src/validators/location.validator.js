import { z } from "zod";

// Redis GEO only accepts latitudes within ±85.05112878, so the limit is ±85.05.
export const MAX_LAT = 85.05;
export const MAX_LNG = 180;

// JSON numbers only: strings ("28.6"), null and missing values are rejected (no coercion).
const coordinate = (label, limit) =>
  z
    .number({ error: `${label} is required and must be a number` })
    .min(-limit, `${label} must be between -${limit} and ${limit}`)
    .max(limit, `${label} must be between -${limit} and ${limit}`);

// Any other field (a client timestamp, ...) is stripped: the server sets the time.
export const riderLocationSchema = z.object({
  lat: coordinate("lat", MAX_LAT),
  lng: coordinate("lng", MAX_LNG),
});

// ---- GET /api/admin/riders/nearby ------------------------------------------
// Query values are strings. Only plain decimals are accepted ("28.6139", "-77", ".5"):
// empty, spaces, "abc", "1e3", "Infinity", "0x10" and repeated keys (arrays) -> 400.
// Never z.coerce: it would turn "" into 0.
const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

const queryNumber = (label) =>
  z
    .string({ error: `${label} is required and must be a number` })
    .trim()
    .regex(DECIMAL, `${label} must be a number`)
    .transform(Number);

const queryCoordinate = (label, limit) =>
  queryNumber(label).pipe(
    z
      .number()
      .min(-limit, `${label} must be between -${limit} and ${limit}`)
      .max(limit, `${label} must be between -${limit} and ${limit}`),
  );

export const NEARBY_DEFAULT_RADIUS_KM = 5;
export const NEARBY_MAX_RADIUS_KM = 20;

export const nearbyRidersQuerySchema = z.object({
  lat: queryCoordinate("lat", MAX_LAT),
  lng: queryCoordinate("lng", MAX_LNG),
  // Optional: missing -> 5. Present but empty or invalid -> 400.
  radiusKm: queryNumber("radiusKm")
    .pipe(
      z
        .number()
        .gt(0, "radiusKm must be more than 0")
        .max(NEARBY_MAX_RADIUS_KM, `radiusKm must be at most ${NEARBY_MAX_RADIUS_KM}`),
    )
    .optional()
    .transform((value) => value ?? NEARBY_DEFAULT_RADIUS_KM),
});
