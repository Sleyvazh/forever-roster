import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { characters, groups } from "../db/schema";
import { audit } from "../lib/audit";
import { bus } from "../lib/events";
import { membership, requireRole } from "../lib/groups";
import { conflict, notFound, parse } from "../lib/http";
import { N } from "../lib/i18n";
import { characterPvpView, pvpPage, setMyPvp, setPvp } from "../lib/pvp";
import { currentUser, requireAuth } from "../lib/session";
import { canSee } from "../lib/visibility";

/** Suivi JcJ de la Taverne (01/01/2027) : réglage de la guilde (officiers), réglage de chaque joueur, fiche d'un perso. Voir lib/pvp.ts. */

const idParam = z.object({ id: z.uuid() });

export async function groupPvpRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  app.get("/:id/pvp", async req => {
    const u = currentUser(req);
    const { id } = parse(idParam, req.params);
    return pvpPage(db, id, u.id, await membership(db, id, u.id));
  });

  /** Officiers : ouvrir ou fermer pour la guilde ; redire l'état actuel ne change rien. */
  app.put("/:id/pvp", async req => {
    const u = currentUser(req);
    const { id } = parse(idParam, req.params);
    const { open } = parse(z.object({ open: z.boolean() }), req.body);
    const role = await requireRole(db, id, u.id, "officer");
    const [g] = await db.select({ tavern: groups.tavernEnabled }).from(groups).where(eq(groups.id, id));
    if (open && !g?.tavern) throw conflict(N("La Taverne est coupée : allume-la avant d'ouvrir le JcJ."));
    if (await setPvp(db, id, open)) {
      await audit(db, req, "group_pvp", { userId: u.id, groupId: id, meta: { open } });
      bus.group({ t: "group", g: id });
    }
    return pvpPage(db, id, u.id, role);
  });

  /** Joueur : activer, arrêter (efface ses parties), montrer ou cacher ses persos à la guilde. */
  app.put("/:id/pvp/me", async req => {
    const u = currentUser(req);
    const { id } = parse(idParam, req.params);
    const set = parse(z.object({ on: z.boolean().optional(), visible: z.boolean().optional() }), req.body);
    const role = await membership(db, id, u.id);
    const [g] = await db.select({ name: groups.name, tavern: groups.tavernEnabled, open: groups.pvpEnabled }).from(groups).where(eq(groups.id, id));
    // Arrêter reste possible à tout moment ; le reste demande un JcJ ouvert
    if (set.on !== false && !(g?.tavern && g.open)) throw conflict(N("Le JcJ n'est pas ouvert dans cette guilde."));
    if (await setMyPvp(db, id, u.id, set)) {
      // Journal du compte seulement : la guilde n'a pas à savoir qui l'a activé sans le montrer
      await audit(db, req, "pvp_tracking", { userId: u.id, meta: { group: g?.name ?? "", on: !!set.on } });
    }
    bus.group({ t: "group", g: id });
    return pvpPage(db, id, u.id, role);
  });
}

export async function characterPvpRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  app.get("/:id/pvp", async req => {
    const u = currentUser(req);
    const { id } = parse(idParam, req.params);
    const [c] = await db.select({ userId: characters.userId }).from(characters).where(eq(characters.id, id));
    if (!c || !(await canSee(db, u.id, c.userId))) throw notFound("Personnage introuvable.");
    return characterPvpView(db, id, c.userId === u.id);
  });
}
