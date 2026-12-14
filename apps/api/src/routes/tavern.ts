import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../lib/audit";
import { bus } from "../lib/events";
import { requireRole } from "../lib/groups";
import { parse } from "../lib/http";
import { currentUser, requireAuth } from "../lib/session";
import { newSeason, setTavern, tavernPage } from "../lib/tavern";

/** Taverne (14/12/2026) : la page (membres), le réglage et les nouvelles saisons (officiers). Voir lib/tavern.ts. */

const gid = z.object({ id: z.uuid() });
const seasonQuery = z.object({ season: z.coerce.number().int().min(1).optional() });

export async function tavernRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  app.get("/:id/tavern", async req => {
    const u = currentUser(req);
    const { season } = parse(seasonQuery, req.query);
    return tavernPage(db, parse(gid, req.params).id, u.id, new Date(), season);
  });

  /** Officiers : allumer ou couper la Taverne ; redire l'état actuel ne change rien. */
  app.put("/:id/tavern", async req => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    await requireRole(db, id, u.id, "officer");
    if (await setTavern(db, id, u.id, enabled)) {
      await audit(db, req, "group_tavern", { userId: u.id, groupId: id, meta: { enabled } });
      bus.group({ t: "group", g: id });
    }
    return tavernPage(db, id, u.id, new Date());
  });

  /** Officiers : nouvelle saison, tout le monde repart à 1 000 jetons ; la saison passée reste lisible. */
  app.post("/:id/tavern/seasons", async req => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const { number } = await newSeason(db, id, u.id);
    await audit(db, req, "tavern_season", { userId: u.id, groupId: id, meta: { number } });
    bus.group({ t: "group", g: id });
    return tavernPage(db, id, u.id, new Date());
  });
}
