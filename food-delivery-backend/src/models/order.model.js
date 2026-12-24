import { Prisma } from "@prisma/client";
import { prisma } from "../config/db.js";

/*
 * Orders ("orders" table). Prisma queries only.
 * requestHash and idempotencyKey are internal: only findOrderByCustomerAndKey returns
 * requestHash, and only so the service can compare it.
 */

const publicFields = {
  id: true,
  customerId: true,
  restaurantId: true,
  riderId: true,
  status: true,
  paymentStatus: true,
  items: true,
  total: true,
  pickupAddress: true,
  pickupLat: true,
  pickupLng: true,
  deliveryAddress: true,
  deliveryLat: true,
  deliveryLng: true,
  acceptedAt: true,
  readyAt: true,
  pickedUpAt: true,
  deliveredAt: true,
  cancelledAt: true,
  createdAt: true,
  updatedAt: true,
};

/** True when a Prisma error is a unique-constraint violation ((customerId, idempotencyKey)). */
export function isUniqueViolation(err) {
  return err?.code === "P2002";
}

/** id, status, paymentStatus and timestamps are always set by the database. */
export function createOrder({
  customerId,
  restaurantId,
  items,
  total,
  pickupAddress,
  pickupLat,
  pickupLng,
  deliveryAddress,
  deliveryLat,
  deliveryLng,
  idempotencyKey,
  requestHash,
}) {
  return prisma.order.create({
    data: {
      customerId,
      restaurantId,
      items,
      total,
      pickupAddress,
      pickupLat,
      pickupLng,
      deliveryAddress,
      deliveryLat,
      deliveryLng,
      idempotencyKey,
      requestHash,
    },
    select: publicFields,
  });
}

/** For idempotency checks only: includes requestHash. Never send this object to a client. */
export function findOrderByCustomerAndKey(customerId, idempotencyKey) {
  return prisma.order.findUnique({
    where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
    select: { ...publicFields, requestHash: true },
  });
}

export function findOrderById(id) {
  return prisma.order.findUnique({ where: { id }, select: publicFields });
}

/** Newest first. status is optional. Uses the (restaurantId, status) index. */
export async function listOrdersByRestaurant({ restaurantId, status, skip, take }) {
  const where = status ? { restaurantId, status } : { restaurantId };
  const [orders, total] = await prisma.$transaction([
    prisma.order.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip,
      take,
      select: publicFields,
    }),
    prisma.order.count({ where }),
  ]);
  return { orders, total };
}

/*
 * ---- Status changes and payments ---------------------------------------------
 * Functions below take an optional `db` (a transaction client from runInTransaction).
 * Without one they use the shared client.
 */

/*
 * Every transaction in the app (orders, payments, offers, dispatch) runs through here.
 * maxWait: how long to wait for a free pool connection (Prisma default 2 s, too short when a
 * burst of requests queues for the 10 pool connections). timeout: how long the transaction may
 * run before Prisma rolls it back (default 5 s; each query is a 100-350 ms round trip).
 */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 };

/** Run `fn(tx)` in one database transaction. Pass `tx` as `db` to the functions below. */
export function runInTransaction(fn) {
  return prisma.$transaction(fn, TRANSACTION_OPTIONS);
}

/**
 * Lock the order row (SELECT ... FOR UPDATE) until the transaction ends, then read it.
 * Must be called with a transaction client. Returns null if the order does not exist.
 */
export async function findOrderByIdForUpdate(id, db) {
  const rows = await db.$queryRaw`SELECT 1 FROM "orders" WHERE "id" = ${id}::uuid FOR UPDATE`;
  if (rows.length === 0) return null;
  return db.order.findUnique({ where: { id }, select: publicFields });
}

/**
 * Atomic conditional update: changes the order only if it still has `status` and
 * `paymentStatus` (the values the caller checked). One UPDATE ... WHERE statement.
 * Returns the updated order, or null if the order no longer matched.
 */
export async function updateOrderIfUnchanged({ id, status, paymentStatus }, data, db = prisma) {
  const rows = await db.order.updateManyAndReturn({
    where: { id, status, paymentStatus },
    data,
    select: publicFields,
  });
  return rows[0] ?? null;
}

/**
 * Set riderId on a READY order that has no rider yet. Returns the order, or null if it was not
 * READY or already had a rider. Status is not changed.
 */
export async function assignRiderIfUnassigned(id, riderId, db = prisma) {
  const rows = await db.order.updateManyAndReturn({
    where: { id, status: "READY", riderId: null },
    data: { riderId },
    select: publicFields,
  });
  return rows[0] ?? null;
}

/**
 * Ids of READY orders with no rider and no unexpired PENDING offer (database time),
 * oldest READY first. Used by the dispatch sweep.
 */
export async function findOrderIdsNeedingDispatch(limit, db = prisma) {
  const rows = await db.$queryRaw`
    SELECT o."id" FROM "orders" o
    WHERE o."status" = 'READY' AND o."riderId" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "delivery_offers" f
        WHERE f."orderId" = o."id" AND f."status" = 'PENDING' AND f."expiresAt" > now()
      )
    ORDER BY o."readyAt" ASC NULLS LAST
    LIMIT ${limit}::int`;
  return rows.map((row) => row.id);
}

/*
 * Rows for support facts, one query for any number of orders: the order's own columns, plus
 * paidAt (first payment.succeeded event), riderAssignedAt (the ACCEPTED offer's respondedAt)
 * and dbNow (database time, so every elapsed time uses one clock).
 */
function supportRows(where, limit) {
  return prisma.$queryRaw`
    SELECT o."id", o."status", o."paymentStatus", o."riderId",
      o."pickupLat", o."pickupLng", o."deliveryLat", o."deliveryLng",
      o."createdAt", o."acceptedAt", o."readyAt", o."pickedUpAt", o."deliveredAt", o."cancelledAt",
      (SELECT min(pe."createdAt") FROM "payment_events" pe
        WHERE pe."orderId" = o."id" AND pe."type" = 'payment.succeeded') AS "paidAt",
      (SELECT f."respondedAt" FROM "delivery_offers" f
        WHERE f."orderId" = o."id" AND f."status" = 'ACCEPTED' LIMIT 1) AS "riderAssignedAt",
      now() AS "dbNow"
    FROM "orders" o
    WHERE ${where}
    ORDER BY o."createdAt" ASC
    LIMIT ${limit}::int`;
}

/** Support row for one order, or null. */
export async function findSupportRowById(id) {
  const rows = await supportRows(Prisma.sql`o."id" = ${id}::uuid`, 1);
  return rows[0] ?? null;
}

/** Support rows for unfinished orders (not DELIVERED / CANCELLED), oldest first. */
export function findActiveSupportRows(limit) {
  return supportRows(Prisma.sql`o."status" NOT IN ('DELIVERED', 'CANCELLED')`, limit);
}

/** For support: the customer's 2 newest unfinished orders, with the restaurant name only. */
export function findLatestActiveOrdersForCustomer(customerId) {
  return prisma.order.findMany({
    where: { customerId, status: { notIn: ["DELIVERED", "CANCELLED"] } },
    orderBy: { createdAt: "desc" },
    take: 2, 
    select: { id: true, restaurant: { select: { name: true } } },
  });
}

/** For support: the customer's newest order of any status, or null. */
export function findLatestOrderForCustomer(customerId) {
  return prisma.order.findFirst({
    where: { customerId },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
}

/** For support: who owns an order (id + customerId only), or null. */
export function findOrderOwner(id) {
  return prisma.order.findUnique({ where: { id }, select: { id: true, customerId: true } });
}
