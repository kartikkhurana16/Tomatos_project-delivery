import { prisma } from "../config/db.js";

/*
 * Restaurant accounts ("restaurants" table).
 * Every function returns safe fields only, except findRestaurantWithPasswordByEmail (login).
 */

const publicFields = {
  id: true,
  name: true,
  email: true,
  phone: true,
  address: true,
  lat: true,
  lng: true,
  description: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
};

/** True when a Prisma error is a unique-constraint violation (duplicate email). */
export function isUniqueViolation(err) {
  return err?.code === "P2002";
}

/** id and isActive are always set by the database, never by the caller. */
export function createRestaurant({ name, email, passwordHash, phone, address, lat, lng, description }) {
  return prisma.restaurant.create({
    data: { name, email, passwordHash, phone, address, lat, lng, description },
    select: publicFields,
  });
}

/** For login only: includes passwordHash. Never send this object to a client. */
export function findRestaurantWithPasswordByEmail(email) {
  return prisma.restaurant.findUnique({
    where: { email },
    select: { ...publicFields, passwordHash: true },
  });
}

export function findRestaurantByEmail(email) {
  return prisma.restaurant.findUnique({ where: { email }, select: publicFields });
}

export function findRestaurantById(id) {
  return prisma.restaurant.findUnique({ where: { id }, select: publicFields });
}

export function updateRestaurantName(id, name) {
  return prisma.restaurant.update({ where: { id }, data: { name }, select: publicFields });
}

export function updateRestaurantPasswordHash(id, passwordHash) {
  return prisma.restaurant.update({ where: { id }, data: { passwordHash }, select: { id: true } });
}

/** Bulk insert (eval hook): one INSERT for all rows. Returns [{ id }] only. */
export function createRestaurants(rows) {
  return prisma.restaurant.createManyAndReturn({
    data: rows.map(({ name, email, passwordHash, phone, address, lat, lng }) => ({
      name, email, passwordHash, phone, address, lat, lng,
    })),
    select: { id: true },
  });
}
