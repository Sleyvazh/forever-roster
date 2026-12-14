-- Taverne (death rolls et jetons, addon 1.10.0, 14/12/2026) : réglage de la guilde, périodes allumées, saisons et duels reçus.
-- Les soldes ne sont pas stockés : ils se recalculent depuis les duels, les saisons et les périodes allumées.
CREATE TABLE "tavern_duels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"season_id" uuid,
	"duel_id" text NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"winner_user_id" uuid,
	"loser_user_id" uuid,
	"winner_character_id" uuid,
	"loser_character_id" uuid,
	"stake" integer NOT NULL,
	"start" integer NOT NULL,
	"rolls" integer[],
	"roll_count" integer NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"relayed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tavern_duels_status" CHECK ("tavern_duels"."status" IN ('counted', 'refused'))
);
--> statement-breakpoint
CREATE TABLE "tavern_seasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"started_by" uuid
);
--> statement-breakpoint
CREATE TABLE "tavern_toggles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"enabled" boolean NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"by" uuid
);
--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "tavern_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tavern_duels" ADD CONSTRAINT "tavern_duels_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_duels" ADD CONSTRAINT "tavern_duels_season_id_tavern_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."tavern_seasons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_duels" ADD CONSTRAINT "tavern_duels_winner_user_id_users_id_fk" FOREIGN KEY ("winner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_duels" ADD CONSTRAINT "tavern_duels_loser_user_id_users_id_fk" FOREIGN KEY ("loser_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_duels" ADD CONSTRAINT "tavern_duels_winner_character_id_characters_id_fk" FOREIGN KEY ("winner_character_id") REFERENCES "public"."characters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_duels" ADD CONSTRAINT "tavern_duels_loser_character_id_characters_id_fk" FOREIGN KEY ("loser_character_id") REFERENCES "public"."characters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_duels" ADD CONSTRAINT "tavern_duels_relayed_by_users_id_fk" FOREIGN KEY ("relayed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_seasons" ADD CONSTRAINT "tavern_seasons_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_seasons" ADD CONSTRAINT "tavern_seasons_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_toggles" ADD CONSTRAINT "tavern_toggles_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_toggles" ADD CONSTRAINT "tavern_toggles_by_users_id_fk" FOREIGN KEY ("by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tavern_duels_group_duel_uq" ON "tavern_duels" USING btree ("group_id","duel_id");--> statement-breakpoint
CREATE INDEX "tavern_duels_season_idx" ON "tavern_duels" USING btree ("season_id","ended_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tavern_seasons_group_number_uq" ON "tavern_seasons" USING btree ("group_id","number");--> statement-breakpoint
CREATE INDEX "tavern_toggles_group_at_idx" ON "tavern_toggles" USING btree ("group_id","at");