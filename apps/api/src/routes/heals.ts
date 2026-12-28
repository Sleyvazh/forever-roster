import { bossKey, DISPELS, HEAL_LIMITS, knownBosses, lineKey, RAID_INSTANCES, raidGroupsOf, sanitizeHeals, specDef, stampVersions, type HealPerson, type RaidHeals } from "@forever/game-data";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { characters, groupCharacters, healTemplates, raids, raidSignups } from "../db/schema";
import { audit } from "../lib/audit";
import { bus } from "../lib/events";
import { membership, requireRole } from "../lib/groups";
import { canEditHeals, healPeople, withoutStrangers } from "../lib/heals";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/http";
import { currentUser, requireAuth } from "../lib/session";

/**
 * Plan des soins (addon 1.8.0) : onglet « Soins » de la page du raid. Lecture pour les membres ; modification par les
 * officiers et le créateur du raid ; modèles nommés (enregistrer et supprimer : officiers).
 */
const rid = z.object({ id: z.uuid(), raidId: z.uuid() });
const tid = z.object({ id: z.uuid(), tid: z.uuid() });
const planInput = z.object({
  version: z.number().optional(),
  lines: z.array(z.object({
    characterId: z.uuid().nullable(),
    guest: z.string().max(HEAL_LIMITS.guest).nullable(),
    cls: z.string().max(20),
    tanks: z.array(z.string().max(60)).max(20),
    groups: z.array(z.int()).max(16),
    dispels: z.array(z.enum(DISPELS)).max(8),
    note: z.string().max(400),
    dispelOnly: z.boolean(),
  })).max(60),
});
const healsInput = z.object({
  heals: z.object({
    base: planInput,
    bosses: z.array(z.object({ name: z.string().trim().min(1).max(60), plan: planInput })).max(60),
    updatedAt: z.string().max(40).nullable().optional(),
  }),
  base: z.string().max(40).nullable(),
});
const plan = (p: z.infer<typeof planInput>) => ({ version: p.version ?? 0, lines: p.lines.map(l => ({ ...l, note: l.note.trim() })) });

