-- Plan des soins (addon 1.8.0, 12/12/2026) : plan de base et plans propres aux boss, à côté de la préparation du raid ;
-- modèles nommés par groupe (20 au plus).
CREATE TABLE "heal_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"heals" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "raids" ADD COLUMN "heals" jsonb DEFAULT '{"base":{"lines":[],"version":0},"bosses":[],"updatedAt":null}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "heal_templates" ADD CONSTRAINT "heal_templates_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "heal_templates" ADD CONSTRAINT "heal_templates_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "heal_templates_group_name_uq" ON "heal_templates" USING btree ("group_id","name");