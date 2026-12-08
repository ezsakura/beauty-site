CREATE TYPE "BookingStatus" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED');

CREATE TABLE "Site" (
  "id" TEXT NOT NULL, "domain" TEXT NOT NULL, "templateName" TEXT NOT NULL DEFAULT 'manicure',
  "themeConfig" JSONB NOT NULL DEFAULT '{}', "nicheSettings" JSONB NOT NULL DEFAULT '{}',
  "telegramAdminChatId" TEXT, "telegramLinkToken" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Site_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Site_domain_key" ON "Site"("domain");
CREATE UNIQUE INDEX "Site_telegramLinkToken_key" ON "Site"("telegramLinkToken");
INSERT INTO "Site" ("id", "domain", "templateName", "themeConfig", "nicheSettings", "telegramLinkToken", "updatedAt") VALUES ('localhost', 'localhost', 'construction', '{"primaryColor":"#c47d69","font":"Inter"}', '{"specialistTitle":"Мастер","retentionDays":21,"slotStepMinutes":30,"currency":"₽","addressInfo":""}', 'localhost-link-token', CURRENT_TIMESTAMP);

ALTER TABLE "Lead" ADD COLUMN "siteId" TEXT NOT NULL DEFAULT 'localhost';
ALTER TABLE "Lead" ADD COLUMN "clientId" TEXT;
ALTER TABLE "Lead" ADD COLUMN "bookingStatus" "BookingStatus" NOT NULL DEFAULT 'PENDING';
ALTER TABLE "Lead" ADD COLUMN "serviceIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Lead" ADD COLUMN "durationMinutes" INTEGER;
ALTER TABLE "Lead" ADD COLUMN "totalPrice" DECIMAL(10,2);
ALTER TABLE "Lead" ADD COLUMN "reminder24Sent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Lead" ADD COLUMN "reminder2Sent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Project" ADD COLUMN "siteId" TEXT NOT NULL DEFAULT 'localhost';
ALTER TABLE "NewsPost" ADD COLUMN "siteId" TEXT NOT NULL DEFAULT 'localhost';
ALTER TABLE "WorkType" ADD COLUMN "siteId" TEXT NOT NULL DEFAULT 'localhost';
ALTER TABLE "ManicureService" ADD COLUMN "siteId" TEXT NOT NULL DEFAULT 'localhost';
DROP INDEX IF EXISTS "Lead_reserved_appointment_slot_key";
CREATE UNIQUE INDEX "Lead_siteId_reserved_appointment_slot_key" ON "Lead"("siteId", "appointmentSlot")
  WHERE "appointmentSlot" IS NOT NULL AND "status" <> 'REJECTED' AND "bookingStatus" IN ('PENDING', 'CONFIRMED');
ALTER TABLE "LandingPage" ADD COLUMN "siteId" TEXT NOT NULL DEFAULT 'localhost';
UPDATE "LandingPage" SET "id" = 'localhost-main' WHERE "id" = 'main';
UPDATE "Site" SET "templateName" = COALESCE((SELECT "settings"->>'templateId' FROM "LandingPage" WHERE "siteId" = 'localhost'), "templateName") WHERE "id" = 'localhost';
ALTER TABLE "AdminAccount" ADD COLUMN "siteId" TEXT NOT NULL DEFAULT 'localhost';
DROP INDEX "AdminAccount_username_key";
CREATE UNIQUE INDEX "AdminAccount_siteId_username_key" ON "AdminAccount"("siteId", "username");

CREATE TABLE "Service" (
  "id" TEXT NOT NULL, "siteId" TEXT NOT NULL, "title" TEXT NOT NULL, "description" TEXT NOT NULL DEFAULT '',
  "price" DECIMAL(10,2) NOT NULL, "durationMinutes" INTEGER NOT NULL DEFAULT 60, "isAddon" BOOLEAN NOT NULL DEFAULT false,
  "enabled" BOOLEAN NOT NULL DEFAULT true, "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Service_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Review" (
  "id" TEXT NOT NULL, "siteId" TEXT NOT NULL, "name" TEXT NOT NULL, "body" TEXT NOT NULL,
  "rating" INTEGER NOT NULL DEFAULT 5, "isPublished" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Review_siteId_isPublished_createdAt_idx" ON "Review"("siteId", "isPublished", "createdAt");
CREATE INDEX "Service_siteId_enabled_sortOrder_idx" ON "Service"("siteId", "enabled", "sortOrder");
CREATE TABLE "Client" (
  "id" TEXT NOT NULL, "siteId" TEXT NOT NULL, "name" TEXT NOT NULL, "phone" TEXT NOT NULL,
  "telegramUsername" TEXT, "telegramChatId" TEXT, "notes" TEXT NOT NULL DEFAULT '',
  "totalSpent" DECIMAL(12,2) NOT NULL DEFAULT 0, "lastVisitDate" TIMESTAMP(3),
  "lastRetentionNotifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Client_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Client_siteId_phone_key" ON "Client"("siteId", "phone");
CREATE INDEX "Client_siteId_lastVisitDate_idx" ON "Client"("siteId", "lastVisitDate");
CREATE TABLE "WorkingHour" (
  "id" TEXT NOT NULL, "siteId" TEXT NOT NULL, "weekday" INTEGER NOT NULL, "openTime" TEXT NOT NULL,
  "closeTime" TEXT NOT NULL, "enabled" BOOLEAN NOT NULL DEFAULT true, CONSTRAINT "WorkingHour_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkingHour_siteId_weekday_key" ON "WorkingHour"("siteId", "weekday");
CREATE TABLE "BlockedSlot" (
  "id" TEXT NOT NULL, "siteId" TEXT NOT NULL, "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3) NOT NULL,
  "reason" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "BlockedSlot_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BlockedSlot_siteId_startsAt_endsAt_idx" ON "BlockedSlot"("siteId", "startsAt", "endsAt");

ALTER TABLE "Lead" ADD CONSTRAINT "Lead_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Project" ADD CONSTRAINT "Project_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NewsPost" ADD CONSTRAINT "NewsPost_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkType" ADD CONSTRAINT "WorkType_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManicureService" ADD CONSTRAINT "ManicureService_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Service" ADD CONSTRAINT "Service_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Review" ADD CONSTRAINT "Review_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Client" ADD CONSTRAINT "Client_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkingHour" ADD CONSTRAINT "WorkingHour_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BlockedSlot" ADD CONSTRAINT "BlockedSlot_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LandingPage" ADD CONSTRAINT "LandingPage_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdminAccount" ADD CONSTRAINT "AdminAccount_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "LandingPage_siteId_key" ON "LandingPage"("siteId");
CREATE INDEX "Lead_siteId_appointmentSlot_bookingStatus_idx" ON "Lead"("siteId", "appointmentSlot", "bookingStatus");
