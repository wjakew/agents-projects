CREATE TYPE "public"."push_mode" AS ENUM('direct', 'relay');--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "push_mode" "push_mode" DEFAULT 'direct' NOT NULL;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "push_relay_url" text;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "push_relay_key_enc" text;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "push_relay_client" text;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "push_relay_updated_at" timestamp with time zone;