CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE "account_features" (
	"account_id" integer NOT NULL,
	"snapshot_date" date NOT NULL,
	"features" jsonb NOT NULL,
	"label_churn_60d" boolean,
	"split" text NOT NULL,
	CONSTRAINT "account_features_account_id_snapshot_date_pk" PRIMARY KEY("account_id","snapshot_date")
);
--> statement-breakpoint
CREATE TABLE "account_scores" (
	"account_id" integer NOT NULL,
	"model_version_id" integer NOT NULL,
	"snapshot_date" date NOT NULL,
	"p_churn" double precision NOT NULL,
	"risk_band" text NOT NULL,
	"contributions" jsonb NOT NULL,
	"mrr_cents" integer NOT NULL,
	"expected_loss_cents" integer NOT NULL,
	CONSTRAINT "account_scores_account_id_model_version_id_pk" PRIMARY KEY("account_id","model_version_id")
);
--> statement-breakpoint
CREATE TABLE "account_truth" (
	"account_id" integer PRIMARY KEY NOT NULL,
	"signal" text NOT NULL,
	"strength" double precision NOT NULL,
	"is_decoy" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"segment" text NOT NULL,
	"plan" text NOT NULL,
	"industry" text NOT NULL,
	"region" text NOT NULL,
	"seats" integer NOT NULL,
	"mrr_cents" integer NOT NULL,
	"signup_date" date NOT NULL,
	"churned_at" date,
	"csm" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_calls" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"feature" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"est_cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"bucket" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "daily_budget" (
	"day" date NOT NULL,
	"bucket" text NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"est_cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
	CONSTRAINT "daily_budget_day_bucket_pk" PRIMARY KEY("day","bucket")
);
--> statement-breakpoint
CREATE TABLE "dataset_meta" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"seed" integer NOT NULL,
	"reference_date" date NOT NULL,
	"generator_version" text NOT NULL,
	"checksum" text NOT NULL,
	"embedding_model" text NOT NULL,
	"counts" jsonb NOT NULL,
	"seeded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model_versions" (
	"id" integer PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"feature_names" jsonb NOT NULL,
	"coefficients" jsonb NOT NULL,
	"intercept" double precision NOT NULL,
	"means" jsonb NOT NULL,
	"stds" jsonb NOT NULL,
	"l2" double precision NOT NULL,
	"metrics" jsonb NOT NULL,
	"trained_through" date NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mrr_movements" (
	"id" integer PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"month" date NOT NULL,
	"kind" text NOT NULL,
	"delta_cents" integer NOT NULL,
	"mrr_after_cents" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" integer PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"due_date" date NOT NULL,
	"amount_cents" integer NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "query_embeddings" (
	"query_hash" text PRIMARY KEY NOT NULL,
	"query_text" text NOT NULL,
	"embedding" vector(384) NOT NULL,
	"source" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "query_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"tool" text NOT NULL,
	"params" jsonb NOT NULL,
	"sql" text,
	"row_count" integer,
	"duration_ms" integer,
	"verdict" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" integer PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"plan" text NOT NULL,
	"seats" integer NOT NULL,
	"mrr_cents" integer NOT NULL,
	"started_at" date NOT NULL,
	"ended_at" date
);
--> statement-breakpoint
CREATE TABLE "ticket_truth" (
	"ticket_id" integer PRIMARY KEY NOT NULL,
	"theme" text NOT NULL,
	"phrasing" text NOT NULL,
	"poison_kind" text
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" integer PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"channel" text NOT NULL,
	"priority" text NOT NULL,
	"status" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', coalesce(subject, '') || ' ' || coalesce(body, ''))) STORED,
	"embedding" vector(384)
);
--> statement-breakpoint
CREATE TABLE "usage_weekly" (
	"account_id" integer NOT NULL,
	"week_start" date NOT NULL,
	"active_users" integer NOT NULL,
	"sessions" integer NOT NULL,
	"key_actions" integer NOT NULL,
	"exports" integer NOT NULL,
	CONSTRAINT "usage_weekly_account_id_week_start_pk" PRIMARY KEY("account_id","week_start")
);
--> statement-breakpoint
ALTER TABLE "account_features" ADD CONSTRAINT "account_features_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_scores" ADD CONSTRAINT "account_scores_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_scores" ADD CONSTRAINT "account_scores_model_version_id_model_versions_id_fk" FOREIGN KEY ("model_version_id") REFERENCES "public"."model_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_truth" ADD CONSTRAINT "account_truth_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mrr_movements" ADD CONSTRAINT "mrr_movements_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_truth" ADD CONSTRAINT "ticket_truth_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_weekly" ADD CONSTRAINT "usage_weekly_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "model_versions_one_active" ON "model_versions" USING btree ("is_active") WHERE "model_versions"."is_active";--> statement-breakpoint
CREATE INDEX "tickets_tsv_idx" ON "tickets" USING gin ("tsv");--> statement-breakpoint
CREATE INDEX "tickets_account_idx" ON "tickets" USING btree ("account_id");