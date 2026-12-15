CREATE TYPE "public"."mobile_token_kind" AS ENUM('access', 'refresh');--> statement-breakpoint
CREATE TABLE "mobile_devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"app_key_id" uuid,
	"name" text NOT NULL,
	"model" text NOT NULL,
	"os_version" text NOT NULL,
	"app_version" text NOT NULL,
	"dpop_jkt" text NOT NULL,
	"apns_token" text,
	"apns_env" text,
	"push_prefs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"auth_time" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_ip" text,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mobile_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"device_id" uuid NOT NULL,
	"kind" "mobile_token_kind" NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mobile_devices" ADD CONSTRAINT "mobile_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_devices" ADD CONSTRAINT "mobile_devices_app_key_id_app_keys_id_fk" FOREIGN KEY ("app_key_id") REFERENCES "public"."app_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_tokens" ADD CONSTRAINT "mobile_tokens_device_id_mobile_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."mobile_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mobile_devices_user_idx" ON "mobile_devices" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mobile_devices_app_key_idx" ON "mobile_devices" USING btree ("app_key_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mobile_devices_apns_uq" ON "mobile_devices" USING btree ("apns_token");--> statement-breakpoint
CREATE UNIQUE INDEX "mobile_tokens_hash_uq" ON "mobile_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "mobile_tokens_device_idx" ON "mobile_tokens" USING btree ("device_id","kind");