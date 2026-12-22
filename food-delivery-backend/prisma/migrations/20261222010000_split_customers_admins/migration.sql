-- Split the single "users" table into "customers" and "admins".
-- Every row is copied (same id, email, password hash, timestamps) BEFORE "users" is dropped.
-- Runs in one transaction: if any step fails, nothing changes.

BEGIN;

-- Safety check: only CUSTOMER and ADMIN rows can be moved by this migration.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "users" WHERE "role" NOT IN ('CUSTOMER', 'ADMIN')) THEN
    RAISE EXCEPTION 'users contains RIDER/RESTAURANT rows; aborting without changes';
  END IF;
END $$;

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admins" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customers_email_key" ON "customers"("email");

-- CreateIndex
CREATE INDEX "customers_createdAt_idx" ON "customers"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "admins_email_key" ON "admins"("email");

-- Copy existing accounts
INSERT INTO "customers" ("id", "name", "email", "passwordHash", "createdAt", "updatedAt")
SELECT "id", "name", "email", "passwordHash", "createdAt", "updatedAt"
FROM "users" WHERE "role" = 'CUSTOMER';

INSERT INTO "admins" ("id", "name", "email", "passwordHash", "createdAt", "updatedAt")
SELECT "id", "name", "email", "passwordHash", "createdAt", "updatedAt"
FROM "users" WHERE "role" = 'ADMIN';

-- Verify every row was copied before dropping anything
DO $$
BEGIN
  IF (SELECT count(*) FROM "users") <> (SELECT count(*) FROM "customers") + (SELECT count(*) FROM "admins") THEN
    RAISE EXCEPTION 'row counts do not match after copy; aborting without changes';
  END IF;
END $$;

-- DropTable
DROP TABLE "users";

-- DropEnum
DROP TYPE "Role";

COMMIT;
