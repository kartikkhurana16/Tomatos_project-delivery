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
