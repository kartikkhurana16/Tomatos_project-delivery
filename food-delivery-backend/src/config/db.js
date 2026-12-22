import { PrismaClient } from "@prisma/client";

/** The one shared Prisma client for the whole app. */
export const prisma = new PrismaClient();

/** Open the connection and run a trivial query so startup fails fast if Postgres is unreachable. */
export async function connectDatabase() {
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
}

export async function disconnectDatabase() {
  await prisma.$disconnect();
}
