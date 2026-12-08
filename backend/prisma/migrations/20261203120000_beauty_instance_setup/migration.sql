ALTER TABLE "Site"
  ADD COLUMN "isInitialized" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "telegramBotToken" TEXT,
  ADD COLUMN "studioName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "addressInfo" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "retentionDays" INTEGER NOT NULL DEFAULT 21,
  ADD COLUMN "slotStepMinutes" INTEGER NOT NULL DEFAULT 30;

UPDATE "Site" SET "isInitialized" = true, "studioName" = COALESCE(NULLIF("studioName", ''), "domain")
WHERE EXISTS (SELECT 1 FROM "AdminAccount" WHERE "AdminAccount"."siteId" = "Site"."id");

UPDATE "Site" SET "retentionDays" = COALESCE(NULLIF("nicheSettings"->>'retentionDays', '')::INTEGER, 21),
  "slotStepMinutes" = COALESCE(NULLIF("nicheSettings"->>'slotStepMinutes', '')::INTEGER, 30),
  "addressInfo" = COALESCE(NULLIF("nicheSettings"->>'addressInfo', ''), '');
