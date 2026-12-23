import { z } from "zod";

// Redis GEO only accepts latitudes within ±85.05112878, so the limit is ±85.05.
const MAX_LAT = 85.05;
const MAX_LNG = 180;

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
