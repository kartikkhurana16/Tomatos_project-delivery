import { ApiError } from "../utils/ApiError.js";

/*
 * Every order status transition rule lives in this file, and only here.
 * order.service.js calls assertTransitionAllowed() on the locked order row before updating it.
 */

/**
 * New status -> role -> the current statuses that role may move the order from.
 * A role missing from a status cannot set that status (403). A current status missing from
 * the list is an invalid transition (409). CANCELLED and DELIVERED appear in no list, so they
 * are final. PLACED is never a target: orders start there.
 */
export const TRANSITIONS = {
  ACCEPTED: { RESTAURANT: ["PLACED"] },
  READY: { RESTAURANT: ["ACCEPTED"] },
  PICKED_UP: { RIDER: ["READY"] },
  DELIVERED: { RIDER: ["PICKED_UP"] },
  CANCELLED: {
    CUSTOMER: ["PLACED"],
    RESTAURANT: ["PLACED", "ACCEPTED"],
    ADMIN: ["PLACED", "ACCEPTED", "READY"],
  },
};

/** The payment status the order must have for the transition (restaurant accepts only PAID). */
export const REQUIRED_PAYMENT_STATUS = {
  ACCEPTED: "PAID",
};

/** The timestamp column set when an order enters each status. */
export const STATUS_TIMESTAMPS = {
  ACCEPTED: "acceptedAt",
  READY: "readyAt",
  PICKED_UP: "pickedUpAt",
  DELIVERED: "deliveredAt",
  CANCELLED: "cancelledAt",
};

/** Whether the user is the order's own customer / restaurant / assigned rider. Admins own every order. */
function ownsOrder(user, order) {
  switch (user.role) {
    case "ADMIN":
      return true;
    case "CUSTOMER":
      return order.customerId === user.id;
    case "RESTAURANT":
      return order.restaurantId === user.id;
    case "RIDER":
      return order.riderId !== null && order.riderId === user.id;
    default:
      return false;
  }
}

/**
 * Throws if `user` may not move `order` to `newStatus`. Checked in this order:
 * 1. nobody can ever set this status (PLACED)             -> 409
 * 2. the user's role can never set this status            -> 403 (e.g. a rider cancelling)
 * 3. the order is not the user's own                      -> 403
 * 4. the order's current status does not allow it         -> 409 (includes CANCELLED/DELIVERED)
 * 5. the payment status does not allow it (accept unpaid) -> 409
 */
export function assertTransitionAllowed(user, order, newStatus) {
  const rolesForStatus = TRANSITIONS[newStatus];
  if (!rolesForStatus) {
    throw ApiError.conflict(`An order cannot be moved to ${newStatus}`);
  }

  const allowedFrom = rolesForStatus[user.role];
  if (!allowedFrom) {
    throw ApiError.forbidden(`Your role cannot set an order to ${newStatus}`);
  }

  if (!ownsOrder(user, order)) {
    throw ApiError.forbidden("You can only change the status of your own orders");
  }

  if (!allowedFrom.includes(order.status)) {
    throw ApiError.conflict(`Cannot change order status from ${order.status} to ${newStatus}`);
  }

  const requiredPayment = REQUIRED_PAYMENT_STATUS[newStatus];
  if (requiredPayment && order.paymentStatus !== requiredPayment) {
    throw ApiError.conflict(
      `Order must be ${requiredPayment} before it can be ${newStatus} (payment is ${order.paymentStatus})`,
    );
  }
}
