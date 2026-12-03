CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"details" jsonb
);
--> statement-breakpoint
CREATE TABLE "capability" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider_id" uuid NOT NULL,
	"offering_version_id" integer NOT NULL,
	"position" integer NOT NULL,
	"service_code" text NOT NULL,
	"delivery_model" text[] NOT NULL,
	"environment_suitability" text[] NOT NULL,
	"standards" text[] DEFAULT '{}'::text[] NOT NULL,
	"maturity" text NOT NULL,
	"service_level_indication" text,
	"description" text,
	"product_name" text,
	"product_url" text
);
--> statement-breakpoint
CREATE TABLE "category" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "offering_version" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider_id" uuid NOT NULL,
	"source" text NOT NULL,
	"document" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"issues" jsonb NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_by" text
);
--> statement-breakpoint
CREATE TABLE "provider" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"registration_icd" text NOT NULL,
	"registration_identifier" text NOT NULL,
	"registered_domain" text NOT NULL,
	"website" text NOT NULL,
	"description" text,
	"logo" "bytea",
	"logo_mime" text,
	"logo_updated_at" timestamp with time zone,
	"roles" text[] DEFAULT '{}'::text[] NOT NULL,
	"contact" text,
	"mou_version" text NOT NULL,
	"registered_at" date NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"terminated_at" timestamp with time zone,
	"route" text DEFAULT 'portal' NOT NULL,
	"source_url" text,
	"hidden_reason" text,
	"hidden_at" timestamp with time zone,
	"last_confirmed_at" timestamp with time zone,
	"last_changed_at" timestamp with time zone,
	"unconfirmed_since" timestamp with time zone,
	CONSTRAINT "provider_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "registration_scheme" (
	"icd" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"name" text NOT NULL,
	"country" text,
	"pattern" text
);
--> statement-breakpoint
CREATE TABLE "service_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"field" text NOT NULL,
	"old_value" text,
	"new_value" text,
	"import_id" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_model_import" (
	"id" serial PRIMARY KEY NOT NULL,
	"exported" text,
	"source" text,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"imported_by" text,
	"document" jsonb NOT NULL,
	"summary" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"category_key" text NOT NULL,
	"nature" text NOT NULL,
	"dssc_service_type" text,
	"definition" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"position" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "standard" (
	"name" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "capability" ADD CONSTRAINT "capability_provider_id_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."provider"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capability" ADD CONSTRAINT "capability_offering_version_id_offering_version_id_fk" FOREIGN KEY ("offering_version_id") REFERENCES "public"."offering_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capability" ADD CONSTRAINT "capability_service_code_service_code_fk" FOREIGN KEY ("service_code") REFERENCES "public"."service"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offering_version" ADD CONSTRAINT "offering_version_provider_id_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."provider"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider" ADD CONSTRAINT "provider_registration_icd_registration_scheme_icd_fk" FOREIGN KEY ("registration_icd") REFERENCES "public"."registration_scheme"("icd") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_history" ADD CONSTRAINT "service_history_import_id_service_model_import_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."service_model_import"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service" ADD CONSTRAINT "service_category_key_category_key_fk" FOREIGN KEY ("category_key") REFERENCES "public"."category"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "capability_unique" ON "capability" USING btree ("provider_id","service_code",coalesce("product_name", ''));--> statement-breakpoint
CREATE INDEX "capability_service_idx" ON "capability" USING btree ("service_code");--> statement-breakpoint
CREATE INDEX "offering_version_provider_idx" ON "offering_version" USING btree ("provider_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_registration_unique" ON "provider" USING btree ("registration_icd","registration_identifier");