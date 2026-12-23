import { prisma } from "../config/db.js";

/*
 * Customer accounts ("customers" table).
 * Every function returns safe fields only, except findCustomerWithPasswordByEmail (login).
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

export function createCustomer({ name, email, passwordHash }) {
  return prisma.customer.create({
    data: { name, email, passwordHash },
    select: publicFields,
  });
}

/** For login only: includes passwordHash. Never send this object to a client. */
export function findCustomerWithPasswordByEmail(email) {
  return prisma.customer.findUnique({
    where: { email },
    select: { ...publicFields, passwordHash: true },
  });
}

export function findCustomerByEmail(email) {
  return prisma.customer.findUnique({ where: { email }, select: publicFields });
}

export function findCustomerById(id) {
  return prisma.customer.findUnique({ where: { id }, select: publicFields });
}

export function updateCustomerName(id, name) {
  return prisma.customer.update({ where: { id }, data: { name }, select: publicFields });
}

export function updateCustomerPasswordHash(id, passwordHash) {
  return prisma.customer.update({ where: { id }, data: { passwordHash }, select: { id: true } });
}

/** Page through customers, newest first. Returns { customers, total }. */
export async function listCustomers({ skip, take }) {
  const [customers, total] = await prisma.$transaction([
    prisma.customer.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip,
      take,
      select: publicFields,
    }),
    prisma.customer.count(),
  ]);
  return { customers, total };
}

/** Bulk insert (eval hook): one INSERT for all rows. Returns [{ id }] only. */
export function createCustomers(rows) {
  return prisma.customer.createManyAndReturn({
    data: rows.map(({ name, email, passwordHash }) => ({ name, email, passwordHash })),
    select: { id: true },
  });
}
