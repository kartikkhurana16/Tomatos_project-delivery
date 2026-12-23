import { prisma } from "../config/db.js";

/*
 * Payment events ("payment_events" table). Prisma queries only.
 * id is the event id (the provider's, or "refund:<orderId>" for mock refunds), so the same
 * event can never be stored twice. Every function takes an optional transaction client `db`.
 */

const publicFields = { id: true, orderId: true, type: true, amount: true, createdAt: true };

/** True when a Prisma error is a unique-constraint violation (the event id already exists). */
export function isUniqueViolation(err) {
  return err?.code === "P2002";
}

export function findPaymentEventById(id, db = prisma) {
  return db.paymentEvent.findUnique({ where: { id }, select: publicFields });
}

export function createPaymentEvent({ id, orderId, type, amount }, db = prisma) {
  return db.paymentEvent.create({ data: { id, orderId, type, amount }, select: publicFields });
}
