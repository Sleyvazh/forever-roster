CREATE TABLE "character_pvp" (
	"character_id" uuid NOT NULL,
	"season" integer NOT NULL,
	"level" smallint NOT NULL,
	"total" integer NOT NULL,
	"cap" smallint NOT NULL,
	"max" smallint NOT NULL,
	"steps" jsonb NOT NULL,
	"ups" jsonb NOT NULL,
	"left_games" integer NOT NULL,
	"maps" jsonb NOT NULL,
	"names" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_pvp_character_id_season_pk" PRIMARY KEY("character_id","season")
);
--> statement-breakpoint
CREATE TABLE "character_pvp_games" (
	"character_id" uuid NOT NULL,
	"at" bigint NOT NULL,
	"season" integer NOT NULL,
	"map" integer NOT NULL,
	"result" text NOT NULL,
	"duration" integer,
	"wait" integer,
	"points" integer,
	"honor" integer,
	"kills" integer,
	"deaths" integer,
	"damage" integer,
	"healing" integer,
	"cap" boolean DEFAULT false NOT NULL,
	CONSTRAINT "character_pvp_games_character_id_at_pk" PRIMARY KEY("character_id","at"),
	CONSTRAINT "character_pvp_games_result_chk" CHECK ("character_pvp_games"."result" in ('w', 'l', 'd', 'q'))
);
--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "pvp_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "pvp_visible" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "pvp_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "character_pvp" ADD CONSTRAINT "character_pvp_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_pvp_games" ADD CONSTRAINT "character_pvp_games_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;