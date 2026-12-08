ALTER TABLE "Site"
  ALTER COLUMN "telegramLinkToken" DROP NOT NULL,
  ALTER COLUMN "telegramLinkToken" DROP DEFAULT,
  ADD COLUMN "telegramLinkExpiresAt" TIMESTAMP(3);

UPDATE "Site"
SET "telegramLinkToken" = NULL;
