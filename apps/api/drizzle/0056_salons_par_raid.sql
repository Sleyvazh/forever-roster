-- Salon à part des raids récurrents retiré (11/12/2026) : leurs annonces sont effacées (file discord_deletions) puis
-- republiées par la relève ; les salons eux-mêmes restent sur Discord (Flo les supprime à la main).
INSERT INTO "discord_deletions" ("channel_id", "message_id") SELECT r."discord_channel_id", r."discord_message_id" FROM "raids" r JOIN "raid_templates" t ON t."id" = r."template_id" WHERE r."discord_message_id" IS NOT NULL AND r."discord_channel_id" = t."discord_channel_id";--> statement-breakpoint
UPDATE "raids" r SET "discord_channel_id" = NULL, "discord_message_id" = NULL, "discord_synced_at" = NULL FROM "raid_templates" t WHERE t."id" = r."template_id" AND r."discord_channel_id" = t."discord_channel_id";--> statement-breakpoint
DROP INDEX "raid_templates_discord_channel_uq";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_guild_id";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_channel_id";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_link_code_hash";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_link_code_expires_at";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_rename";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_channel_name";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_rename_error";