CREATE TABLE "fetch_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"trigger" text NOT NULL,
	"url" text NOT NULL,
	"http_status" integer,
	"duration_ms" integer NOT NULL,
	"bytes" integer,
	"result" text NOT NULL,
	"errors" jsonb
);
--> statement-breakpoint
CREATE TABLE "source" (
	"provider_id" uuid PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"domain_status" text NOT NULL,
	"domain_decided_by" text,
	"domain_decided_at" timestamp with time zone,
	"declared_by" text NOT NULL,
	"declared_at" timestamp with time zone NOT NULL,
	"etag" text,
	"last_modified" text,
	"last_attempt_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_result" text,
	"last_errors" jsonb,
	"failing_since" timestamp with time zone,
	"notified_error_key" text,
	"admin_notified_at" timestamp with time zone,
	"logo_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fetch_log" ADD CONSTRAINT "fetch_log_provider_id_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."provider"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source" ADD CONSTRAINT "source_provider_id_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."provider"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fetch_log_provider_idx" ON "fetch_log" USING btree ("provider_id","at");