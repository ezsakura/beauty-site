ALTER TABLE "Site"
  ADD COLUMN "maxBotToken" TEXT,
  ADD COLUMN "maxBotUsername" TEXT,
  ADD COLUMN "maxLinkExpiresAt" TIMESTAMP(3),
  ALTER COLUMN "maxLinkToken" DROP NOT NULL;
