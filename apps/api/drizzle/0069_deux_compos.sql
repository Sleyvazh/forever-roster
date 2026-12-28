ALTER TABLE "raid_logs" ADD COLUMN "comp" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "raid_logs" DROP CONSTRAINT "raid_logs_pkey";--> statement-breakpoint
ALTER TABLE "raid_logs" ADD CONSTRAINT "raid_logs_raid_id_comp_pk" PRIMARY KEY("raid_id","comp");--> statement-breakpoint
ALTER TABLE "manual_loot" ADD COLUMN "comp" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "manual_presence" ADD COLUMN "comp" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "raid_templates" ADD COLUMN "comps" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "raids" ADD COLUMN "comps" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "raids" ADD COLUMN "holds" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "raids" ADD CONSTRAINT "raids_comps_chk" CHECK ("raids"."comps" = 1 or ("raids"."comps" = 2 and "raids"."size" = 10));
