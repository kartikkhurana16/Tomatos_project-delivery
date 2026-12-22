import { prisma } from "../config/db.js";

/*
 * Admin accounts ("admins" table).
 * Every function returns safe fields only, except findAdminWithPasswordByEmail (login).
 */

const publicFields = {
  id: true,
  name: true,
  email: true,
  createdAt: true,
  updatedAt: true,
};

/** True when a Prisma error is a unique-constraint violation (duplicate email). */
export function isUniqueViolation(err) {
  return err?.code === "P2002";
}

export function createAdmin({ name, email, passwordHash }) {
  return prisma.admin.create({
    data: { name, email, passwordHash },
    select: publicFields,
  });
}

/** For login only: includes passwordHash. Never send this object to a client. */
export function findAdminWithPasswordByEmail(email) {
  return prisma.admin.findUnique({
    where: { email },
    select: { ...publicFields, passwordHash: true },
  });
}

export function findAdminByEmail(email) {
  return prisma.admin.findUnique({ where: { email }, select: publicFields });
}

export function findAdminById(id) {
  return prisma.admin.findUnique({ where: { id }, select: publicFields });
}

export function updateAdminName(id, name) {
  return prisma.admin.update({ where: { id }, data: { name }, select: publicFields });
}

export function updateAdminPasswordHash(id, passwordHash) {
  return prisma.admin.update({ where: { id }, data: { passwordHash }, select: { id: true } });
}
