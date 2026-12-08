-- Keep existing content visible after legacy templates are removed.
UPDATE "Lead" AS row
SET "templateId" = site."templateName"
FROM "Site" AS site
WHERE row."siteId" = site."id"
  AND row."templateId" NOT IN ('manicure', 'brows');

UPDATE "Project" AS row
SET "templateId" = site."templateName"
FROM "Site" AS site
WHERE row."siteId" = site."id"
  AND row."templateId" NOT IN ('manicure', 'brows');

UPDATE "NewsPost" AS row
SET "templateId" = site."templateName"
FROM "Site" AS site
WHERE row."siteId" = site."id"
  AND row."templateId" NOT IN ('manicure', 'brows');
