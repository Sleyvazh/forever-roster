CREATE TABLE "reputation_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"reason" text NOT NULL,
	"by_name" text NOT NULL,
	"by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reputation_adjustments_delta_chk" CHECK ("reputation_adjustments"."delta" between -5000 and 5000 and "reputation_adjustments"."delta" <> 0)
);
--> statement-breakpoint
CREATE TABLE "reputation_gains" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"source" text NOT NULL,
	"ref" text NOT NULL,
	"points" integer NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reputation_gains_source_chk" CHECK ("reputation_gains"."source" in ('quest', 'order', 'questPaid', 'raid', 'outing'))
);
--> statement-breakpoint
CREATE TABLE "reputation_milestones" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"tier" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"announced" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reputation_milestones_tier_chk" CHECK ("reputation_milestones"."tier" in ('friendly', 'honored', 'revered', 'exalted'))
);
--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "rep_title" text;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "rep_titles" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "rep_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reputation_adjustments" ADD CONSTRAINT "reputation_adjustments_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation_adjustments" ADD CONSTRAINT "reputation_adjustments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation_adjustments" ADD CONSTRAINT "reputation_adjustments_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation_gains" ADD CONSTRAINT "reputation_gains_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation_gains" ADD CONSTRAINT "reputation_gains_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation_milestones" ADD CONSTRAINT "reputation_milestones_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation_milestones" ADD CONSTRAINT "reputation_milestones_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reputation_adjustments_member_idx" ON "reputation_adjustments" USING btree ("group_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reputation_gains_uq" ON "reputation_gains" USING btree ("group_id","user_id","source","ref");--> statement-breakpoint
CREATE UNIQUE INDEX "reputation_milestones_uq" ON "reputation_milestones" USING btree ("group_id","user_id","tier");--> statement-breakpoint
CREATE INDEX "reputation_milestones_recent_idx" ON "reputation_milestones" USING btree ("group_id","created_at");