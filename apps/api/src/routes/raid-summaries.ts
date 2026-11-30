import type { FastifyInstance } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { groups, raids, raidSummaries } from "../db/schema";
import { membership } from "../lib/groups";
import { notFound, parse } from "../lib/http";
import { N } from "../lib/i18n";
import { loadSummary, postSummary, removeSummary, summaryView } from "../lib/raid-summaries";
import { currentUser, requireAuth } from "../lib/session";
import { wclFor } from "../lib/wcl";

/**
 * Résumé du raid et podium (Warcraft Logs, 30/11/2026), côté site : poser un rapport (Bilan du raid), le voir depuis la
 * page du raid, l'actualiser, le retirer. La page publique est servie par `publicRaidSummaryRoutes`, sans connexion.
 */

const gid = z.object({ id: z.uuid() });
const sid = z.object({ sid: z.uuid() });
const postBody = z.object({ link: z.string().min(1).max(500), raidId: z.uuid().nullable().optional() });

export async function raidSummaryRoutes(app: FastifyInstance) {
  const { db, cfg } = app.ctx;
  app.addHook("preHandler", requireAuth);
  const groupOf = async (id: string) => {
    const [g] = await db.select().from(groups).where(eq(groups.id, id));
    if (!g) throw notFound(N("Guilde introuvable."));
    return g;
  };

  app.post("/groups/:id/raid-summaries", async (req, reply) => {
    const u = currentUser(req);
    const { id } = parse(gid, req.params);
    const role = await membership(db, id, u.id);
    const body = parse(postBody, req.body);
    const { view, created } = await postSummary(db, cfg, wclFor(app.ctx), req, { group: await groupOf(id), role, userId: u.id, link: body.link, raidId: body.raidId ?? null });
    return reply.code(created ? 201 : 200).send({ summary: view });
  });

  app.get("/groups/:id/raids/:raidId/raid-summary", async (req) => {
    const u = currentUser(req);
    const { id, raidId } = parse(gid.extend({ raidId: z.uuid() }), req.params);
    const role = await membership(db, id, u.id);
    const [row] = await db.select().from(raidSummaries)
      .where(and(eq(raidSummaries.groupId, id), eq(raidSummaries.raidId, raidId), isNull(raidSummaries.removedAt))).limit(1);
    const [raid] = await db.select({ createdBy: raids.createdBy }).from(raids).where(and(eq(raids.id, raidId), eq(raids.groupId, id)));
    if (!raid) throw notFound(N("Raid introuvable."));
    const canPost = role === "owner" || role === "officer" || raid.createdBy === u.id;
    return { summary: row ? await summaryView(db, cfg, row, role) : null, configured: wclFor(app.ctx).configured, canPost };
  });

  app.post("/raid-summaries/:sid/refresh", async (req) => {
    const u = currentUser(req);
    const row = await loadSummary(db, parse(sid, req.params).sid);
    const role = await membership(db, row.groupId, u.id);
    const { view } = await postSummary(db, cfg, wclFor(app.ctx), req, { group: await groupOf(row.groupId), role, userId: u.id, link: row.code, raidId: row.raidId });
    return { summary: view };
  });

  app.delete("/raid-summaries/:sid", async (req) => {
    const u = currentUser(req);
    const row = await loadSummary(db, parse(sid, req.params).sid);
    const role = await membership(db, row.groupId, u.id);
    await removeSummary(db, req, row, { userId: u.id, role });
    return { ok: true };
  });
}

/** Page publique d'un résumé (sans connexion) ; un résumé retiré n'existe plus. */
export async function publicRaidSummaryRoutes(app: FastifyInstance) {
  const { db, cfg } = app.ctx;
  app.get("/raid-summaries/:slug", async (req) => {
    const { slug } = parse(z.object({ slug: z.string().regex(/^[A-Za-z0-9]{8,24}$/) }), req.params);
    const [row] = await db.select().from(raidSummaries).where(and(eq(raidSummaries.slug, slug), isNull(raidSummaries.removedAt)));
    if (!row) throw notFound(N("Résumé introuvable."));
    return { summary: await summaryView(db, cfg, row, null) };
  });
}
