CREATE TABLE "journal_places" (
	"boss" text PRIMARY KEY NOT NULL,
	"sheet" integer NOT NULL,
	"x" integer NOT NULL,
	"y" integer NOT NULL,
	"frame" jsonb,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plan_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"positions" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tactic_edits" (
	"group_id" uuid NOT NULL,
	"boss" text NOT NULL,
	"block" text NOT NULL,
	"lines" jsonb NOT NULL,
	"version" integer NOT NULL,
	"updated_by" uuid,
	"updated_by_name" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tactic_edits_group_id_boss_block_pk" PRIMARY KEY("group_id","boss","block")
);
--> statement-breakpoint
ALTER TABLE "raid_logs" ADD COLUMN "kills" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "raids" ADD COLUMN "plans" jsonb DEFAULT '{"bosses":[],"updatedAt":null}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_places" ADD CONSTRAINT "journal_places_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_templates" ADD CONSTRAINT "plan_templates_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_templates" ADD CONSTRAINT "plan_templates_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tactic_edits" ADD CONSTRAINT "tactic_edits_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tactic_edits" ADD CONSTRAINT "tactic_edits_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plan_templates_group_name_uq" ON "plan_templates" USING btree ("group_id","name");