-- Paris de la Taverne sur Discord (17/12/2026) : salon des paris lié par code, message de chaque pari tenu par le bot.
-- Numéro 0062 : la 0061 est réservée au correctif Taverne 1.10.2 (registre des patchs).
ALTER TABLE "groups" ADD COLUMN "bets_guild_id" text;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "bets_channel_id" text;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "bets_channel_name" text;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "bets_link_code_hash" text;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "bets_link_code_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD COLUMN "discord_channel_id" text;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD COLUMN "discord_message_id" text;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD COLUMN "discord_changed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "tavern_bets" ADD COLUMN "discord_synced_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "groups_bets_guild_idx" ON "groups" USING btree ("bets_guild_id");--> statement-breakpoint
-- Paris déjà terminés au déploiement : déjà « à jour », pour ne pas les poster tous dès que le salon est lié
UPDATE "tavern_bets" SET "discord_synced_at" = "discord_changed_at" WHERE "status" IN ('resolved', 'cancelled');
