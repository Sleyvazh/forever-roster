import { eq, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { groups } from "./db/schema";
import { badRequest, forbidden, HttpError, notFound, parse } from "./lib/http";
import { PLACEHOLDER_REFUSED } from "./lib/placeholders";
import { N } from "./lib/i18n";
import { postSummary } from "./lib/raid-summaries";
import { wclFor } from "./lib/wcl";

/**
 * /logs sur Discord (podium Warcraft Logs, 30/11/2026). La guilde : celle du salon s'il est lié, sinon la seule guilde
 * du site liée à ce serveur Discord (le salon des logs n'a pas besoin d'être lié). Il faut un compte lié et membre ;
 * les droits sont ceux du site (officiers, ou créateur du raid rattaché).
 */

const snowflake = z.string().regex(/^\d{5,25}$/);
const body = z.object({ guildId: snowflake, channelId: snowflake, discordUserId: snowflake, link: z.string().min(1).max(500) });

type Helpers = {
  linkedMember(discordUserId: string, groupId: string): Promise<{ user: { id: string; displayName: string; placeholder: boolean } | null; role: "owner" | "officer" | "member" | null }>;
  groupForChannel(guildId: string, channelId: string): Promise<typeof groups.$inferSelect>;
};

export function logsRoutes(app: FastifyInstance, db: Db, cfg: Config, h: Helpers, ctx: { cfg: Config; fetch: typeof fetch }) {
  async function guildOf(guildId: string, channelId: string) {
    try { return await h.groupForChannel(guildId, channelId); }
    catch (e) {
      if (!(e instanceof HttpError) || e.status !== 404) throw e;
      const all = await db.select().from(groups).where(or(
        eq(groups.discordGuildId, guildId), eq(groups.outingsGuildId, guildId), eq(groups.pollsGuildId, guildId),
        eq(groups.ordersGuildId, guildId),
      ));
      if (all.length === 1) return all[0]!;
      if (all.length > 1) throw badRequest(N("Plusieurs guildes du site sont liées à ce serveur Discord : tape /logs dans un salon lié à ta guilde."));
      throw e;
    }
  }

  app.post("/internal/discord/logs", async (req) => {
    const b = parse(body, req.body);
    const g = await guildOf(b.guildId, b.channelId);
    const { user, role } = await h.linkedMember(b.discordUserId, g.id);
    if (!user) throw forbidden(N("Lie d'abord ton compte Discord au site (Compte & sécurité)."));
    if (!role) throw notFound(N("Tu n'es pas membre de cette guilde."));
    if (user.placeholder) throw forbidden(PLACEHOLDER_REFUSED);
    const { view } = await postSummary(db, cfg, wclFor(ctx), null, { group: g, role, userId: user.id, link: b.link });
    return { summary: view };
  });
}
