CREATE TABLE "raid_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"raid_id" uuid,
	"code" text NOT NULL,
	"slug" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"zone" text,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"summary" jsonb NOT NULL,
	"posted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "raid_summaries" ADD CONSTRAINT "raid_summaries_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raid_summaries" ADD CONSTRAINT "raid_summaries_raid_id_raids_id_fk" FOREIGN KEY ("raid_id") REFERENCES "public"."raids"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raid_summaries" ADD CONSTRAINT "raid_summaries_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "raid_summaries_group_code_uq" ON "raid_summaries" USING btree ("group_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "raid_summaries_slug_uq" ON "raid_summaries" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "raid_summaries_raid_idx" ON "raid_summaries" USING btree ("raid_id");