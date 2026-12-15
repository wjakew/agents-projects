CREATE TYPE "public"."push_delivery_status" AS ENUM('pending', 'sent', 'failed', 'skipped');--> statement-breakpoint
CREATE TABLE "push_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"push_id" text NOT NULL,
	"notification_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"status" "push_delivery_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"queued_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"apns_id" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "apns_key_enc" text;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "apns_key_id" text;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "apns_team_id" text;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "apns_bundle_id" text;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "apns_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "apns_last_test_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "apns_last_test_ok" boolean;--> statement-breakpoint
ALTER TABLE "mobile_settings" ADD COLUMN "apns_last_error" text;--> statement-breakpoint
ALTER TABLE "push_deliveries" ADD CONSTRAINT "push_deliveries_notification_id_notifications_id_fk" FOREIGN KEY ("notification_id") REFERENCES "public"."notifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_deliveries" ADD CONSTRAINT "push_deliveries_device_id_mobile_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."mobile_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "push_deliveries_push_id_uq" ON "push_deliveries" USING btree ("push_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_deliveries_notification_device_uq" ON "push_deliveries" USING btree ("notification_id","device_id");--> statement-breakpoint
CREATE INDEX "push_deliveries_pending_idx" ON "push_deliveries" USING btree ("created_at") WHERE "push_deliveries"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "push_deliveries_device_idx" ON "push_deliveries" USING btree ("device_id");