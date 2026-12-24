-- Additive only: one enum, one new table (delivery_offers). Existing tables are not touched.

-- CreateEnum
CREATE TYPE "OfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "delivery_offers" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "riderId" UUID NOT NULL,
    "status" "OfferStatus" NOT NULL DEFAULT 'PENDING',
    "offeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "respondedAt" TIMESTAMP(3),

    CONSTRAINT "delivery_offers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "delivery_offers_riderId_status_idx" ON "delivery_offers"("riderId", "status");

-- AddForeignKey
ALTER TABLE "delivery_offers" ADD CONSTRAINT "delivery_offers_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_offers" ADD CONSTRAINT "delivery_offers_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "delivery_boys"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Partial unique indexes (written by hand: Prisma 6 cannot express them in schema.prisma).
-- At most one PENDING offer per order, and at most one ACCEPTED offer per order.
CREATE UNIQUE INDEX "delivery_offers_one_pending_per_order" ON "delivery_offers"("orderId") WHERE "status" = 'PENDING';

CREATE UNIQUE INDEX "delivery_offers_one_accepted_per_order" ON "delivery_offers"("orderId") WHERE "status" = 'ACCEPTED';
