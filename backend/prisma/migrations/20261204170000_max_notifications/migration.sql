ALTER TABLE "Site"
  ADD COLUMN "maxAdminUserId" TEXT,
  ADD COLUMN "maxLinkToken" TEXT;

UPDATE "Site"
SET "maxLinkToken" = gen_random_uuid()::text;

ALTER TABLE "Site"
  ALTER COLUMN "maxLinkToken" SET NOT NULL;

CREATE UNIQUE INDEX "Site_maxLinkToken_key" ON "Site"("maxLinkToken");
