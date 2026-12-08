-- The legacy migration used a predictable Telegram linking token.
UPDATE "Site"
SET "telegramLinkToken" = gen_random_uuid()::text
WHERE "telegramLinkToken" = 'localhost-link-token';
