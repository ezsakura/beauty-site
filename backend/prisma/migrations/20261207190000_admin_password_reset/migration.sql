ALTER TABLE "AdminAccount"
  ADD COLUMN "passwordResetTokenHash" TEXT,
  ADD COLUMN "passwordResetExpiresAt" TIMESTAMP(3),
  ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "AdminAccount_passwordResetTokenHash_key"
  ON "AdminAccount"("passwordResetTokenHash");
