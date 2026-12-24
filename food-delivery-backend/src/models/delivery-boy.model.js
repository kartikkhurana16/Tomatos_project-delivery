import { prisma } from "../config/db.js";

/*
 * Delivery-boy accounts ("delivery_boys" table), role RIDER.
 * Every function returns safe fields only, except findDeliveryBoyWithPasswordByEmail (login).
 */

const publicFields = {
  id: true,
  name: true,
  email: true,
  phone: true,
  vehicleNumber: true,
  capacity: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
};

/** True when a Prisma error is a unique-constraint violation (duplicate email). */
export function isUniqueViolation(err) {
  return err?.code === "P2002";
}

/** id, capacity and isActive are always set by the database, never by the caller. */
export function createDeliveryBoy({ name, email, passwordHash, phone, vehicleNumber }) {
  return prisma.deliveryBoy.create({
    data: { name, email, passwordHash, phone, vehicleNumber },
    select: publicFields,
  });
}

/** For login only: includes passwordHash. Never send this object to a client. */
export function findDeliveryBoyWithPasswordByEmail(email) {
  return prisma.deliveryBoy.findUnique({
    where: { email },
    select: { ...publicFields, passwordHash: true },
  });
}

export function findDeliveryBoyByEmail(email) {
  return prisma.deliveryBoy.findUnique({ where: { email }, select: publicFields });
}

export function findDeliveryBoyById(id) {
  return prisma.deliveryBoy.findUnique({ where: { id }, select: publicFields });
}

export function updateDeliveryBoyName(id, name) {
  return prisma.deliveryBoy.update({ where: { id }, data: { name }, select: publicFields });
}

export function updateDeliveryBoyPasswordHash(id, passwordHash) {
  return prisma.deliveryBoy.update({ where: { id }, data: { passwordHash }, select: { id: true } });
}

/** Bulk insert (eval hook): one INSERT for all rows. Sets capacity. Returns [{ id, email, capacity }] only. */
export function createDeliveryBoys(rows) {
  return prisma.deliveryBoy.createManyAndReturn({
    data: rows.map(({ name, email, passwordHash, phone, capacity }) => ({
      name, email, passwordHash, phone, capacity,
    })),
    select: { id: true, email: true, capacity: true },
  });
}

/*
 * Rider load, for dispatch. activeOrders = orders assigned to the rider that are not DELIVERED
 * or CANCELLED. pendingOffers = PENDING offers with expiresAt later than database time.
 * Returns [{ id, capacity, isActive, activeOrders, pendingOffers }] for riders that exist.
 */
export function findRiderLoads(riderIds, db = prisma) {
  if (riderIds.length === 0) return [];
  return db.$queryRaw`
    SELECT d."id", d."capacity", d."isActive",
      (SELECT count(*)::int FROM "orders" o
        WHERE o."riderId" = d."id" AND o."status" NOT IN ('DELIVERED', 'CANCELLED')) AS "activeOrders",
      (SELECT count(*)::int FROM "delivery_offers" f
        WHERE f."riderId" = d."id" AND f."status" = 'PENDING' AND f."expiresAt" > now()) AS "pendingOffers"
    FROM "delivery_boys" d
    WHERE d."id" = ANY(${riderIds}::uuid[])`;
}

/**
 * Lock the rider row (SELECT ... FOR UPDATE) until the transaction ends.
 * Must be called with a transaction client. Returns true if the rider exists.
 */
export async function lockDeliveryBoyById(id, db) {
  const rows = await db.$queryRaw`SELECT 1 FROM "delivery_boys" WHERE "id" = ${id}::uuid FOR UPDATE`;
  return rows.length > 0;
}