export async function healRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  async function loadRaid(groupId: string, raidId: string) {
    const [r] = await db.select({ id: raids.id, groupId: raids.groupId, name: raids.name, size: raids.size, comps: raids.comps, prep: raids.prep, heals: raids.heals, slots: raids.slots, createdBy: raids.createdBy })
      .from(raids).where(and(eq(raids.id, raidId), eq(raids.groupId, groupId)));
    if (!r) throw notFound("Raid introuvable.");
    return r;
  }
  const groupChars = async (groupId: string) => new Set((await db.select({ id: groupCharacters.characterId }).from(groupCharacters).where(eq(groupCharacters.groupId, groupId))).map(c => c.id));

  async function planOthers(h: RaidHeals, present: Set<string>): Promise<HealPerson[]> {
    const lines = [h.base, ...h.bosses.map(b => b.plan)].flatMap(x => x.lines);
    const keys = [...new Set(lines.flatMap(l => [lineKey(l), ...l.tanks]))].filter(k => !present.has(k));
    const ids = keys.filter(k => !k.startsWith("guest:"));
    const chars = ids.length ? await db.select({ id: characters.id, name: characters.name, cls: characters.cls, spec1: characters.spec1 }).from(characters).where(inArray(characters.id, ids)) : [];
    return keys.flatMap((k): HealPerson[] => {
      if (k.startsWith("guest:")) {
        const cls = lines.find(l => lineKey(l) === k)?.cls ?? "";
        return [{ key: k, characterId: null, guest: k.slice(6), name: k.slice(6), cls, spec: "", role: null, group: null }];
      }
      const c = chars.find(x => x.id === k);
      return c ? [{ key: k, characterId: c.id, guest: null, name: c.name, cls: c.cls, spec: c.spec1, role: specDef(c.cls, c.spec1)?.role ?? null, group: null }] : [];
    });
  }

  app.get("/:id/raids/:raidId/heals", async (req) => {
    const u = currentUser(req);
    const p = parse(rid, req.params);
    const role = await membership(db, p.id, u.id);
    const r = await loadRaid(p.id, p.raidId);
    const { people, tanks } = await healPeople(db, r);
    // Boss : ceux de l'instance de la préparation, puis ceux ajoutés à la main dans les fiches, puis ceux qui n'ont plus que leur plan
    const names: string[] = [];
    for (const n of [...knownBosses(r.prep.instance).map(b => b.name), ...r.prep.bosses.map(b => b.name), ...r.heals.bosses.map(b => b.name)]) {
      if (!names.some(x => bossKey(x) === bossKey(n))) names.push(n);
    }
    // Joueurs du plan qui ne sont pas (ou plus) dans la compo : leur nom et leur classe, pour les lignes « ne vient pas ce soir »
    const heals = withoutStrangers(r.heals, await groupChars(p.id));
    const others = await planOthers(heals, new Set(people.map(x => x.key)));
    const templates = await db.select({ id: healTemplates.id, name: healTemplates.name, updatedAt: healTemplates.updatedAt }).from(healTemplates)
      .where(eq(healTemplates.groupId, p.id)).orderBy(asc(healTemplates.name));
    return {
      heals, canEdit: canEditHeals(role, r, u.id), officer: role !== "member",
      people, others, tanks, groups: raidGroupsOf(r), comps: r.comps, size: r.size,
      instance: RAID_INSTANCES.find(i => i.key === r.prep.instance)?.name ?? null, bosses: names,
      templates: templates.map(t => ({ id: t.id, name: t.name, updatedAt: t.updatedAt.toISOString() })),
    };
  });

  app.put("/:id/raids/:raidId/heals", async (req) => {
    const u = currentUser(req);
    const p = parse(rid, req.params);
    const role = await membership(db, p.id, u.id);
    const r = await loadRaid(p.id, p.raidId);
    if (!canEditHeals(role, r, u.id)) throw forbidden("Réservé aux officiers et au créateur du raid.");
    const body = parse(healsInput, req.body);
    if ((body.base ?? null) !== (r.heals.updatedAt ?? null)) throw conflict("Un autre officier a modifié le plan : recharge.");
    // Persos hors du groupe écartés ; un invité Discord est gardé s'il est inscrit à ce raid ou déjà dans le plan
    const inGroup = await groupChars(p.id);
    const signed = new Set((await db.select({ name: raidSignups.displayName }).from(raidSignups).where(eq(raidSignups.raidId, r.id))).map(s => s.name.trim()));
    const known = new Set([r.heals.base, ...r.heals.bosses.map(b => b.plan)].flatMap(x => x.lines).map(l => l.guest).filter(Boolean));
    const guestOk = (g: string | null) => !!g && (signed.has(g.trim()) || known.has(g.trim()));
    const keep = (k: string) => (k.startsWith("guest:") ? guestOk(k.slice(6)) : inGroup.has(k));
    const filter = (x: ReturnType<typeof plan>) => ({ version: x.version, lines: x.lines
      .filter(l => (l.characterId ? inGroup.has(l.characterId) : guestOk(l.guest)))
      .map(l => ({ ...l, guest: l.characterId ? null : l.guest, tanks: l.tanks.filter(keep) })) });
    const next = sanitizeHeals({ base: filter(plan(body.heals.base)), bosses: body.heals.bosses.map(b => ({ name: b.name, plan: filter(plan(b.plan)) })), updatedAt: null });
    const now = new Date();
    const heals: RaidHeals = { ...stampVersions(r.heals, next, Math.floor(now.getTime() / 1000)), updatedAt: now.toISOString() };
    await db.update(raids).set({ heals, updatedAt: now }).where(eq(raids.id, r.id));
    bus.group({ t: "raid", g: p.id, r: r.id });
    return { heals };
  });

  app.get("/:id/heal-templates/:tid", async (req) => {
    const u = currentUser(req);
    const p = parse(tid, req.params);
    await membership(db, p.id, u.id);
    const [t] = await db.select({ id: healTemplates.id, name: healTemplates.name, heals: healTemplates.heals }).from(healTemplates)
      .where(and(eq(healTemplates.id, p.tid), eq(healTemplates.groupId, p.id)));
    if (!t) throw notFound("Modèle introuvable.");
    return { template: t };
  });

  app.post("/:id/heal-templates", async (req) => {
    const u = currentUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    await requireRole(db, id, u.id, "officer");
    const body = parse(z.object({ name: z.string().trim().min(1).max(60), raidId: z.uuid() }), req.body);
    const r = await loadRaid(id, body.raidId);
    const [same] = await db.select({ id: healTemplates.id }).from(healTemplates).where(and(eq(healTemplates.groupId, id), eq(healTemplates.name, body.name)));
    if (!same) {
      const [{ n }] = await db.select({ n: count() }).from(healTemplates).where(eq(healTemplates.groupId, id)) as [{ n: number }];
      if (n >= HEAL_LIMITS.templates) throw badRequest("{v} modèles au plus.", { v: HEAL_LIMITS.templates });
    }
    const values = { groupId: id, name: body.name, heals: r.heals, updatedBy: u.id, updatedAt: new Date() };
    const [t] = same
      ? await db.update(healTemplates).set(values).where(eq(healTemplates.id, same.id)).returning({ id: healTemplates.id, name: healTemplates.name })
      : await db.insert(healTemplates).values(values).returning({ id: healTemplates.id, name: healTemplates.name });
    await audit(db, req, "heal_template_saved", { userId: u.id, groupId: id, meta: { templateId: t!.id, name: t!.name, raidId: r.id } });
    bus.group({ t: "raid", g: id, r: r.id });
    return { template: t };
  });

  app.delete("/:id/heal-templates/:tid", async (req) => {
    const u = currentUser(req);
    const p = parse(tid, req.params);
    await requireRole(db, p.id, u.id, "officer");
    const [t] = await db.delete(healTemplates).where(and(eq(healTemplates.id, p.tid), eq(healTemplates.groupId, p.id))).returning({ id: healTemplates.id, name: healTemplates.name });
    if (!t) throw notFound("Modèle introuvable.");
    await audit(db, req, "heal_template_deleted", { userId: u.id, groupId: p.id, meta: { templateId: t.id, name: t.name } });
    return { ok: true };
  });
}
