import { z } from "zod";
import { riderLocationSchema } from "./location.validator.js";

// Default city point when "near" is missing (New Delhi).
export const EVAL_DEFAULT_NEAR = Object.freeze({ lat: 28.6139, lng: 77.209 });
export const EVAL_MAX_ACTORS = 500;

// JSON integers only (no strings, no coercion). Missing -> default.
const count = (label) =>
  z
    .number({ error: `${label} must be a whole number` })
    .int(`${label} must be a whole number`)
    .min(0, `${label} must be at least 0`)
    .max(EVAL_MAX_ACTORS, `${label} must be at most ${EVAL_MAX_ACTORS}`)
    .default(0);

// Body of POST /api/eval/actors. Unknown fields are stripped.
export const createActorsSchema = z.object({
  riders: count("riders"),
  restaurants: count("restaurants"),
  customers: count("customers"),
  // Same lat/lng rules as the rider location ping.
  near: riderLocationSchema.default(EVAL_DEFAULT_NEAR),
  rider_capacity: z
    .number({ error: "rider_capacity must be a whole number" })
    .int("rider_capacity must be a whole number")
    .min(1, "rider_capacity must be at least 1")
    .max(10, "rider_capacity must be at most 10")
    .default(2),
});
