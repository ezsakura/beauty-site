-- The manicure booking migration may already be recorded on databases where
-- this column was absent. Reconcile the schema without affecting existing rows.
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "price" DOUBLE PRECISION;
