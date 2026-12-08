ALTER TABLE "Lead" ALTER COLUMN "templateId" SET DEFAULT 'manicure';
ALTER TABLE "Project" ALTER COLUMN "templateId" SET DEFAULT 'manicure';
ALTER TABLE "NewsPost" ALTER COLUMN "templateId" SET DEFAULT 'manicure';

UPDATE "Site"
SET "templateName" = 'manicure'
WHERE "templateName" NOT IN ('manicure', 'brows');

UPDATE "LandingPage" AS page
SET "settings" = jsonb_set(page."settings"::jsonb, '{templateId}', to_jsonb(site."templateName"), true),
    "sections" = '[]'::jsonb
FROM "Site" AS site
WHERE page."siteId" = site."id"
  AND COALESCE(page."settings"->>'templateId', '') NOT IN ('manicure', 'brows');
