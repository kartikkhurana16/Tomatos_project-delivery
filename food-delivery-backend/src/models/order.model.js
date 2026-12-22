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
