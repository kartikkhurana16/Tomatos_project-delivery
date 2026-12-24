import { ApiError } from "../utils/ApiError.js";
import * as orderModel from "../models/order.model.js";
import { getRiderPositions } from "../stores/location.store.js";
import { calculateEtaMinutes, haversineKm } from "../utils/eta.js";
import { DELAY_REASONS, getDelayReason } from "./order-delay.rules.js";

/*
 * Order facts for the support chatbot and the admin delay view. Read-only.
 * Any number of orders costs ONE database query and ONE Redis round trip.
 * Elapsed times use database time (dbNow); rider "online" uses the server clock, like the
 * location store.
 */

const MAX_ACTIVE_ORDERS = 1000; // most unfinished orders checked by the delay view

// The timestamp each status's stage started at.
const STAGE_START = {
  PLACED: "createdAt",
  ACCEPTED: "acceptedAt",
  READY: "readyAt",
  PICKED_UP: "pickedUpAt",
  DELIVERED: "deliveredAt",
  CANCELLED: "cancelledAt",
};

const minutesBetween = (from, to) => (from ? (to.getTime() - from.getTime()) / 60_000 : null);
const roundKm = (km) => Math.round(km * 100) / 100;

function toFacts(row, positions) {
  const now = row.dbNow;
  const since = (date) => minutesBetween(date, now);
  const restaurant = { lat: row.pickupLat, lng: row.pickupLng };
  const customer = { lat: row.deliveryLat, lng: row.deliveryLng };
  const position = row.riderId ? positions.get(row.riderId) : null;
  const riderLocation = position?.location ?? null;

  // Distance to the rider's next stop: the restaurant while READY, the customer once PICKED_UP.
  let riderDistanceKm = null;
  if (riderLocation && row.status === "READY") riderDistanceKm = roundKm(haversineKm(riderLocation, restaurant));
  if (riderLocation && row.status === "PICKED_UP") riderDistanceKm = roundKm(haversineKm(riderLocation, customer));

  const delayReason = getDelayReason(
    { status: row.status, paymentStatus: row.paymentStatus, riderId: row.riderId, restaurant, customer },
    {
      created: since(row.createdAt),
      paid: since(row.paidAt),
      accepted: since(row.acceptedAt),
      ready: since(row.readyAt),
      riderAssigned: since(row.riderAssignedAt),
      pickedUp: since(row.pickedUpAt),
    },
    Boolean(position?.online),
  );
  const stageMinutes = since(row[STAGE_START[row.status]]);

  return {
    order_id: row.id,
    status: row.status,
    payment_status: row.paymentStatus,
    rider_assigned: row.riderId !== null,
    rider_distance_km: riderDistanceKm,
    eta_minutes: calculateEtaMinutes({ status: row.status, rider: riderLocation, restaurant, customer }),
    is_late: delayReason !== "NOT_LATE",
    delay_reason: delayReason,
    minutes_in_current_stage: stageMinutes === null ? null : Math.max(0, Math.floor(stageMinutes)),
  };
}

async function factsFor(rows) {
  const riderIds = [...new Set(rows.map((row) => row.riderId).filter(Boolean))];
  const positions = await getRiderPositions(riderIds);
  return rows.map((row) => toFacts(row, positions));
}

/** Facts for one order. 404 if it does not exist. */
export async function getOrderSupportFacts(orderId) {
  const row = await orderModel.findSupportRowById(orderId);
  if (!row) throw ApiError.notFound("Order not found");
  const [facts] = await factsFor([row]);
  return facts;
}

/**
 * Admin delay view over unfinished orders (finished orders are never late):
 * { counts: { <reason>: n, ... }, late_orders: [facts...], checked_orders, truncated }.
 * Late orders are sorted by minutes_in_current_stage, longest first.
 */
export async function listOrderDelays() {
  const rows = await orderModel.findActiveSupportRows(MAX_ACTIVE_ORDERS + 1);
  const truncated = rows.length > MAX_ACTIVE_ORDERS;
  const facts = await factsFor(rows.slice(0, MAX_ACTIVE_ORDERS));

  const counts = Object.fromEntries(DELAY_REASONS.map((reason) => [reason, 0]));
  for (const f of facts) counts[f.delay_reason] += 1;
  const lateOrders = facts
    .filter((f) => f.is_late)
    .sort((a, b) => b.minutes_in_current_stage - a.minutes_in_current_stage);

  return { counts, late_orders: lateOrders, checked_orders: facts.length, truncated };
}
