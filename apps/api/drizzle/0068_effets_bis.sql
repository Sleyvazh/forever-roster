CREATE TABLE "bis_effect_ratings" (
	"user_id" uuid NOT NULL,
	"profile" text NOT NULL,
	"item_id" integer NOT NULL,
	"rating" smallint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bis_effect_ratings_user_id_profile_item_id_pk" PRIMARY KEY("user_id","profile","item_id"),
	CONSTRAINT "bis_effect_ratings_rating_chk" CHECK ("bis_effect_ratings"."rating" IN (0, 1, 2))
);
--> statement-breakpoint
ALTER TABLE "bis_effect_ratings" ADD CONSTRAINT "bis_effect_ratings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;