import { randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "./auth.service.js";
import { createSession } from "./token.service.js";
import { saveRiderLocation } from "../stores/location.store.js";
import * as userModel from "../models/user.model.js";
import * as restaurantModel from "../models/restaurant.model.js";
import * as deliveryBoyModel from "../models/delivery-boy.model.js";

/*
 * Eval test hook: create many real test accounts at once, each with a normal access token
 * and Redis session, so load/eval scripts can act as customers, restaurants and riders.
 * Only reachable when EVAL_HOOKS_ENABLED is "true" (see app.js).
 */

const SPREAD_KM = 2; // restaurants and riders are placed within this distance of `near`
const BATCH_SIZE = 50; // Redis work runs this many at a time in parallel
const KM_PER_DEGREE_LAT = 111.32;
const MAX_LAT = 85.05; // Redis GEO limit, same as the location ping

/** Run `fn` on every item, BATCH_SIZE at a time in parallel. Results keep the input order. */
async function inBatches(items, fn) {
  const results = [];
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    results.push(...(await Promise.all(items.slice(i, i + BATCH_SIZE).map(fn))));
  }
  return results;
}

/** A random point within SPREAD_KM of `near`, spread evenly over the circle (sqrt for even area). */
function randomPointNear({ lat, lng }) {
  const distanceKm = SPREAD_KM * Math.sqrt(Math.random());
  const bearing = Math.random() * 2 * Math.PI;
  const dLat = (distanceKm * Math.cos(bearing)) / KM_PER_DEGREE_LAT;
  const dLng = (distanceKm * Math.sin(bearing)) / (KM_PER_DEGREE_LAT * Math.cos((lat * Math.PI) / 180));
  const wrapLng = ((((lng + dLng + 180) % 360) + 360) % 360) - 180;
  return {
    lat: Math.max(-MAX_LAT, Math.min(MAX_LAT, lat + dLat)),
    lng: wrapLng,
  };
}

/** A fake 10-digit Indian mobile number (passes the signup phone rule). */
const fakePhone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

/**
 * Create the requested accounts and return their ids and access tokens:
 * { riders: [{ id, token, capacity }], restaurants: [{ id, token }], customers: [{ id, token }] }
 */
export async function createActors({ riders, restaurants, customers, near, rider_capacity }) {
  // 1. One random password, hashed once and shared. Never returned or logged.
  const passwordHash = await hashPassword(randomBytes(32).toString("base64url"));

  // 2. Unique emails on every call: a random batch id plus the account's number.
  const batch = randomUUID().slice(0, 8);
  const email = (kind, i) => `eval-${batch}-${kind}-${i}@eval.test`;
  const times = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1));

  // 3. Positions for restaurants and riders, within 2 km of `near`.
  const restaurantRows = times(restaurants, (i) => {
    const point = randomPointNear(near);
    return {
      name: `Eval Restaurant ${i}`, email: email("restaurant", i), passwordHash,
      phone: fakePhone(), address: `Eval address ${batch}-${i}`, ...point,
    };
  });
  const riderRows = times(riders, (i) => ({
    name: `Eval Rider ${i}`, email: email("rider", i), passwordHash,
    phone: fakePhone(), capacity: rider_capacity, point: randomPointNear(near),
  }));
  const customerRows = times(customers, (i) => ({
    name: `Eval Customer ${i}`, email: email("customer", i), passwordHash,
  }));

  // 4. Bulk inserts: one INSERT per table, all three in parallel. Skipped when the count is 0.
  const [restaurantIds, riderIds, customerIds] = await Promise.all([
    restaurants ? restaurantModel.createRestaurants(restaurantRows) : [],
    riders ? deliveryBoyModel.createDeliveryBoys(riderRows) : [],
    customers ? userModel.createCustomers(customerRows) : [],
  ]);

  // 5. Normal sessions + access tokens (existing createSession), in parallel batches.
  //    Each rider is matched to its starting point by email (row order is not guaranteed).
  const pointByEmail = new Map(riderRows.map((r) => [r.email, r.point]));
  const accounts = [
    ...riderIds.map((row) => ({ kind: "rider", role: "RIDER", row, point: pointByEmail.get(row.email) })),
    ...restaurantIds.map((row) => ({ kind: "restaurant", role: "RESTAURANT", row })),
    ...customerIds.map((row) => ({ kind: "customer", role: "CUSTOMER", row })),
  ];
  const tokens = await inBatches(accounts, async ({ role, row }) =>
    (await createSession({ id: row.id, role })).accessToken,
  );

  // 6. Riders start online: save each starting location (existing location store), in batches.
  const riderAccounts = accounts.filter((a) => a.kind === "rider");
  await inBatches(riderAccounts, ({ row, point }) =>
    saveRiderLocation(row.id, point.lat, point.lng, Date.now()),
  );

  const result = { riders: [], restaurants: [], customers: [] };
  accounts.forEach(({ kind, row }, i) => {
    if (kind === "rider") result.riders.push({ id: row.id, token: tokens[i], capacity: row.capacity });
    if (kind === "restaurant") result.restaurants.push({ id: row.id, token: tokens[i] });
    if (kind === "customer") result.customers.push({ id: row.id, token: tokens[i] });
  });
  return result;
}
