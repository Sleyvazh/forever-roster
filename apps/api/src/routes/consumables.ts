import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { groupMembers, groups } from "../db/schema";
import { audit } from "../lib/audit";
import { clearCounts } from "../lib/consumables";
import { bus } from "../lib/events";
import { membership, requireRole } from "../lib/groups";
import { parse } from "../lib/http";
import { currentUser, requireAuth } from "../lib/session";

/**
 * Suivi des consommables par l'addon (08/12/2026) : réglage de la guilde (officiers), coupé d'office, et accord de
 * chaque membre (lib/consumables.ts). Couper efface ce qui a été compté dans la guilde ; retirer son accord efface ce
 * qui a été compté pour soi. Les accords restent quand le suivi est coupé : c'est le choix du joueur.
 */

const gid = z.object({ id: z.uuid() });

export async function consumablesRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  async function view(groupId: string, userId: string) {
    const role = await membership(db, groupId, userId);
    const [g] = await db.select({ tracking: groups.consumablesTracking }).from(groups).where(eq(groups.id, groupId));
    const members = await db.select({ userId: groupMembers.userId, consent: groupMembers.consumablesConsent }).from(groupMembers).where(eq(groupMembers.groupId, groupId));
    const consent = members.find(m => m.userId === userId)?.consent ?? null;
    return {
      tracking: !!g?.tracking, consent,
      ...(role !== "member" && { counts: {
        accepted: members.filter(m => m.consent === true).length,
        refused: members.filter(m => m.consent === false).length,
        pending: members.filter(m => m.consent === null).length,
      } }),
    };
  }

  app.get("/:id/consumables", async (req) => {
    const u = currentUser(req);
    return view(parse(gid, req.params).id, u.id);
  });

  /** Officiers : allumer ou couper le suivi (couper efface les quantités et les appels de la guilde). */
  app.put("/:id/consumables", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const { tracking } = parse(z.object({ tracking: z.boolean() }), req.body);
    await requireRole(db, id, u.id, "officer");
    const [before] = await db.select({ tracking: groups.consumablesTracking }).from(groups).where(eq(groups.id, id));
    if (before?.tracking !== tracking) {
      await db.transaction(async tx => {
        await tx.update(groups).set({ consumablesTracking: tracking }).where(eq(groups.id, id));
        if (!tracking) await clearCounts(tx, id);
      });
      await audit(db, req, "group_consumables", { userId: u.id, groupId: id, meta: { tracking } });
      bus.group({ t: "group", g: id });
    }
    return view(id, u.id);
  });

  /** Membre : accepter ou refuser que son addon compte ses consommables pour cette guilde (refuser efface ce qui l'a été). */
  app.put("/:id/consumables/consent", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const { consent } = parse(z.object({ consent: z.boolean() }), req.body);
    await membership(db, id, u.id);
    const [g] = await db.select({ name: groups.name }).from(groups).where(eq(groups.id, id));
    await db.transaction(async tx => {
      await tx.update(groupMembers).set({ consumablesConsent: consent }).where(and(eq(groupMembers.groupId, id), eq(groupMembers.userId, u.id)));
      if (!consent) await clearCounts(tx, id, u.id);
    });
    // Journal du compte seulement : les officiers ne voient que le décompte des réponses, pas qui a répondu quoi
    await audit(db, req, "consumables_consent", { userId: u.id, meta: { group: g?.name ?? "", consent } });
    bus.group({ t: "group", g: id });
    return view(id, u.id);
  });
}

/** Compte : mes guildes, leur réglage et mon accord (`GET /api/account/consumables`). */
export async function accountConsumablesRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);
  app.get("/consumables", async (req) => {
    const u = currentUser(req);
    const rows = await db.select({ id: groups.id, name: groups.name, tracking: groups.consumablesTracking, consent: groupMembers.consumablesConsent })
      .from(groupMembers).innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(and(eq(groupMembers.userId, u.id), eq(groups.game, "forever"))).orderBy(asc(groups.name));
    return { groups: rows };
  });
}
