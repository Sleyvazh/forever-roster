-- Un salon Discord par raid (11/12/2026) ; le salon à part des raids récurrents est retiré : ses annonces sont
-- effacées (file discord_deletions) puis republiées par la relève ; les salons eux-mêmes restent sur Discord (Flo les
-- supprime à la main). Les annonces à venir sont réécrites au nouveau format.
INSERT INTO "discord_deletions" ("channel_id", "message_id") SELECT r."discord_channel_id", r."discord_message_id" FROM "raids" r JOIN "raid_templates" t ON t."id" = r."template_id" WHERE r."discord_message_id" IS NOT NULL AND r."discord_channel_id" = t."discord_channel_id";--> statement-breakpoint
UPDATE "raids" r SET "discord_channel_id" = NULL, "discord_message_id" = NULL, "discord_synced_at" = NULL FROM "raid_templates" t WHERE t."id" = r."template_id" AND r."discord_channel_id" = t."discord_channel_id";--> statement-breakpoint
-- Nouvelle annonce : les raids à venir déjà publiés sont réécrits au nouveau format par la relève
UPDATE "raids" SET "discord_changed_at" = now() WHERE "discord_message_id" IS NOT NULL AND ("scheduled_at" IS NULL OR "scheduled_at" > now() - interval '12 hours');--> statement-breakpoint
CREATE TABLE "raid_channels" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"raid_id" uuid,
	"guild_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"name" text NOT NULL,
	"notice_channel_id" text,
	"notice_message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "raid_templates_discord_channel_uq";--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "one_channel_per_raid" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "raid_channel_error" text;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "raid_channel_retry_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "raid_channels" ADD CONSTRAINT "raid_channels_raid_id_raids_id_fk" FOREIGN KEY ("raid_id") REFERENCES "public"."raids"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "raid_channels_raid_uq" ON "raid_channels" USING btree ("raid_id") WHERE "raid_channels"."raid_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "raid_channels_channel_uq" ON "raid_channels" USING btree ("channel_id");--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_guild_id";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_channel_id";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_link_code_hash";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_link_code_expires_at";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_rename";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_channel_name";--> statement-breakpoint
ALTER TABLE "raid_templates" DROP COLUMN "discord_rename_error";--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_raid_channel_error_chk" CHECK ("groups"."raid_channel_error" is null or "groups"."raid_channel_error" in ('permission', 'full', 'missing', 'other'));