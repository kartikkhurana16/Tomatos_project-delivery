import { prisma } from "../config/db.js";

/*
 * Delivery offers ("delivery_offers" table). Queries only, no business rules.
 * Raw SQL so that every time comparison uses the DATABASE clock (now()), never the app's.
 * Partial unique indexes (migration SQL): at most one PENDING and one ACCEPTED offer per order.
 * Every function takes an optional transaction client `db`.
 */

const OFFER_COLUMNS = `"id", "orderId", "riderId", "status", "offeredAt", "expiresAt", "respondedAt"`;

/** True when a raw query failed on a unique index (Postgres 23505), e.g. a second PENDING offer. */
export function isUniqueViolation(err) {
  return err?.code === "P2002" || err?.meta?.code === "23505" || /23505/.test(err?.message ?? "");
}

/**
 * Riders who rejected or missed this order within the last `minutes`:
 * REJECTED (by respondedAt), EXPIRED (by expiresAt), or PENDING already past expiresAt.
 */
export async function findRecentlyDeclinedRiderIds(orderId, minutes, db = prisma) {
  const rows = await db.$queryRaw`
    SELECT DISTINCT "riderId" FROM "delivery_offers"
    WHERE "orderId" = ${orderId}::uuid
      AND (
        ("status" = 'REJECTED' AND COALESCE("respondedAt", "expiresAt") > now() - make_interval(mins => ${minutes}::int))
        OR ("status" IN ('EXPIRED', 'PENDING') AND "expiresAt" <= now()
            AND "expiresAt" > now() - make_interval(mins => ${minutes}::int))
      )`;
  return rows.map((row) => row.riderId);
}

/** Mark this order's PENDING offers whose expiresAt has passed (database time) as EXPIRED. */
export function expireOverdueOffersForOrder(orderId, db = prisma) {
  return db.$executeRaw`
    UPDATE "delivery_offers" SET "status" = 'EXPIRED'
    WHERE "orderId" = ${orderId}::uuid AND "status" = 'PENDING' AND "expiresAt" <= now()`;
}

/** The order's live PENDING offer (expiresAt later than database time), or null. */
export async function findPendingOfferForOrder(orderId, db = prisma) {
  const rows = await db.$queryRawUnsafe(
    `SELECT ${OFFER_COLUMNS} FROM "delivery_offers"
     WHERE "orderId" = $1::uuid AND "status" = 'PENDING' AND "expiresAt" > now() LIMIT 1`,
    orderId,
  );
  return rows[0] ?? null;
}

/** Insert a PENDING offer: offeredAt = now(), expiresAt = now() + ttlSeconds (database time). */
export async function createOffer({ orderId, riderId, ttlSeconds }, db = prisma) {
  const rows = await db.$queryRawUnsafe(
    `INSERT INTO "delivery_offers" ("id", "orderId", "riderId", "status", "offeredAt", "expiresAt")
     VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'PENDING', now(), now() + make_interval(secs => $3::int))
     RETURNING ${OFFER_COLUMNS}`,
    orderId,
    riderId,
    ttlSeconds,
  );
  return rows[0];
}

/** One offer by id, plus isLive = expiresAt later than database time. Null if missing. */
export async function findOfferById(id, db = prisma) {
  const rows = await db.$queryRawUnsafe(
    `SELECT ${OFFER_COLUMNS}, ("expiresAt" > now()) AS "isLive" FROM "delivery_offers" WHERE "id" = $1::uuid`,
    id,
  );
  return rows[0] ?? null;
}

/** A rider's PENDING offers that have not expired (database time), oldest first. */
export function findLiveOffersForRider(riderId, db = prisma) {
  return db.$queryRaw`
    SELECT "id", "orderId" FROM "delivery_offers"
    WHERE "riderId" = ${riderId}::uuid AND "status" = 'PENDING' AND "expiresAt" > now()
    ORDER BY "offeredAt"`;
}

/** PENDING and unexpired -> ACCEPTED (respondedAt = now()). Returns the offer, or null if not changed. */
export async function acceptOfferIfPending(id, db = prisma) {
  const rows = await db.$queryRawUnsafe(
    `UPDATE "delivery_offers" SET "status" = 'ACCEPTED', "respondedAt" = now()
     WHERE "id" = $1::uuid AND "status" = 'PENDING' AND "expiresAt" > now()
     RETURNING ${OFFER_COLUMNS}`,
    id,
  );
  return rows[0] ?? null;
}

/** PENDING -> REJECTED (respondedAt = now()). Returns the offer, or null if it was not PENDING. */
export async function rejectOfferIfPending(id, db = prisma) {
  const rows = await db.$queryRawUnsafe(
    `UPDATE "delivery_offers" SET "status" = 'REJECTED', "respondedAt" = now()
     WHERE "id" = $1::uuid AND "status" = 'PENDING'
     RETURNING ${OFFER_COLUMNS}`,
    id,
  );
  return rows[0] ?? null;
}

/**
 * PENDING -> EXPIRED, only if expiresAt has passed (database time). Returns the offer, or null
 * if it was not changed (already answered/expired, or not overdue yet).
 */
export async function expireOfferIfPending(id, db = prisma) {
  const rows = await db.$queryRawUnsafe(
    `UPDATE "delivery_offers" SET "status" = 'EXPIRED'
     WHERE "id" = $1::uuid AND "status" = 'PENDING' AND "expiresAt" <= now()
     RETURNING ${OFFER_COLUMNS}`,
    id,
  );
  return rows[0] ?? null;
}

/**
 * The order was cancelled: its PENDING offers -> CANCELLED (expired or not; respondedAt stays
 * null, the rider never answered). Returns how many changed. Call with the order row locked.
 */
export function cancelPendingOffersForOrder(orderId, db = prisma) {
  return db.$executeRaw`
    UPDATE "delivery_offers" SET "status" = 'CANCELLED'
    WHERE "orderId" = ${orderId}::uuid AND "status" = 'PENDING'`;
}
