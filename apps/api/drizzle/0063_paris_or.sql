-- 0063 : paris en or de la Taverne (17/12/2026). Le correctif Taverne 1.10.2, réservé en 0061, passera après en 0064.
-- Caissier et plafonds de la guilde, monnaie de chaque pari, journal des dépôts et retraits d'or (en pièces de cuivre).
CREATE TABLE "tavern_gold_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid,
	"kind" text NOT NULL,
	"amount" integer NOT NULL,
	"status" text NOT NULL,
	"by_user_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	"settled_by" uuid,
	CONSTRAINT "tavern_gold_moves_kind" CHECK ("tavern_gold_moves"."kind" IN ('deposit', 'withdrawal')),
	CONSTRAINT "tavern_gold_moves_status" CHECK ("tavern_gold_moves"."status" IN ('done', 'requested', 'paid', 'cancelled')),
	CONSTRAINT "tavern_gold_moves_amount" CHECK ("tavern_gold_moves"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "gold_cashier_user_id" uuid;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "gold_max_stake" integer DEFAULT 1000000 NOT NULL;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "gold_max_balance" integer DEFAULT 5000000 NOT NULL;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD COLUMN "currency" text DEFAULT 'tokens' NOT NULL;--> statement-breakpoint
ALTER TABLE "tavern_gold_moves" ADD CONSTRAINT "tavern_gold_moves_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_gold_moves" ADD CONSTRAINT "tavern_gold_moves_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_gold_moves" ADD CONSTRAINT "tavern_gold_moves_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_gold_moves" ADD CONSTRAINT "tavern_gold_moves_settled_by_users_id_fk" FOREIGN KEY ("settled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tavern_gold_moves_group_at_idx" ON "tavern_gold_moves" USING btree ("group_id","at");--> statement-breakpoint
CREATE INDEX "tavern_gold_moves_group_user_idx" ON "tavern_gold_moves" USING btree ("group_id","user_id");--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_gold_cashier_user_id_users_id_fk" FOREIGN KEY ("gold_cashier_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD CONSTRAINT "tavern_bets_currency" CHECK ("tavern_bets"."currency" IN ('tokens', 'gold'));