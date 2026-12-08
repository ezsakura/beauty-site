DROP INDEX IF EXISTS "Lead_status_createdAt_idx";
DROP INDEX IF EXISTS "Lead_templateId_status_createdAt_idx";
DROP INDEX IF EXISTS "Lead_templateId_appointmentSlot_status_idx";
DROP INDEX IF EXISTS "Lead_siteId_reserved_appointment_slot_key";

ALTER TABLE "Lead" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Lead"
  ALTER COLUMN "status" TYPE text
  USING "status"::text;

DROP TYPE "LeadStatus";

CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'IN_WORK', 'REJECTED', 'COMPLETED');

ALTER TABLE "Lead"
  ALTER COLUMN "status" TYPE "LeadStatus"
  USING (
    CASE
      WHEN "status" = 'UNDER_REVIEW' THEN 'NEW'
      ELSE "status"
    END
  )::"LeadStatus";

ALTER TABLE "Lead" ALTER COLUMN "status" SET DEFAULT 'NEW';

CREATE INDEX "Lead_status_createdAt_idx" ON "Lead"("status", "createdAt");
CREATE INDEX "Lead_templateId_status_createdAt_idx" ON "Lead"("templateId", "status", "createdAt");
CREATE INDEX "Lead_templateId_appointmentSlot_status_idx" ON "Lead"("templateId", "appointmentSlot", "status");
CREATE UNIQUE INDEX "Lead_siteId_reserved_appointment_slot_key"
  ON "Lead"("siteId", "appointmentSlot")
  WHERE "appointmentSlot" IS NOT NULL
    AND "status" <> 'REJECTED'
    AND "bookingStatus" IN ('PENDING', 'CONFIRMED');
