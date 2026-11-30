ALTER TABLE "Lead" ADD COLUMN "appointmentSlot" TEXT;
ALTER TABLE "Project" ADD COLUMN "price" DOUBLE PRECISION;

CREATE INDEX "Lead_templateId_appointmentSlot_status_idx"
ON "Lead"("templateId", "appointmentSlot", "status");

CREATE UNIQUE INDEX "Lead_confirmed_appointment_slot_key"
ON "Lead"("appointmentSlot")
WHERE "templateId" = 'manicure'
  AND "appointmentSlot" IS NOT NULL
  AND "status" IN ('IN_WORK', 'COMPLETED');

CREATE TABLE "ManicureService" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "price" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ManicureService_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ManicureService_enabled_sortOrder_idx"
ON "ManicureService"("enabled", "sortOrder");
