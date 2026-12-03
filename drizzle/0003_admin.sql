ALTER TABLE "standard" ADD COLUMN "origin" text DEFAULT 'model' NOT NULL;--> statement-breakpoint
ALTER TABLE "standard" ADD COLUMN "added_by" text;--> statement-breakpoint
ALTER TABLE "standard" ADD COLUMN "added_at" timestamp with time zone;