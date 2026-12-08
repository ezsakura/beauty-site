CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

ALTER TABLE "Lead"
  ADD COLUMN "maxUsername" TEXT,
  ADD COLUMN "promoFirstVisit" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "discountPercent" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "discountReason" TEXT,
  ADD COLUMN "reviewRequestedAt" TIMESTAMP(3);

ALTER TABLE "Client"
  ADD COLUMN "maxUsername" TEXT;

ALTER TABLE "Review"
  ADD COLUMN "leadId" TEXT,
  ADD COLUMN "service" TEXT,
  ADD COLUMN "visitAt" TIMESTAMP(3),
  ADD COLUMN "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "moderatedAt" TIMESTAMP(3);

UPDATE "Review" SET "status" = 'APPROVED' WHERE "isPublished" = true;

CREATE TABLE "TelegramReviewState" (
  "id" TEXT NOT NULL,
  "siteId" TEXT NOT NULL,
  "telegramChatId" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramReviewState_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Review_leadId_key" ON "Review"("leadId");
CREATE INDEX "Review_siteId_status_createdAt_idx" ON "Review"("siteId", "status", "createdAt");
CREATE INDEX "Lead_bookingStatus_appointmentSlot_reviewRequestedAt_idx" ON "Lead"("bookingStatus", "appointmentSlot", "reviewRequestedAt");
CREATE UNIQUE INDEX "TelegramReviewState_leadId_key" ON "TelegramReviewState"("leadId");
CREATE UNIQUE INDEX "TelegramReviewState_siteId_telegramChatId_key" ON "TelegramReviewState"("siteId", "telegramChatId");

ALTER TABLE "Review"
  ADD CONSTRAINT "Review_leadId_fkey"
  FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TelegramReviewState"
  ADD CONSTRAINT "TelegramReviewState_siteId_fkey"
  FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "TelegramReviewState_leadId_fkey"
  FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
