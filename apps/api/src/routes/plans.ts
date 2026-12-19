import {
  dpsType, journalBosses, PLAN_LIMITS, PLAN_ROLES, sanitizePlans, sanitizePositions, stampPlanVersions,
  type PlanPerson, type PlanPosition, type RaidPlans,
} from "@forever/game-data";
import { and, asc, count, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/client";
import { z } from "zod";
import { characters, groupCharacters, planTemplates, raids } from "../db/schema";
import { audit } from "../lib/audit";
import { bus } from "../lib/events";
import { membership, requireRole } from "../lib/groups";
import { canEditHeals, healPeople } from "../lib/heals";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/http";
import { journalRaidOf } from "../lib/journal";
import { currentUser, requireAuth } from "../lib/session";

/**
 * Plan de salle des boss du Journal (addon 1.12.0) : onglet « Plan » de la fiche d'un boss, dans la Préparation du raid.
 * Lecture pour les membres ; modification par ceux qui préparent le raid (officiers et créateur du raid, comme le plan des
 * soins) ; modèles nommés, positions sans persos (enregistrer et supprimer : officiers).
 */
const rid = z.object({ id: z.uuid(), raidId: z.uuid() });
const gid = z.object({ id: z.uuid() });
const tid = z.object({ id: z.uuid(), tid: z.uuid() });
const positionInput = z.object({
  marker: z.int().min(1).max(8),
  name: z.string().max(200),
  role: z.enum(PLAN_ROLES),
  x: z.number(),
  y: z.number(),
  characterIds: z.array(z.uuid()).max(40),
});
const plansInput = z.object({
  plans: z.object({
    bosses: z.array(z.object({ boss: z.string().trim().min(1).max(80), version: z.number().optional(), positions: z.array(positionInput).max(20) })).max(40),
    updatedAt: z.string().max(40).nullable().optional(),
  }),
  base: z.string().max(40).nullable(),
});
const templateInput = z.object({ name: z.string().trim().min(1).max(60), positions: z.array(positionInput).max(20) });

/** Modèle : positions nettoyées, sans persos. */
const templatePositions = (list: PlanPosition[]) => sanitizePositions(list).map(p => ({ ...p, characterIds: [] }));
const ROLE: Record<string, PlanPerson["role"]> = { Tank: "tank", Heal: "heal", DPS: "dps" };

/** Écrit les plans d'un raid si ceux en base sont encore à la version `base` ; false sinon (un autre a écrit entre-temps). */
export async function writePlans(db: Db, raidId: string, base: string | null, plans: RaidPlans, now = new Date()): Promise<boolean> {
  const rows = await db.update(raids).set({ plans, updatedAt: now })
    // La vérification et l'écriture en une seule requête : deux officiers partis de la même base ne passent pas tous les deux
    .where(and(eq(raids.id, raidId), sql`${raids.plans}->>'updatedAt' IS NOT DISTINCT FROM ${base}`)).returning({ id: raids.id });
  return rows.length > 0;
}

export async function planRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  async function loadRaid(groupId: string, raidId: string) {
    const [r] = await db.select({ id: raids.id, groupId: raids.groupId, name: raids.name, prep: raids.prep, plans: raids.plans, slots: raids.slots, createdBy: raids.createdBy })
      .from(raids).where(and(eq(raids.id, raidId), eq(raids.groupId, groupId)));
    if (!r) throw notFound("Raid introuvable.");
    return r;
  }
  const groupChars = (groupId: string) => db.select({ id: characters.id, name: characters.name, cls: characters.cls }).from(groupCharacters)
    .innerJoin(characters, eq(characters.id, groupCharacters.characterId)).where(eq(groupCharacters.groupId, groupId)).orderBy(asc(characters.name));
  /** Persos qui ont quitté le groupe : retirés des positions, comme dans les fiches de boss. */
  const withoutStrangers = (p: RaidPlans, inGroup: Set<string>): RaidPlans =>
    ({ updatedAt: p.updatedAt, bosses: p.bosses.map(b => ({ ...b, positions: b.positions.map(x => ({ ...x, characterIds: x.characterIds.filter(id => inGroup.has(id)) })) })) });

  app.get("/:id/raids/:raidId/plans", async (req) => {
    const u = currentUser(req);
    const p = parse(rid, req.params);
    const role = await membership(db, p.id, u.id);
    const r = await loadRaid(p.id, p.raidId);
    const raid = journalRaidOf(r);
    const chars = await groupChars(p.id);
    // Compo du raid (sinon les inscrits qui viennent), persos seulement : les invités Discord n'ont pas de place dans le plan
    const { people } = await healPeople(db, r);
    return {
      plans: withoutStrangers(r.plans, new Set(chars.map(c => c.id))),
      canEdit: canEditHeals(role, r, u.id), officer: role !== "member",
      raid, bosses: raid ? journalBosses(raid).map(b => ({ key: b.key, name: b.name })) : [],
      people: people.flatMap(x => (x.characterId
        ? [{ characterId: x.characterId, name: x.name, cls: x.cls, role: x.role ? ROLE[x.role] ?? null : null, dps: dpsType(x.cls, x.spec) }] : [])),
      characters: chars,
    };
  });

  app.put("/:id/raids/:raidId/plans", async (req) => {
    const u = currentUser(req);
    const p = parse(rid, req.params);
    const role = await membership(db, p.id, u.id);
    const r = await loadRaid(p.id, p.raidId);
    if (!canEditHeals(role, r, u.id)) throw forbidden("Réservé aux officiers et au créateur du raid.");
    const body = parse(plansInput, req.body);
    if ((body.base ?? null) !== (r.plans.updatedAt ?? null)) throw conflict("Un autre officier a modifié le plan : recharge.");
    const raid = journalRaidOf(r);
    const catalogue = new Set(raid ? journalBosses(raid).map(b => b.key) : []);
    if (body.plans.bosses.some(b => !catalogue.has(b.boss))) throw badRequest("Ce boss n'est pas dans le Journal de ce raid.");
    const inGroup = new Set((await groupChars(p.id)).map(c => c.id));
    if (body.plans.bosses.some(b => b.positions.some(x => x.characterIds.some(id => !inGroup.has(id))))) throw badRequest("Un perso du plan n'est pas dans la guilde.");
    const next = sanitizePlans({ bosses: body.plans.bosses.map(b => ({ boss: b.boss, version: b.version ?? 0, positions: b.positions })), updatedAt: null });
    const now = new Date();
    const plans: RaidPlans = { ...stampPlanVersions(r.plans, next, Math.floor(now.getTime() / 1000)), updatedAt: now.toISOString() };
    if (!await writePlans(db, r.id, body.base ?? null, plans, now)) throw conflict("Un autre officier a modifié le plan : recharge.");
    bus.group({ t: "raid", g: p.id, r: r.id });
    return { plans };
  });

  app.get("/:id/plan-templates", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await membership(db, id, u.id);
    const rows = await db.select({ id: planTemplates.id, name: planTemplates.name, positions: planTemplates.positions, updatedAt: planTemplates.updatedAt })
      .from(planTemplates).where(eq(planTemplates.groupId, id)).orderBy(asc(planTemplates.name));
    return { templates: rows.map(t => ({ ...t, updatedAt: t.updatedAt.toISOString() })) };
  });

  app.post("/:id/plan-templates", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    await requireRole(db, id, u.id, "officer");
    const body = parse(templateInput, req.body);
    const [same] = await db.select({ id: planTemplates.id }).from(planTemplates).where(and(eq(planTemplates.groupId, id), eq(planTemplates.name, body.name)));
    if (!same) {
      const [{ n }] = await db.select({ n: count() }).from(planTemplates).where(eq(planTemplates.groupId, id)) as [{ n: number }];
      if (n >= PLAN_LIMITS.templates) throw badRequest("{v} modèles au plus.", { v: PLAN_LIMITS.templates });
    }
    const values = { groupId: id, name: body.name, positions: templatePositions(body.positions), updatedBy: u.id, updatedAt: new Date() };
    const [t] = same
      ? await db.update(planTemplates).set(values).where(eq(planTemplates.id, same.id)).returning({ id: planTemplates.id, name: planTemplates.name })
      : await db.insert(planTemplates).values(values).returning({ id: planTemplates.id, name: planTemplates.name });
    await audit(db, req, "plan_template_saved", { userId: u.id, groupId: id, meta: { templateId: t!.id, name: t!.name } });
    return { template: t };
  });

  app.delete("/:id/plan-templates/:tid", async (req) => {
    const u = currentUser(req);
    const p = parse(tid, req.params);
    await requireRole(db, p.id, u.id, "officer");
    const [t] = await db.delete(planTemplates).where(and(eq(planTemplates.id, p.tid), eq(planTemplates.groupId, p.id))).returning({ id: planTemplates.id, name: planTemplates.name });
    if (!t) throw notFound("Modèle introuvable.");
    await audit(db, req, "plan_template_deleted", { userId: u.id, groupId: p.id, meta: { templateId: t.id, name: t.name } });
    return { ok: true };
  });
}
