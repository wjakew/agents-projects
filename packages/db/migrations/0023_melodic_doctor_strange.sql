CREATE TYPE "public"."assistant_run_status" AS ENUM('queued', 'running', 'awaiting_confirmation', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."comment_target" ADD VALUE 'project';--> statement-breakpoint
CREATE TABLE "assistant_conversations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text DEFAULT 'Nowa rozmowa' NOT NULL,
	"context_type" text,
	"context_key" text,
	"source" text DEFAULT 'web' NOT NULL,
	"native" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "assistant_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"run_id" uuid,
	"role" text NOT NULL,
	"content" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"trigger" text NOT NULL,
	"conversation_id" uuid,
	"requested_by" uuid,
	"object_type" text,
	"object_id" text,
	"object_key" text,
	"project_id" uuid,
	"source_id" text,
	"status" "assistant_run_status" DEFAULT 'queued' NOT NULL,
	"provider" text,
	"model" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro" bigint DEFAULT 0 NOT NULL,
	"steps" integer DEFAULT 0 NOT NULL,
	"writes" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer,
	"error" text,
	"pending" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "assistant_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"provider" text DEFAULT 'anthropic' NOT NULL,
	"model" text DEFAULT 'claude-opus-5-5' NOT NULL,
	"base_url" text,
	"api_key_enc" text,
	"api_key_hint" text,
	"display_name" text DEFAULT 'Agent AI' NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"allowed_roles" text[] DEFAULT '{admin,member,viewer}'::text[] NOT NULL,
	"mentions_enabled" boolean DEFAULT true NOT NULL,
	"answer_agents" boolean DEFAULT false NOT NULL,
	"monthly_budget_cents" integer DEFAULT 0 NOT NULL,
	"daily_requests_per_user" integer DEFAULT 200 NOT NULL,
	"max_steps" integer DEFAULT 12 NOT NULL,
	"max_writes_per_run" integer DEFAULT 20 NOT NULL,
	"price_input_cents" integer DEFAULT 400 NOT NULL,
	"price_output_cents" integer DEFAULT 2000 NOT NULL,
	"price_cached_cents" integer DEFAULT 20 NOT NULL,
	"retention_days" integer DEFAULT 90 NOT NULL,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_error" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "assistant_tool_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"call_id" text NOT NULL,
	"tool" text NOT NULL,
	"args" jsonb,
	"status" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"write" boolean DEFAULT false NOT NULL,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "builtin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_owner_id_principals_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."principals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_conversation_id_assistant_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."assistant_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_run_id_assistant_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."assistant_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_runs" ADD CONSTRAINT "assistant_runs_conversation_id_assistant_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."assistant_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_runs" ADD CONSTRAINT "assistant_runs_requested_by_principals_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."principals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_updated_by_principals_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."principals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_tool_calls" ADD CONSTRAINT "assistant_tool_calls_run_id_assistant_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."assistant_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_conversations_owner_idx" ON "assistant_conversations" USING btree ("owner_id","updated_at");--> statement-breakpoint
CREATE INDEX "assistant_messages_conversation_idx" ON "assistant_messages" USING btree ("conversation_id","id");--> statement-breakpoint
CREATE INDEX "assistant_runs_requested_idx" ON "assistant_runs" USING btree ("requested_by","created_at");--> statement-breakpoint
CREATE INDEX "assistant_runs_created_idx" ON "assistant_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "assistant_runs_queued_idx" ON "assistant_runs" USING btree ("created_at") WHERE "assistant_runs"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "assistant_runs_conversation_idx" ON "assistant_runs" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "assistant_tool_calls_run_idx" ON "assistant_tool_calls" USING btree ("run_id","created_at");