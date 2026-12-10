-- Allègement du 08/12/2026 : quêtes de guilde, Course au 60 et Roster (WoW Retail) retirés ; suivi des consommables avec accord.
-- Messages Discord des quêtes et des raids de Roster : le bot les supprime (file discord_deletions) avant que leurs lignes disparaissent
INSERT INTO "discord_deletions" ("channel_id", "message_id") SELECT "discord_channel_id", "discord_message_id" FROM "quests" WHERE "discord_channel_id" IS NOT NULL AND "discord_message_id" IS NOT NULL;--> statement-breakpoint
INSERT INTO "discord_deletions" ("channel_id", "message_id") SELECT r."discord_channel_id", r."discord_message_id" FROM "raids" r JOIN "groups" g ON g."id" = r."group_id" WHERE g."game" <> 'forever' AND r."discord_channel_id" IS NOT NULL AND r."discord_message_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "bnet_imports" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quest_notices" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quest_takers" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quests" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "bnet_imports" CASCADE;--> statement-breakpoint
DROP TABLE "quest_notices" CASCADE;--> statement-breakpoint
DROP TABLE "quest_takers" CASCADE;--> statement-breakpoint
DROP TABLE "quests" CASCADE;--> statement-breakpoint
ALTER TABLE "characters" DROP CONSTRAINT "characters_game";--> statement-breakpoint
ALTER TABLE "groups" DROP CONSTRAINT "groups_quest_creators_chk";--> statement-breakpoint
ALTER TABLE "groups" DROP CONSTRAINT "groups_game";--> statement-breakpoint
ALTER TABLE "raids" DROP CONSTRAINT "raids_difficulty_chk";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_game_lang";--> statement-breakpoint
DROP INDEX "characters_bnet_uq";--> statement-breakpoint
DROP INDEX "groups_quests_guild_idx";--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "consumables_consent" boolean;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "consumables_tracking" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "characters" DROP COLUMN "bnet_id";--> statement-breakpoint
ALTER TABLE "characters" DROP COLUMN "realm_slug";--> statement-breakpoint
ALTER TABLE "characters" DROP COLUMN "ilvl";--> statement-breakpoint
ALTER TABLE "characters" DROP COLUMN "active_spec";--> statement-breakpoint
ALTER TABLE "characters" DROP COLUMN "bnet_synced_at";--> statement-breakpoint
ALTER TABLE "game_guilds" DROP COLUMN "podium";--> statement-breakpoint
ALTER TABLE "groups" DROP COLUMN "quests_guild_id";--> statement-breakpoint
ALTER TABLE "groups" DROP COLUMN "quests_channel_id";--> statement-breakpoint
ALTER TABLE "groups" DROP COLUMN "quests_channel_name";--> statement-breakpoint
ALTER TABLE "groups" DROP COLUMN "quests_link_code_hash";--> statement-breakpoint
ALTER TABLE "groups" DROP COLUMN "quests_link_code_expires_at";--> statement-breakpoint
ALTER TABLE "groups" DROP COLUMN "quest_creators";--> statement-breakpoint
ALTER TABLE "raid_logs" DROP COLUMN "encounters";--> statement-breakpoint
ALTER TABLE "raid_logs" DROP COLUMN "difficulty";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "difficulty";--> statement-breakpoint
ALTER TABLE "raids" DROP COLUMN "difficulty";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "game_lang";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "roster_preview";--> statement-breakpoint
-- Données de Roster (WoW Retail) : guildes (avec leurs raids, en cascade), persos et persos ignorés
DELETE FROM "groups" WHERE "game" <> 'forever';--> statement-breakpoint
DELETE FROM "characters" WHERE "game" <> 'forever';--> statement-breakpoint
DELETE FROM "addon_ignored" WHERE "game" <> 'forever';--> statement-breakpoint
-- Consommables : plus personne n'est compté sans avoir accepté ; les quantités déjà relevées sont effacées
UPDATE "characters" SET "consumables" = '{}'::jsonb, "consumables_at" = NULL;--> statement-breakpoint
UPDATE "raid_logs" SET "consumable_call" = NULL;--> statement-breakpoint
ALTER TABLE "characters" ADD CONSTRAINT "characters_game" CHECK ("characters"."game" = 'forever');--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_game" CHECK ("groups"."game" = 'forever');