ALTER TABLE "mobile_devices" ADD COLUMN "attest_key_id" text;--> statement-breakpoint
ALTER TABLE "mobile_devices" ADD COLUMN "attest_env" text;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "app_id" text;