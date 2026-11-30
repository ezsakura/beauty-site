ALTER TABLE "Lead" ADD COLUMN "templateId" TEXT NOT NULL DEFAULT 'construction';

CREATE INDEX "Lead_templateId_status_createdAt_idx" ON "Lead"("templateId", "status", "createdAt");
