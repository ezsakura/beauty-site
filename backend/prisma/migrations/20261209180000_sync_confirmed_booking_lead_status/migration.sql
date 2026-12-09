UPDATE "Lead"
SET "status" = 'IN_WORK'
WHERE "status" = 'NEW'
  AND "bookingStatus" = 'CONFIRMED';
