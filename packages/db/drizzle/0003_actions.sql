CREATE TABLE "action_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"action_id" integer NOT NULL,
	"event" text NOT NULL,
	"actor" text NOT NULL,
	"reason" text,
	"detail" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "actions" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"payload" jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"proposed_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"executed_at" timestamp with time zone,
	CONSTRAINT "actions_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "actions_kind_check" CHECK ("actions"."kind" in ('email', 'discount', 'alert')),
	CONSTRAINT "actions_status_check" CHECK ("actions"."status" in ('proposed', 'approved', 'rejected', 'executed', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "alert_sink" (
	"id" serial PRIMARY KEY NOT NULL,
	"action_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"channel" text NOT NULL,
	"summary" text NOT NULL,
	"severity" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_sink_action_id_unique" UNIQUE("action_id")
);
--> statement-breakpoint
CREATE TABLE "discount_codes" (
	"id" serial PRIMARY KEY NOT NULL,
	"action_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"code" text NOT NULL,
	"percent" integer NOT NULL,
	"months" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discount_codes_action_id_unique" UNIQUE("action_id"),
	CONSTRAINT "discount_codes_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "email_outbox" (
	"id" serial PRIMARY KEY NOT NULL,
	"action_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"to_contact" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_outbox_action_id_unique" UNIQUE("action_id")
);
--> statement-breakpoint
ALTER TABLE "action_log" ADD CONSTRAINT "action_log_action_id_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."actions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_sink" ADD CONSTRAINT "alert_sink_action_id_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."actions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_sink" ADD CONSTRAINT "alert_sink_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_action_id_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."actions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_action_id_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."actions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "action_log_action_idx" ON "action_log" USING btree ("action_id");--> statement-breakpoint
CREATE UNIQUE INDEX "actions_one_open_per_kind" ON "actions" USING btree ("account_id","kind") WHERE "actions"."status" in ('proposed', 'approved');--> statement-breakpoint
CREATE INDEX "actions_created_idx" ON "actions" USING btree ("created_at");
--> statement-breakpoint
CREATE FUNCTION action_log_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'action_log is append-only (% rejected)', TG_OP USING ERRCODE = 'restrict_violation';
END
$$;
--> statement-breakpoint
CREATE TRIGGER action_log_no_update_delete BEFORE UPDATE OR DELETE ON action_log
  FOR EACH ROW EXECUTE FUNCTION action_log_reject_change();
--> statement-breakpoint
CREATE TRIGGER action_log_no_truncate BEFORE TRUNCATE ON action_log
  FOR EACH STATEMENT EXECUTE FUNCTION action_log_reject_change();
--> statement-breakpoint
-- The read-only role may read the queue and its log, and nothing else among the new tables.
REVOKE ALL ON actions, action_log, email_outbox, discount_codes, alert_sink FROM churn_ro;
--> statement-breakpoint
GRANT SELECT ON actions, action_log TO churn_ro;
