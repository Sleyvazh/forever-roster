CREATE TABLE "loot_receivers" (
	"raid_id" uuid NOT NULL,
	"item_id" integer NOT NULL,
	"at" integer NOT NULL,
	"recipient" text NOT NULL,
	"character_id" uuid NOT NULL,
	"created_by" uuid,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loot_receivers_raid_id_item_id_at_recipient_pk" PRIMARY KEY("raid_id","item_id","at","recipient")
);
--> statement-breakpoint
ALTER TABLE "loot_receivers" ADD CONSTRAINT "loot_receivers_raid_id_raids_id_fk" FOREIGN KEY ("raid_id") REFERENCES "public"."raids"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loot_receivers" ADD CONSTRAINT "loot_receivers_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loot_receivers" ADD CONSTRAINT "loot_receivers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;