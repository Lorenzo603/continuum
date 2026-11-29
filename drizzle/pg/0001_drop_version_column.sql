-- Seed card_links from the legacy `version` column ordering, if the column
-- still exists in the database. Using EXECUTE (dynamic SQL) so this block
-- compiles safely even when the column is already gone (e.g. on a DB that
-- had drizzle-kit push remove it before this migration was written).
-- ON CONFLICT DO NOTHING makes the INSERT fully idempotent.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'cards'
      AND column_name  = 'version'
  ) THEN
    EXECUTE '
      INSERT INTO "card_links" ("id", "source_card_id", "target_card_id", "created_at")
      SELECT
        gen_random_uuid()::text,
        c."id",
        n."id",
        n."created_at"
      FROM (
        SELECT "id", "stream_id", "created_at",
          ROW_NUMBER() OVER (
            PARTITION BY "stream_id" ORDER BY "version" ASC, "id" ASC
          ) AS rn
        FROM "cards"
      ) c
      JOIN (
        SELECT "id", "stream_id", "created_at",
          ROW_NUMBER() OVER (
            PARTITION BY "stream_id" ORDER BY "version" ASC, "id" ASC
          ) AS rn
        FROM "cards"
      ) n ON n."stream_id" = c."stream_id"
         AND n.rn = c.rn + 1
      ON CONFLICT ("source_card_id", "target_card_id") DO NOTHING
    ';
  END IF;
END $$;
--> statement-breakpoint
DROP INDEX IF EXISTS "stream_version_idx";
--> statement-breakpoint
ALTER TABLE "cards" DROP COLUMN IF EXISTS "version";
