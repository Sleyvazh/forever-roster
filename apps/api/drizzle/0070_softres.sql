CREATE TABLE "softres_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"raid_id" uuid NOT NULL,
	"character_id" uuid,
	"name" text NOT NULL,
	"cls" text DEFAULT '' NOT NULL,
	"item_id" integer NOT NULL,
	"item_name" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "raids" ADD COLUMN "softres" jsonb;--> statement-breakpoint
ALTER TABLE "softres_entries" ADD CONSTRAINT "softres_entries_raid_id_raids_id_fk" FOREIGN KEY ("raid_id") REFERENCES "public"."raids"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "softres_entries" ADD CONSTRAINT "softres_entries_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "softres_entries_raid_idx" ON "softres_entries" USING btree ("raid_id");--> statement-breakpoint
CREATE INDEX "softres_entries_char_idx" ON "softres_entries" USING btree ("character_id");