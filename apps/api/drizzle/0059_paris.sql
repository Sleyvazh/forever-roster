-- Paris de la Taverne (16/12/2026, premier essai) : paris oui / non en jetons, achats et reventes, rôle Bookmaker.
-- Les soldes restent recalculés : les mouvements des paris entrent dans le calcul de la Taverne.
CREATE TABLE "tavern_bet_trades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bet_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid,
	"side" text NOT NULL,
	"shares" integer NOT NULL,
	"cost" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tavern_bet_trades_side" CHECK ("tavern_bet_trades"."side" IN ('yes', 'no'))
);
--> statement-breakpoint
CREATE TABLE "tavern_bets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"season_id" uuid,
	"question" text NOT NULL,
	"status" text NOT NULL,
	"outcome" text,
	"start_pct" integer DEFAULT 50 NOT NULL,
	"closes_at" timestamp with time zone NOT NULL,
	"raid_id" uuid,
	"excluded" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_by" uuid,
	"proposed_by" uuid,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tavern_bets_status" CHECK ("tavern_bets"."status" IN ('proposed', 'open', 'resolved', 'cancelled')),
	CONSTRAINT "tavern_bets_outcome" CHECK ("tavern_bets"."outcome" IS NULL OR "tavern_bets"."outcome" IN ('yes', 'no'))
);
--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "bookmaker" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tavern_bet_trades" ADD CONSTRAINT "tavern_bet_trades_bet_id_tavern_bets_id_fk" FOREIGN KEY ("bet_id") REFERENCES "public"."tavern_bets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_bet_trades" ADD CONSTRAINT "tavern_bet_trades_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_bet_trades" ADD CONSTRAINT "tavern_bet_trades_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD CONSTRAINT "tavern_bets_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD CONSTRAINT "tavern_bets_season_id_tavern_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."tavern_seasons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD CONSTRAINT "tavern_bets_raid_id_raids_id_fk" FOREIGN KEY ("raid_id") REFERENCES "public"."raids"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD CONSTRAINT "tavern_bets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD CONSTRAINT "tavern_bets_proposed_by_users_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD CONSTRAINT "tavern_bets_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tavern_bet_trades_bet_idx" ON "tavern_bet_trades" USING btree ("bet_id","at");--> statement-breakpoint
CREATE INDEX "tavern_bets_group_idx" ON "tavern_bets" USING btree ("group_id","status");--> statement-breakpoint
CREATE INDEX "tavern_bets_season_idx" ON "tavern_bets" USING btree ("season_id");