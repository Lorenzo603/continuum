CREATE TABLE IF NOT EXISTS "card_links" (
	"id" text PRIMARY KEY NOT NULL,
	"source_card_id" text NOT NULL,
	"target_card_id" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cards" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"stream_id" text NOT NULL,
	"content" text NOT NULL,
	"is_editable" boolean DEFAULT true NOT NULL,
	"metadata" jsonb,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "settings" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"prepopulate_card_content" boolean DEFAULT true NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "streams" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"workspace_id" text NOT NULL,
	"parent_stream_id" text,
	"order_index" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"archived_at" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"order_index" integer DEFAULT 0 NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "card_links" ADD CONSTRAINT "card_links_source_card_id_cards_id_fk"
    FOREIGN KEY ("source_card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "card_links" ADD CONSTRAINT "card_links_target_card_id_cards_id_fk"
    FOREIGN KEY ("target_card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "cards" ADD CONSTRAINT "cards_stream_id_streams_id_fk"
    FOREIGN KEY ("stream_id") REFERENCES "public"."streams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "streams" ADD CONSTRAINT "streams_workspace_id_workspaces_id_fk"
    FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "streams" ADD CONSTRAINT "streams_parent_stream_id_streams_id_fk"
    FOREIGN KEY ("parent_stream_id") REFERENCES "public"."streams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "card_links_source_target_idx" ON "card_links" USING btree ("source_card_id","target_card_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "card_links_target_idx" ON "card_links" USING btree ("target_card_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cards_stream_id_idx" ON "cards" USING btree ("stream_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "settings_user_id_idx" ON "settings" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspaces_user_id_idx" ON "workspaces" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "streams_user_id_idx" ON "streams" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cards_user_id_idx" ON "cards" USING btree ("user_id");

