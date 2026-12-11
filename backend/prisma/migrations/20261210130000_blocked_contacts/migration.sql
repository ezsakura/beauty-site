CREATE TABLE "BlockedContact" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BlockedContact_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BlockedContact_siteId_kind_value_key" ON "BlockedContact"("siteId", "kind", "value");

ALTER TABLE "BlockedContact" ADD CONSTRAINT "BlockedContact_siteId_fkey"
    FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
