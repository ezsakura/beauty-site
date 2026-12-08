ALTER TABLE "Client" ADD COLUMN "identityKey" TEXT NOT NULL DEFAULT '';

UPDATE "Client"
SET "identityKey" = "phone" || ':' || lower(regexp_replace(btrim("name"), '\s+', ' ', 'g'));
ALTER TABLE "Client" ALTER COLUMN "identityKey" DROP DEFAULT;

DROP INDEX "Client_siteId_phone_key";

-- Older bookings could have been merged under the last submitted name when
-- two people shared a phone. Recreate the missing CRM identities from their
-- own booking details, then move each booking back to the matching client.
INSERT INTO "Client" (
  "id", "siteId", "name", "phone", "identityKey", "createdAt", "updatedAt"
)
SELECT
  md5('crm:' || booking."siteId" || ':' || booking."identityKey"),
  booking."siteId", booking."name", booking."phone", booking."identityKey",
  booking."createdAt", CURRENT_TIMESTAMP
FROM (
  SELECT DISTINCT ON (lead."siteId", identity."identityKey")
    lead."siteId", lead."name",
    regexp_replace(lead."phone", '[^+0-9]', '', 'g') AS "phone",
    identity."identityKey", lead."createdAt"
  FROM "Lead" lead
  CROSS JOIN LATERAL (
    SELECT regexp_replace(lead."phone", '[^+0-9]', '', 'g') || ':' ||
      lower(regexp_replace(btrim(lead."name"), '\s+', ' ', 'g')) AS "identityKey"
  ) identity
  WHERE lead."clientId" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM "Client" client
      WHERE client."siteId" = lead."siteId"
        AND client."identityKey" = identity."identityKey"
    )
  ORDER BY lead."siteId", identity."identityKey", lead."createdAt", lead."id"
) booking;

UPDATE "Lead" lead
SET "clientId" = client."id"
FROM "Client" client
WHERE lead."clientId" IS NOT NULL
  AND client."siteId" = lead."siteId"
  AND client."identityKey" = regexp_replace(lead."phone", '[^+0-9]', '', 'g') || ':' ||
    lower(regexp_replace(btrim(lead."name"), '\s+', ' ', 'g'));

CREATE UNIQUE INDEX "Client_siteId_identityKey_key" ON "Client"("siteId", "identityKey");
CREATE INDEX "Client_siteId_phone_idx" ON "Client"("siteId", "phone");
