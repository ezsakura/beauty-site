DROP INDEX IF EXISTS "Lead_confirmed_appointment_slot_key";

CREATE UNIQUE INDEX "Lead_reserved_appointment_slot_key"
ON "Lead"("appointmentSlot")
WHERE "templateId" = 'manicure'
  AND "appointmentSlot" IS NOT NULL
  AND "status" <> 'REJECTED';
