import {
  chosenTitle, progressOf, REP_ADJUST_MAX, REP_REASON, REP_TIER_KEYS, REP_TITLE_MAX, repTitle, tierRank,
  type RepMilestoneView, type RepRecentResponse, type ReputationResponse, type RepTitledTier, type RepTitles,
} from "@forever/game-data";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { groupMembers, groups, reputationAdjustments } from "../db/schema";
import { audit } from "../lib/audit";
import { membership } from "../lib/groups";
import { badRequest, forbidden, notFound, parse } from "../lib/http";
import { N, reqLang } from "../lib/i18n";
import { detailOf, memberNames, milestonesOf, repDefaults, reputationOf, syncMilestones } from "../lib/reputation";
import { currentUser, requireAuth } from "../lib/session";

/**
 * Réputation envers la guilde (Forever, 01/12/2026) : fiche d'un joueur, paliers de la guilde (Membres, Accueil), choix du
 * titre, titres renommés et corrections par les officiers (journal).
 */

const gid = z.object({ id: z.uuid() });
const member = gid.extend({ userId: z.uuid() });
const TITLED = ["friendly", "honored", "revered", "exalted"] as const satisfies readonly RepTitledTier[];
const titleText = z.string().trim().max(REP_TITLE_MAX);

export async function reputationRoutes(app: FastifyInstance) {
  const { db } = app.ctx;
  app.addHook("preHandler", requireAuth);

  /** Guilde Forever dont l'utilisateur est membre (sinon 404). */
  const context = async (req: FastifyRequest, groupId: string, userId: string) => {
    const role = await membership(db, groupId, userId);
    const [g] = await db.select({ name: groups.name, game: groups.game, custom: groups.repTitles }).from(groups).where(eq(groups.id, groupId));
    if (!g || g.game !== "forever") throw notFound(N("La réputation n'existe que pour les guildes Forever."));
    return { role, name: g.name, custom: g.custom as RepTitles, defaults: repDefaults(reqLang(req)) };
  };
  const choiceOf = async (groupId: string, userId: string) => {
    const [m] = await db.select({ c: groupMembers.repTitle }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
    return m?.c ?? null;
  };
  const detail = async (groupId: string, userId: string, ctx: { name: string; custom: RepTitles; defaults: Record<RepTitledTier, string> }) => {
    const s = (await reputationOf(db, groupId)).get(userId);
    if (!s) throw notFound(N("Ce joueur n'est pas membre de la guilde."));
    return detailOf(userId, s, await choiceOf(groupId, userId), ctx.custom, ctx.name, ctx.defaults);
  };

  app.get("/groups/:id/reputation", async (req): Promise<ReputationResponse> => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const ctx = await context(req, id, u.id);
    const rep = await reputationOf(db, id);
    const choices = new Map((await db.select({ userId: groupMembers.userId, c: groupMembers.repTitle }).from(groupMembers).where(eq(groupMembers.groupId, id))).map(m => [m.userId, m.c]));
    return {
      members: [...rep].map(([userId, s]) => {
        const tier = progressOf(s.total, s.reached).tier;
        return { userId, tier, title: chosenTitle(choices.get(userId) ?? null, tier, ctx.custom, ctx.name, ctx.defaults) };
      }),
      titles: Object.fromEntries(TITLED.map(t => [t, repTitle(t, ctx.custom, ctx.name, ctx.defaults)!])) as Record<RepTitledTier, string>,
      custom: ctx.custom,
    };
  });

  app.get("/groups/:id/reputation/recent", async (req): Promise<RepRecentResponse> => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const ctx = await context(req, id, u.id);
    const rows = await milestonesOf(db, id, { announcedSince: new Date(Date.now() - 7 * 86400e3), limit: 20 });
    const names = await memberNames(db, id, [...new Set(rows.map(r => r.userId))]);
    const milestones: RepMilestoneView[] = rows.map(r => ({
      userId: r.userId, name: names.get(r.userId)?.name ?? "?", cls: names.get(r.userId)?.cls ?? null, tier: r.tier,
      title: repTitle(r.tier, ctx.custom, ctx.name, ctx.defaults), at: r.at.toISOString(),
    }));
    return { me: await detail(id, u.id, ctx), milestones };
  });

  app.get("/groups/:id/reputation/:userId", async (req) => {
    const u = currentUser(req);
    const p = parse(member, req.params);
    const ctx = await context(req, p.id, u.id);
    return { reputation: await detail(p.id, p.userId, ctx) };
  });

  app.put("/groups/:id/reputation/title", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const { title } = parse(z.object({ title: z.enum([...REP_TIER_KEYS, "none"]).nullable() }), req.body);
    const ctx = await context(req, id, u.id);
    if (title && title !== "none") {
      const d = await detail(id, u.id, ctx);
      if (title === "neutral" || tierRank(title) > tierRank(d.tier)) throw badRequest(N("Ce titre se gagne avec la réputation : palier pas encore atteint."));
    }
    await db.update(groupMembers).set({ repTitle: title }).where(and(eq(groupMembers.groupId, id), eq(groupMembers.userId, u.id)));
    return { reputation: await detail(id, u.id, ctx) };
  });

  app.put("/groups/:id/reputation/titles", async (req) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const body = parse(z.object(Object.fromEntries(TITLED.map(t => [t, titleText.optional()])) as Record<RepTitledTier, z.ZodOptional<typeof titleText>>), req.body);
    const ctx = await context(req, id, u.id);
    if (ctx.role === "member") throw forbidden(N("Seuls les officiers renomment les titres."));
    const custom: RepTitles = {};
    for (const t of TITLED) if (body[t]) custom[t] = body[t];
    await db.update(groups).set({ repTitles: custom }).where(eq(groups.id, id));
    await audit(db, req, "reputation_titles", { userId: u.id, groupId: id, meta: { titles: custom } });
    return { custom };
  });

  app.post("/groups/:id/reputation/:userId/adjust", async (req) => {
    const u = currentUser(req);
    const p = parse(member, req.params);
    const body = parse(z.object({
      delta: z.int().min(-REP_ADJUST_MAX).max(REP_ADJUST_MAX).refine(d => d !== 0),
      reason: z.string().trim().min(REP_REASON.min).max(REP_REASON.max),
    }), req.body);
    const ctx = await context(req, p.id, u.id);
    if (ctx.role === "member") throw forbidden(N("Seuls les officiers corrigent la réputation."));
    const [target] = await db.select({ userId: groupMembers.userId }).from(groupMembers).where(and(eq(groupMembers.groupId, p.id), eq(groupMembers.userId, p.userId)));
    if (!target) throw notFound(N("Ce joueur n'est pas membre de la guilde."));
    const by = (await memberNames(db, p.id, [u.id])).get(u.id)?.name ?? "?";
    await db.insert(reputationAdjustments).values({ groupId: p.id, userId: p.userId, delta: body.delta, reason: body.reason, byName: by, byUserId: u.id });
    await audit(db, req, "reputation_adjusted", { userId: u.id, groupId: p.id, meta: { target: p.userId, delta: body.delta, reason: body.reason } });
    await syncMilestones(db, p.id);
    return { reputation: await detail(p.id, p.userId, ctx) };
  });
}
