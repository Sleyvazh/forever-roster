ALTER TABLE "site_alerts" DROP CONSTRAINT "site_alerts_kind";--> statement-breakpoint
ALTER TABLE "game_guilds" ADD COLUMN "ignored_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "game_guilds" ADD COLUMN "ignored_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_guilds" ADD COLUMN "ignored_guild" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_guilds" ADD COLUMN "stale_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site_alerts" ADD CONSTRAINT "site_alerts_kind" CHECK ("site_alerts"."kind" IN ('bot_down', 'bot_up', 'backup_late', 'backup_ok', 'guild_stale', 'guild_ok'));--> statement-breakpoint
-- Arrivées déjà vues avant l'annonce « rejoint la guilde, déjà 60 » (Poulpito, Wannabe le 29/11) : pas annoncées après coup (choix de Flo)
UPDATE "guild_levels" SET "announced_at" = now() WHERE "source" = 'seen' AND "announced_at" IS NULL;
