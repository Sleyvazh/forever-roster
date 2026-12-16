-- Compte sans connexion (16/12/2026) : un officier lie un inscrit Discord sans compte à un compte sans identifiants, repris plus tard par le joueur.
ALTER TABLE "users" DROP CONSTRAINT "users_login_method";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "placeholder" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "placeholder_by" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "placeholder_by_name" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_placeholder_by_users_id_fk" FOREIGN KEY ("placeholder_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_login_method" CHECK ("users"."password_hash" IS NOT NULL OR "users"."battlenet_id" IS NOT NULL OR ("users"."placeholder" AND "users"."discord_id" IS NOT NULL));