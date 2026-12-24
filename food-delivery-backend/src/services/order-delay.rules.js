import { travelMinutes } from "../utils/eta.js";

/*
 * Why an order is late. Pure rules: no I/O, no clock (the caller passes the elapsed times).
 * Checked in order; the first match wins. Every reason except NOT_LATE means is_late = true.
 */

export const PAYMENT_PENDING_LIMIT_MINUTES = 5;
export const RESTAURANT_ACCEPT_LIMIT_MINUTES = 5;
export const KITCHEN_LIMIT_MINUTES = 20;
export const NO_RIDER_LIMIT_MINUTES = 2;
export const RIDER_PICKUP_LIMIT_MINUTES = 10;
export const DELIVERY_GRACE_MINUTES = 10;

export const DELAY_REASONS = Object.freeze([
  "PAYMENT_PENDING",
  "RESTAURANT_NOT_ACCEPTED",
  "KITCHEN_DELAY",
  "NO_RIDER_AVAILABLE",
  "RIDER_OFFLINE",
  "RIDER_LATE_TO_PICKUP",
  "DELIVERY_DELAY",
  "NOT_LATE",
]);

/**
 * order: { status, paymentStatus, riderId, restaurant: {lat,lng}, customer: {lat,lng} }
 * minutesSince: { created, paid, accepted, ready, riderAssigned, pickedUp } (null if never)
 * riderOnline: true/false (only used when a rider is assigned)
 */
export function getDelayReason(order, minutesSince, riderOnline) {
  const { status, paymentStatus, riderId } = order;
  const over = (minutes, limit) => minutes !== null && minutes > limit;

  if (status === "PLACED" && paymentStatus === "PENDING" && over(minutesSince.created, PAYMENT_PENDING_LIMIT_MINUTES)) {
    return "PAYMENT_PENDING";
  }
  if (status === "PLACED" && paymentStatus === "PAID" && over(minutesSince.paid ?? minutesSince.created, RESTAURANT_ACCEPT_LIMIT_MINUTES)) {
    return "RESTAURANT_NOT_ACCEPTED";
  }
  if (status === "ACCEPTED" && over(minutesSince.accepted, KITCHEN_LIMIT_MINUTES)) {
    return "KITCHEN_DELAY";
  }
  if (status === "READY" && !riderId && over(minutesSince.ready, NO_RIDER_LIMIT_MINUTES)) {
    return "NO_RIDER_AVAILABLE";
  }
  if ((status === "READY" || status === "PICKED_UP") && riderId && !riderOnline) {
    return "RIDER_OFFLINE";
  }
  if (status === "READY" && riderId && over(minutesSince.riderAssigned ?? minutesSince.ready, RIDER_PICKUP_LIMIT_MINUTES)) {
    return "RIDER_LATE_TO_PICKUP";
  }
  if (status === "PICKED_UP") {
    const expected = Math.ceil(travelMinutes(order.restaurant, order.customer));
    if (over(minutesSince.pickedUp, expected + DELIVERY_GRACE_MINUTES)) return "DELIVERY_DELAY";
  }
  return "NOT_LATE";
}
