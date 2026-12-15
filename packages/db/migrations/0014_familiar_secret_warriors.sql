CREATE TYPE "public"."push_content_mode" AS ENUM('private', 'title', 'full');--> statement-breakpoint
CREATE TABLE "app_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"secret_hash" text NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"grace_until" timestamp with time zone,
	"rotated_from_id" uuid,
	"last_used_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mobile_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"instance_id" uuid NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"min_app_version" text DEFAULT '1.0.0' NOT NULL,
	"idle_days" integer DEFAULT 30 NOT NULL,
	"max_days" integer DEFAULT 180 NOT NULL,
	"require_biometric" boolean DEFAULT true NOT NULL,
	"require_attest" boolean DEFAULT false NOT NULL,
	"push_content_mode" "push_content_mode" DEFAULT 'private' NOT NULL,
	"pinned_spki" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "app_keys" ADD CONSTRAINT "app_keys_rotated_from_id_app_keys_id_fk" FOREIGN KEY ("rotated_from_id") REFERENCES "public"."app_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_keys" ADD CONSTRAINT "app_keys_created_by_principals_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."principals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD CONSTRAINT "mobile_settings_updated_by_principals_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."principals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_keys_secret_hash_uq" ON "app_keys" USING btree ("secret_hash");